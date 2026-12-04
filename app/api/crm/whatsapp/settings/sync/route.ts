import { NextRequest, NextResponse } from 'next/server';
import { getPool, initDatabase } from '@/lib/db';
import { getSessionUser } from '@/lib/auth';
import { loadWaSettings, isServiceConfigured, webhookUrlFor } from '@/lib/whatsapp-settings';
import { servicePushConfig, WaServiceError } from '@/lib/whatsapp-service';

export const dynamic = 'force-dynamic';

// POST: push Meta credentials, pause switch and callback target to the drip microservice (OWNER only)
export async function POST(req: NextRequest) {
  try {
    await initDatabase();
    const user = getSessionUser(req);
    if (!user || user.role !== 'OWNER') {
      return NextResponse.json({ success: false, error: 'Access denied: only the Business Owner can sync WhatsApp settings.' }, { status: 403 });
    }
    const s = await loadWaSettings(getPool());
    if (!isServiceConfigured(s)) {
      return NextResponse.json({ success: false, error: 'Save the Drip Service URL and API key first.' }, { status: 409 });
    }

    const push: Record<string, string | boolean> = { sendingEnabled: s.enabled };
    if (s.accessToken) push.accessToken = s.accessToken;
    if (s.phoneNumberId) push.phoneNumberId = s.phoneNumberId;
    if (s.wabaId) push.wabaId = s.wabaId;
    if (s.graphVersion) push.graphVersion = s.graphVersion;
    if (s.templateLanguage) push.templateLanguage = s.templateLanguage;
    if (s.webhookSecret) push.webhookSecret = s.webhookSecret;
    const webhookUrl = webhookUrlFor(s, new URL(req.url).origin);
    if (webhookUrl) push.webhookUrl = webhookUrl;

    const remote = await servicePushConfig(s, push);
    const warnings: string[] = [];
    if (/localhost|127\.0\.0\.1/.test(webhookUrl)) warnings.push('Callback URL points to localhost: the drip service can only reach it if both run on the same machine. Set "CRM public URL" for production.');
    if (!s.webhookSecret) warnings.push('No webhook secret set: callbacks will be sent unsigned and the CRM will reject them.');

    return NextResponse.json({ success: true, pushed: Object.keys(push), webhookUrl, remote, warnings });
  } catch (err: any) {
    const status = err instanceof WaServiceError && err.status === 401 ? 401 : 502;
    return NextResponse.json({ success: false, error: err.message || 'Sync failed' }, { status });
  }
}
