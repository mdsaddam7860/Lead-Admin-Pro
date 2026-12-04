import { NextRequest, NextResponse } from 'next/server';
import { getPool, initDatabase } from '@/lib/db';
import { getSessionUser } from '@/lib/auth';
import { loadWaSettings, isServiceConfigured } from '@/lib/whatsapp-settings';
import { WA_SERVICES, WA_STEPS } from '@/lib/whatsapp-constants';

export const dynamic = 'force-dynamic';

// GET: non-secret info the enrollment modal needs (any Owner / Manager)
export async function GET(req: NextRequest) {
  try {
    await initDatabase();
    const user = getSessionUser(req);
    if (!user || user.role === 'CALLER') {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 403 });
    }
    const s = await loadWaSettings(getPool());
    return NextResponse.json({
      success: true,
      enabled: s.enabled,
      configured: isServiceConfigured(s),
      services: WA_SERVICES,
      steps: WA_STEPS,
    });
  } catch (err: any) {
    return NextResponse.json({ success: false, error: 'Failed to load WhatsApp config' }, { status: 500 });
  }
}
