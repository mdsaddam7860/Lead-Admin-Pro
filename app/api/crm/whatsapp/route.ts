import { NextRequest, NextResponse } from 'next/server';
import crypto from 'crypto';
import { getPool, initDatabase } from '@/lib/db';
import { loadWaSettings } from '@/lib/whatsapp-settings';
import { WA_STATUS_ORDER, WA_TOTAL_STEPS, type WaStatus } from '@/lib/whatsapp-constants';

export const dynamic = 'force-dynamic';

// Drip service event -> CRM status + log label
const EVENT_MAP: Record<string, { status: WaStatus; log: string; direction: 'OUT' | 'IN' }> = {
    MESSAGE_SENT: { status: 'SENT', log: 'SENT', direction: 'OUT' },
    MESSAGE_DELIVERED: { status: 'DELIVERED', log: 'DELIVERED', direction: 'OUT' },
    MESSAGE_READ: { status: 'READ', log: 'READ', direction: 'OUT' },
    SEQUENCE_COMPLETE: { status: 'COMPLETED', log: 'COMPLETED', direction: 'OUT' },
    REPLIED: { status: 'REPLIED', log: 'REPLIED', direction: 'IN' },
    HUMAN_REPLY_NEEDED: { status: 'REPLIED', log: 'HUMAN_REPLY_NEEDED', direction: 'IN' },
    OPTED_OUT: { status: 'OPTED_OUT', log: 'OPTED_OUT', direction: 'IN' },
    FAILED: { status: 'FAILED', log: 'FAILED', direction: 'OUT' },
};

const MAX_CLOCK_SKEW_MS = 60 * 60 * 1000;

function signatureValid(raw: string, header: string, secret: string): boolean {
    const expected = 'sha256=' + crypto.createHmac('sha256', secret).update(raw).digest('hex');
    const a = Buffer.from(header);
    const b = Buffer.from(expected);
    return a.length === b.length && crypto.timingSafeEqual(a, b);
}

// POST: status callbacks from the wa-drip service. Verified with HMAC-SHA256 over the raw body.
export async function POST(req: NextRequest) {
    const raw = await req.text();
    try {
        await initDatabase();
        const db = getPool();
        const settings = await loadWaSettings(db);

        // Fail closed: without a secret nothing can be verified.
        if (!settings.webhookSecret) {
            return NextResponse.json({ success: false, error: 'Webhook secret is not configured' }, { status: 503 });
        }
        const sig = req.headers.get('x-webhook-signature') || '';
        if (!sig || !signatureValid(raw, sig, settings.webhookSecret)) {
            return NextResponse.json({ success: false, error: 'Invalid signature' }, { status: 401 });
        }

        let p: any;
        try { p = JSON.parse(raw); } catch { return NextResponse.json({ success: false, error: 'Invalid JSON' }, { status: 400 }); }
        const map = EVENT_MAP[p?.event];
        const ts = new Date(p?.timestamp);
        if (typeof p?.placeId !== 'string' || !map) {
            return NextResponse.json({ success: false, error: 'Unsupported payload' }, { status: 400 });
        }
        if (isNaN(ts.getTime()) || Math.abs(Date.now() - ts.getTime()) > MAX_CLOCK_SKEW_MS) {
            return NextResponse.json({ success: false, error: 'Stale or invalid timestamp' }, { status: 400 });
        }

        const step = Number.isInteger(p.messageNumber) ? Math.min(WA_TOTAL_STEPS, Math.max(0, p.messageNumber)) : null;
        const rawDetail =
            typeof p.detail === 'string'
                ? p.detail
                : typeof p.text === 'string'
                    ? p.text
                    : typeof p.message === 'string'
                        ? p.message
                        : null;
        const detail = rawDetail ? rawDetail.slice(0, 255) : null;
        const eventKey = crypto.createHash('sha1').update(raw).digest('hex');

        const conn = await db.getConnection();
        try {
            await conn.beginTransaction();
            const [leadRows]: any = await conn.execute('SELECT id FROM leads WHERE place_id = ? LIMIT 1', [p.placeId]);
            const lead = leadRows[0];

            const [ins]: any = await conn.execute(
                `INSERT IGNORE INTO whatsapp_logs (lead_id, place_id, event, step, service_type, wa_message_id, direction, detail, event_key)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                [
                    lead?.id ?? null,
                    p.placeId.slice(0, 120),
                    map.log,
                    step,
                    typeof p.serviceType === 'string' ? p.serviceType.slice(0, 40) : null,
                    typeof p.waMessageId === 'string' ? p.waMessageId.slice(0, 80) : null,
                    map.direction,
                    detail,
                    eventKey,
                ]
            );
            if (ins.affectedRows === 0) {
                await conn.rollback();
                return NextResponse.json({ success: true, duplicate: true });
            }
            if (!lead) {
                await conn.commit();
                return NextResponse.json({ success: true, ignored: 'unknown lead' });
            }

            // Status only moves "up" (events arrive out of order); FAILED never hides a later success.
            const rank = WA_STATUS_ORDER.indexOf(map.status) + 1;
            const sets: string[] = [`wa_status = IF(? > FIELD(wa_status, ${WA_STATUS_ORDER.map(() => '?').join(',')}), ?, wa_status)`];
            const params: any[] = [rank, ...WA_STATUS_ORDER, map.status];
            sets.push('wa_last_event_at = GREATEST(COALESCE(wa_last_event_at, ?), ?)');
            params.push(ts, ts);

            if (step !== null && step > 0) {
                sets.push('wa_current_step = GREATEST(wa_current_step, ?)');
                params.push(step);
            }
            if (p.event === 'MESSAGE_SENT') {
                sets.push('wa_last_sent_at = GREATEST(COALESCE(wa_last_sent_at, ?), ?)', 'wa_last_error = NULL');
                params.push(ts, ts);
            }
            if (p.event === 'FAILED') {
                sets.push('wa_last_error = ?');
                params.push(detail || 'Delivery failed');
            }
            if (p.event === 'REPLIED' || p.event === 'HUMAN_REPLY_NEEDED') {
                sets.push('wa_last_inbound_at = GREATEST(COALESCE(wa_last_inbound_at, ?), ?)');
                params.push(ts, ts);
                if (detail) {
                    sets.push('wa_last_inbound_preview = ?');
                    params.push(detail);
                }
            }
            if (p.event === 'HUMAN_REPLY_NEEDED') {
                sets.push('wa_needs_human_reply = 1');
            }
            if (p.event === 'OPTED_OUT') {
                sets.push('wa_opted_out = 1', 'wa_needs_human_reply = 0');
            }
            if (typeof p.serviceType === 'string' && p.serviceType) {
                sets.push('wa_service_type = COALESCE(wa_service_type, ?)');
                params.push(p.serviceType.slice(0, 40));
            }

            await conn.execute(`UPDATE leads SET ${sets.join(', ')} WHERE id = ?`, [...params, lead.id]);
            await conn.commit();
            return NextResponse.json({ success: true });
        } catch (err) {
            await conn.rollback().catch(() => { });
            throw err;
        } finally {
            conn.release();
        }
    } catch (err: any) {
        console.error('[WA webhook]', err);
        return NextResponse.json({ success: false, error: 'Webhook processing failed' }, { status: 500 });
    }
}