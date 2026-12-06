import { NextRequest, NextResponse } from 'next/server';
import { getPool, initDatabase } from '@/lib/db';
import { getSessionUser } from '@/lib/auth';
import { buildLeadWhere } from '@/lib/lead-filters';
import { loadWaSettings, isServiceConfigured } from '@/lib/whatsapp-settings';
import { serviceImport, serviceStatusBatch, WaServiceError, type ServiceLeadStatus } from '@/lib/whatsapp-service';
import { validateIndianPhone } from '@/lib/whatsapp-pitch';
import { normalizeWaServiceKey, WA_ACTIVE_STATUSES, type WaStatus } from '@/lib/whatsapp-constants';

export const dynamic = 'force-dynamic';

const MAX_PER_ENROLL = 1000;
const CHUNK = 100;
const FILTER_KEYS = ['status', 'callerId', 'leadType', 'search', 'view', 'wa'] as const;
const LIST_CAP = 200;

const LEAD_COLUMNS = `l.id, l.place_id, l.name, l.category, l.phone, l.sub_area, l.city, l.address, l.website_url,
  l.rating, l.lead_type, l.audit_score, l.audit_issues, l.status, l.is_blacklisted, l.is_archived, l.is_trashed,
  l.wa_status, l.wa_opted_out`;

function skipReason(lead: any, retryFailed: boolean): string | null {
    if (lead.is_trashed) return 'TRASHED';
    if (lead.is_blacklisted) return 'BLACKLISTED';
    if (lead.is_archived) return 'ARCHIVED';
    if (lead.status === 'NOT_INTERESTED') return 'CALL_NOT_INTERESTED';
    if (lead.status === 'WRONG_NUMBER') return 'CALL_WRONG_NUMBER';
    if (lead.wa_opted_out || lead.wa_status === 'OPTED_OUT') return 'OPTED_OUT';
    if (!validateIndianPhone(lead.phone).isMobile) return 'NO_MOBILE_NUMBER';
    if (lead.wa_status && (WA_ACTIVE_STATUSES as string[]).includes(lead.wa_status)) return 'ALREADY_ENROLLED';
    if (lead.wa_status === 'FAILED' && !retryFailed) return 'PREVIOUSLY_FAILED';
    return null;
}

function parseIssues(raw: unknown): string[] {
    if (typeof raw !== 'string' || !raw.trim()) return [];
    try {
        const v = JSON.parse(raw);
        if (Array.isArray(v)) return v.map(String).slice(0, 10);
    } catch { }
    return [raw.slice(0, 300)];
}

function toServiceLead(lead: any, serviceType: string, startMessage: number, bypassCooldown: boolean) {
    return {
        placeId: lead.place_id,
        name: lead.name,
        category: lead.category || null,
        phone: `+${validateIndianPhone(lead.phone).cleanNumber}`,
        subArea: lead.sub_area || null,
        city: lead.city || null,
        address: lead.address || null,
        websiteUrl: lead.website_url || null,
        rating: lead.rating != null ? Number(lead.rating) : null,
        serviceType,
        startMessage,
        ...(bypassCooldown ? { bypassCooldown: true } : {}),
        audit: { leadType: lead.lead_type, score: lead.audit_score ?? null, issues: parseIssues(lead.audit_issues) },
    };
}

function deriveFromService(st: ServiceLeadStatus): { status: WaStatus; step: number } {
    const step = st.lastSentAt ? st.sentMessageNumber : 0;
    if (st.optedOut) return { status: 'OPTED_OUT', step };
    if (st.awaitingHumanReply) return { status: 'REPLIED', step };
    if (st.sequenceComplete) return { status: 'COMPLETED', step };
    if (st.lastSentAt) return { status: 'SENT', step };
    return { status: 'QUEUED', step };
}

const placeholders = (n: number) => Array.from({ length: n }, () => '?').join(',');

export async function POST(req: NextRequest) {
    try {
        await initDatabase();
        const user = getSessionUser(req);
        if (!user || (user.role !== 'OWNER' && user.role !== 'MANAGER')) {
            return NextResponse.json({ success: false, error: 'Only Owner or Manager can enroll leads on WhatsApp.' }, { status: 403 });
        }

        const body = await req.json();
        const dryRun = body.dryRun === true;
        const retryFailed = body.previous === 'RETRY_FAILED';
        const bypassCooldown = body.bypassCooldown === true;
        const scope = body.scope === 'FILTERED' ? 'FILTERED' : 'SELECTED';
        const serviceType = normalizeWaServiceKey(body.serviceType ?? 'WEB_DEV');
        const startMessage = Number(body.startMessage ?? 1);

        if (!serviceType) {
            return NextResponse.json({ success: false, error: 'Choose a valid service / pitch type (WEB_DEV, AI_AUTOMATION, INTEGRATION).' }, { status: 400 });
        }
        if (!Number.isInteger(startMessage) || startMessage < 1 || startMessage > 15) {
            return NextResponse.json({ success: false, error: 'Starting message must be between 1 and 15.' }, { status: 400 });
        }

        const db = getPool();
        const settings = await loadWaSettings(db);
        if (!isServiceConfigured(settings)) {
            return NextResponse.json({ success: false, error: 'WhatsApp drip service is not configured. Ask the Owner to complete WhatsApp Settings.' }, { status: 409 });
        }
        if (!settings.enabled && !dryRun) {
            return NextResponse.json({ success: false, error: 'WhatsApp sending is switched off in WhatsApp Settings.' }, { status: 409 });
        }

        // ---- 1. Resolve candidates ----
        let candidates: any[] = [];
        let matching = 0;
        if (scope === 'SELECTED') {
            const ids = [...new Set<number>((Array.isArray(body.leadIds) ? body.leadIds : []).map(Number).filter(Number.isInteger))];
            if (ids.length === 0) return NextResponse.json({ success: false, error: 'No leads selected.' }, { status: 400 });
            matching = ids.length;
            const use = ids.slice(0, MAX_PER_ENROLL);
            const [rows]: any = await db.execute(`SELECT ${LEAD_COLUMNS} FROM leads l WHERE l.id IN (${placeholders(use.length)})`, use);
            candidates = rows;
        } else {
            const sp = new URLSearchParams();
            for (const k of FILTER_KEYS) if (typeof body.filters?.[k] === 'string') sp.set(k, body.filters[k]);
            const needsHumanOnly = sp.get('wa') === 'HUMAN_REPLY_NEEDED';
            if (needsHumanOnly) sp.delete('wa');
            const { whereClause: baseWhere, params } = buildLeadWhere(user, sp);
            const whereClause = needsHumanOnly
                ? `${baseWhere ? `${baseWhere} AND` : 'WHERE'} l.wa_needs_human_reply = 1`
                : baseWhere;

            const [[countRow]]: any = await db.execute(`SELECT COUNT(*) AS total FROM leads l ${whereClause}`, params);
            matching = countRow.total;
            const [rows]: any = await db.execute(`SELECT ${LEAD_COLUMNS} FROM leads l ${whereClause} ORDER BY l.id ASC LIMIT ${MAX_PER_ENROLL}`, params);
            candidates = rows;
        }
        const truncated = matching > candidates.length;

        // ---- 2. Eligibility ----
        const eligible: any[] = [];
        const skipped: { id: number; name: string; reason: string }[] = [];
        for (const lead of candidates) {
            const reason = skipReason(lead, retryFailed);
            if (reason) skipped.push({ id: lead.id, name: lead.name, reason });
            else eligible.push(lead);
        }
        const countBy = (list: { reason: string }[]) => list.reduce<Record<string, number>>((a, x) => ((a[x.reason] = (a[x.reason] || 0) + 1), a), {});

        if (dryRun) {
            return NextResponse.json({
                success: true,
                dryRun: true,
                enabled: settings.enabled,
                summary: { matching, considered: candidates.length, eligible: eligible.length, skipped: skipped.length, truncated },
                reasons: countBy(skipped),
            });
        }
        if (eligible.length === 0) {
            return NextResponse.json({
                success: true,
                summary: { matching, considered: candidates.length, enrolled: 0, skipped: skipped.length, failed: 0, truncated },
                reasons: countBy(skipped),
                enrolled: [],
                skipped: skipped.slice(0, LIST_CAP),
                failed: [],
            });
        }

        // ---- 3. Claim each lead atomically ----
        const claimed: any[] = [];
        for (const lead of eligible) {
            const [r]: any = await db.execute(
                `UPDATE leads SET wa_status = 'ENROLLING', wa_service_type = ?, wa_enrolled_at = NOW(), wa_last_error = NULL
         WHERE id = ? AND wa_opted_out = 0 AND (wa_status IS NULL OR wa_status = 'FAILED')`,
                [serviceType, lead.id]
            );
            if (r.affectedRows === 1) claimed.push(lead);
            else skipped.push({ id: lead.id, name: lead.name, reason: 'ENROLL_IN_PROGRESS' });
        }

        // ---- 4. Hand over to the drip service in chunks ----
        const enrolled: { id: number; name: string }[] = [];
        const failed: { id: number; name: string; reason: string }[] = [];

        const markFailed = async (lead: any, reason: string) => {
            const msg = reason.slice(0, 255);
            await db.execute(`UPDATE leads SET wa_status = 'FAILED', wa_last_error = ? WHERE id = ? AND wa_status = 'ENROLLING'`, [msg, lead.id]);
            await db.execute(
                `INSERT INTO whatsapp_logs (lead_id, place_id, event, step, service_type, direction, detail, actor_user_id) VALUES (?, ?, 'ENROLL_FAILED', NULL, ?, 'SYSTEM', ?, ?)`,
                [lead.id, lead.place_id, serviceType, msg, user.id]
            );
            failed.push({ id: lead.id, name: lead.name, reason: msg });
        };

        for (let i = 0; i < claimed.length; i += CHUNK) {
            const chunk = claimed.slice(i, i + CHUNK);
            try {
                const res = await serviceImport(
                    settings,
                    chunk.map((l) => toServiceLead(l, serviceType, startMessage, bypassCooldown))
                );
                const invalidBy = new Map<string, string>();
                for (const inv of res.invalid || []) {
                    const pid = inv.placeId ?? chunk[inv.index]?.place_id;
                    if (pid) invalidBy.set(pid, inv.error);
                }
                const statuses = await serviceStatusBatch(settings, chunk.map((l) => l.place_id));

                const queuedIds: number[] = [];
                const logRows: any[] = [];
                for (const lead of chunk) {
                    const st = statuses.get(lead.place_id);
                    if (invalidBy.has(lead.place_id)) { await markFailed(lead, `Rejected by drip service: ${invalidBy.get(lead.place_id)}`); continue; }
                    if (!st) { await markFailed(lead, 'Not found in drip service after import'); continue; }
                    if (!st.hasWhatsAppPhone) { await markFailed(lead, 'Drip service found no WhatsApp-capable number'); continue; }

                    const { status, step } = deriveFromService(st);
                    if (status === 'QUEUED') {
                        queuedIds.push(lead.id);
                        logRows.push([
                            lead.id, lead.place_id, 'ENROLLED', null, serviceType, 'SYSTEM',
                            `Enrolled by ${user.name}: ${serviceType}, start at message ${startMessage}${bypassCooldown ? ' (bypassCooldown)' : ''}`,
                            user.id,
                        ]);
                        enrolled.push({ id: lead.id, name: lead.name });
                    } else {
                        await db.execute(
                            `UPDATE leads SET wa_status = ?, wa_current_step = ?, wa_opted_out = ?, wa_last_sent_at = ?, wa_needs_human_reply = ? WHERE id = ?`,
                            [status, step, status === 'OPTED_OUT' ? 1 : 0, st.lastSentAt ? new Date(st.lastSentAt) : null, st.awaitingHumanReply ? 1 : 0, lead.id]
                        );
                        logRows.push([
                            lead.id, lead.place_id, status === 'OPTED_OUT' ? 'OPTED_OUT' : 'SYNCED', step || null, serviceType, 'SYSTEM',
                            `Already in drip service (${status}); state synced`, user.id,
                        ]);
                        skipped.push({ id: lead.id, name: lead.name, reason: status === 'OPTED_OUT' ? 'OPTED_OUT' : 'ALREADY_ENROLLED' });
                    }
                }
                if (queuedIds.length) {
                    await db.execute(`UPDATE leads SET wa_status = 'QUEUED', wa_current_step = 0 WHERE id IN (${placeholders(queuedIds.length)}) AND wa_status = 'ENROLLING'`, queuedIds);
                }
                if (logRows.length) {
                    await db.query(
                        'INSERT INTO whatsapp_logs (lead_id, place_id, event, step, service_type, direction, detail, actor_user_id) VALUES ?',
                        [logRows]
                    );
                }
            } catch (err: any) {
                const reason = err instanceof WaServiceError ? err.message : `Unexpected error: ${err?.message || err}`;
                for (const lead of chunk) await markFailed(lead, reason);
                if (err instanceof WaServiceError && (err.status === 401 || err.status === undefined)) {
                    for (const lead of claimed.slice(i + CHUNK)) await markFailed(lead, reason);
                    break;
                }
            }
        }

        return NextResponse.json({
            success: true,
            summary: { matching, considered: candidates.length, enrolled: enrolled.length, skipped: skipped.length, failed: failed.length, truncated },
            reasons: { ...countBy(skipped), ...countBy(failed.map((f) => ({ reason: 'FAILED' }))) },
            enrolled: enrolled.slice(0, LIST_CAP),
            skipped: skipped.slice(0, LIST_CAP),
            failed: failed.slice(0, LIST_CAP),
        });
    } catch (err: any) {
        console.error('[WA send]', err);
        return NextResponse.json({ success: false, error: err.message || 'WhatsApp enrollment failed' }, { status: 500 });
    }
}