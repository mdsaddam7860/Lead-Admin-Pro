import { NextRequest, NextResponse } from 'next/server';
import { getPool, initDatabase } from '@/lib/db';
import { getSessionUser } from '@/lib/auth';
import { loadWaSettings, isServiceConfigured } from '@/lib/whatsapp-settings';
import { serviceSendChatReply, WaServiceError } from '@/lib/whatsapp-service';

export const dynamic = 'force-dynamic';

export async function POST(
    req: NextRequest,
    context: { params: { placeId: string } }
) {
    try {
        await initDatabase();
        const user = getSessionUser(req);
        if (!user) {
            return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
        }
        if (user.role !== 'OWNER' && user.role !== 'MANAGER') {
            return NextResponse.json({ success: false, error: 'Only Owner or Manager can send WhatsApp replies.' }, { status: 403 });
        }

        const placeId = decodeURIComponent(context.params.placeId || '').trim();
        if (!placeId) {
            return NextResponse.json({ success: false, error: 'Missing placeId' }, { status: 400 });
        }

        const body = await req.json().catch(() => ({}));
        const text = typeof body?.text === 'string' ? body.text.trim() : '';
        if (!text) {
            return NextResponse.json({ success: false, error: 'Reply text is required.' }, { status: 400 });
        }

        const db = getPool();
        const settings = await loadWaSettings(db);
        if (!isServiceConfigured(settings)) {
            return NextResponse.json({ success: false, error: 'WhatsApp service is not configured.' }, { status: 409 });
        }

        const { status, data } = await serviceSendChatReply(settings, placeId, text);

        // Pass through 409 Conflict (24h window closed / opted out) with backend's exact message
        if (status === 409) {
            return NextResponse.json(
                { success: false, error: (data as any)?.error || 'Cannot reply: 24-hour window closed or lead opted out.' },
                { status: 409 }
            );
        }

        if (status >= 400) {
            return NextResponse.json(
                { success: false, error: (data as any)?.error || `Reply failed (${status})` },
                { status }
            );
        }

        // Clear human-reply-needed flag and log the manual outbound reply
        try {
            const [leadRows]: any = await db.execute('SELECT id FROM leads WHERE place_id = ? LIMIT 1', [placeId]);
            const leadId = leadRows[0]?.id ?? null;
            if (leadId) {
                await db.execute(
                    `UPDATE leads SET wa_needs_human_reply = 0, wa_last_sent_at = NOW(), wa_last_event_at = NOW() WHERE id = ?`,
                    [leadId]
                );
            }
            await db.execute(
                `INSERT INTO whatsapp_logs (lead_id, place_id, event, direction, detail, actor_user_id)
         VALUES (?, ?, 'MANUAL_REPLY', 'OUT', ?, ?)`,
                [leadId, placeId.slice(0, 120), text.slice(0, 500), user.id]
            );
        } catch (logErr) {
            console.error('[WA manual reply local sync]', logErr);
        }

        return NextResponse.json(data, { status: 200 });
    } catch (err: any) {
        if (err instanceof WaServiceError) {
            return NextResponse.json({ success: false, error: err.message }, { status: err.status || 502 });
        }
        console.error('[API POST /api/whatsapp/chat/[placeId]/reply]', err);
        return NextResponse.json({ success: false, error: err?.message || 'Failed to send reply' }, { status: 500 });
    }
}