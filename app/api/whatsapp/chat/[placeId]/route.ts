import { NextRequest, NextResponse } from 'next/server';
import { getPool, initDatabase } from '@/lib/db';
import { getSessionUser } from '@/lib/auth';
import { loadWaSettings, isServiceConfigured } from '@/lib/whatsapp-settings';
import { serviceGetChat, WaServiceError } from '@/lib/whatsapp-service';

export const dynamic = 'force-dynamic';

export async function GET(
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
            return NextResponse.json({ success: false, error: 'Only Owner or Manager can access WhatsApp chat.' }, { status: 403 });
        }

        const placeId = decodeURIComponent(context.params.placeId || '').trim();
        if (!placeId) {
            return NextResponse.json({ success: false, error: 'Missing placeId' }, { status: 400 });
        }

        const db = getPool();
        const settings = await loadWaSettings(db);
        if (!isServiceConfigured(settings)) {
            return NextResponse.json({ success: false, error: 'WhatsApp service is not configured.' }, { status: 409 });
        }

        const { searchParams } = new URL(req.url);
        const limit = searchParams.get('limit') || '50';
        const before = searchParams.get('before') || undefined;

        const { status, data } = await serviceGetChat(settings, placeId, { limit, before });
        return NextResponse.json(data, { status });
    } catch (err: any) {
        if (err instanceof WaServiceError) {
            return NextResponse.json({ success: false, error: err.message }, { status: err.status || 502 });
        }
        console.error('[API GET /api/whatsapp/chat/[placeId]]', err);
        return NextResponse.json({ success: false, error: err?.message || 'Failed to load chat history' }, { status: 500 });
    }
}