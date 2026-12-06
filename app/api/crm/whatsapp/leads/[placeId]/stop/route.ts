import { NextRequest, NextResponse } from 'next/server';
import { getPool, initDatabase } from '@/lib/db';
import { getSessionUser } from '@/lib/auth';
import { loadWaSettings } from '@/lib/whatsapp-settings';
import {
  stopWhatsAppDrip,
  VALID_STOP_REASONS,
  type StopDripReason,
} from '@/lib/whatsapp-service';

export const dynamic = 'force-dynamic';

export async function POST(
  req: NextRequest,
  context: { params: { placeId: string } }
) {
  try {
    await initDatabase();
    const user = getSessionUser(req);
    if (!user) {
      return NextResponse.json(
        { success: false, error: 'Unauthorized' },
        { status: 401 }
      );
    }
    if (user.role !== 'OWNER' && user.role !== 'MANAGER') {
      return NextResponse.json(
        { success: false, error: 'Only Owner or Manager can stop WhatsApp drips.' },
        { status: 403 }
      );
    }

    const placeId = decodeURIComponent(context.params.placeId || '').trim();
    if (!placeId) {
      return NextResponse.json(
        { success: false, error: 'Missing placeId' },
        { status: 400 }
      );
    }

    const body = await req.json().catch(() => ({}));
    const rawReason =
      typeof body?.reason === 'string'
        ? body.reason.trim().toUpperCase()
        : 'MANUAL_OPT_OUT';
    const reason: StopDripReason = VALID_STOP_REASONS.has(rawReason as StopDripReason)
      ? (rawReason as StopDripReason)
      : 'MANUAL_OPT_OUT';

    const db = getPool();
    const settings = await loadWaSettings(db);

    const waResult = await stopWhatsAppDrip(placeId, reason, settings);
    if (!waResult.success) {
      return NextResponse.json(
        {
          success: false,
          error: waResult.error || 'Failed to stop WhatsApp drip',
        },
        { status: 502 }
      );
    }

    // Update local MySQL WhatsApp columns & audit log
    try {
      const [leadRows]: any = await db.execute(
        'SELECT id FROM leads WHERE place_id = ? LIMIT 1',
        [placeId]
      );
      const leadId = leadRows[0]?.id ?? null;

      if (leadId) {
        await db.execute(
          `UPDATE leads
           SET wa_status = 'OPTED_OUT',
               wa_opted_out = 1,
               wa_needs_human_reply = 0,
               wa_last_event_at = NOW(),
               updated_at = CURRENT_TIMESTAMP
           WHERE id = ?`,
          [leadId]
        );
      }

      await db.execute(
        `INSERT INTO whatsapp_logs (lead_id, place_id, event, direction, detail, actor_user_id)
         VALUES (?, ?, 'OPTED_OUT', 'SYSTEM', ?, ?)`,
        [
          leadId,
          placeId.slice(0, 120),
          `Manual stop (${reason}) by ${user.name}`,
          user.id,
        ]
      );
    } catch (syncErr) {
      console.error('[WA stop drip local sync]', syncErr);
    }

    return NextResponse.json(
      {
        success: true,
        wa_status: 'OPTED_OUT',
        reason,
        alreadyStopped: Boolean(waResult.alreadyStopped),
        skipped: Boolean(waResult.skipped),
      },
      { status: 200 }
    );
  } catch (err: any) {
    console.error('[API POST /api/crm/whatsapp/leads/[placeId]/stop]', err);
    return NextResponse.json(
      { success: false, error: err?.message || 'Failed to stop WhatsApp drip' },
      { status: 500 }
    );
  }
}
