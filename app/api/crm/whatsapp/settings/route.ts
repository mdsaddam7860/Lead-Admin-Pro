import { NextRequest, NextResponse } from 'next/server';
import { getPool, initDatabase } from '@/lib/db';
import { getSessionUser } from '@/lib/auth';
import {
  loadWaSettings,
  maskWaSettings,
  saveWaSettings,
  isServiceConfigured,
  SECRET_FIELDS,
  type SecretField,
  type WaSettingsPatch,
} from '@/lib/whatsapp-settings';
import { servicePushConfig } from '@/lib/whatsapp-service';

export const dynamic = 'force-dynamic';

function ownerOnly(req: NextRequest) {
  const user = getSessionUser(req);
  if (!user || user.role !== 'OWNER') {
    return { user: null, error: NextResponse.json({ success: false, error: 'Access denied: only the Business Owner can manage WhatsApp settings.' }, { status: 403 }) };
  }
  return { user, error: null };
}

export async function GET(req: NextRequest) {
  try {
    await initDatabase();
    const { error } = ownerOnly(req);
    if (error) return error;
    const settings = await loadWaSettings(getPool());
    return NextResponse.json({ success: true, settings: maskWaSettings(settings), origin: new URL(req.url).origin });
  } catch (err: any) {
    console.error('[WA settings GET]', err);
    return NextResponse.json({ success: false, error: 'Failed to load WhatsApp settings' }, { status: 500 });
  }
}

const str = (v: unknown) => (typeof v === 'string' ? v.trim() : undefined);

export async function PUT(req: NextRequest) {
  try {
    await initDatabase();
    const { error } = ownerOnly(req);
    if (error) return error;

    const b = await req.json();
    const patch: WaSettingsPatch = {};
    const bad = (msg: string) => NextResponse.json({ success: false, error: msg }, { status: 400 });

    if (typeof b.enabled === 'boolean') patch.enabled = b.enabled;

    for (const f of ['serviceUrl', 'crmPublicUrl'] as const) {
      const v = str(b[f]);
      if (v === undefined) continue;
      if (v !== '') {
        try {
          const u = new URL(v);
          if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new Error();
        } catch {
          return bad(`${f === 'serviceUrl' ? 'Drip Service URL' : 'CRM public URL'} must be a valid http(s) URL`);
        }
      }
      patch[f] = v.replace(/\/+$/, '');
    }

    const phoneNumberId = str(b.phoneNumberId);
    if (phoneNumberId !== undefined) {
      if (phoneNumberId && !/^\d{5,25}$/.test(phoneNumberId)) return bad('Phone Number ID must be numeric');
      patch.phoneNumberId = phoneNumberId;
    }
    const wabaId = str(b.wabaId);
    if (wabaId !== undefined) {
      if (wabaId && !/^\d{5,25}$/.test(wabaId)) return bad('WhatsApp Business Account ID must be numeric');
      patch.wabaId = wabaId;
    }
    const graphVersion = str(b.graphVersion);
    if (graphVersion !== undefined) {
      if (graphVersion && !/^v\d+\.\d+$/.test(graphVersion)) return bad('Graph API version must look like v25.0');
      patch.graphVersion = graphVersion;
    }
    const lang = str(b.templateLanguage);
    if (lang !== undefined) {
      if (lang && !/^[a-z]{2}(_[A-Z]{2})?$/.test(lang)) return bad('Template language must look like en or en_US');
      patch.templateLanguage = lang;
    }
    const prefix = str(b.templatePrefix);
    if (prefix !== undefined) {
      if (prefix && !/^[a-z0-9_]+$/.test(prefix)) return bad('Template prefix: lowercase letters, digits, underscores only');
      patch.templatePrefix = prefix;
    }

    for (const f of SECRET_FIELDS) {
      const v = str(b[f]);
      if (v) {
        if (f === 'webhookSecret' && v.length < 16) return bad('Webhook secret must be at least 16 characters');
        if ((f === 'serviceApiKey' || f === 'serviceAdminKey') && v.length < 16) return bad('API keys must be at least 16 characters');
        patch[f] = v;
      }
    }
    const clear: SecretField[] = Array.isArray(b.clearSecrets) ? b.clearSecrets.filter((x: any) => (SECRET_FIELDS as readonly string[]).includes(x)) : [];

    const db = getPool();
    const before = await loadWaSettings(db);
    await saveWaSettings(db, patch, clear);
    const after = await loadWaSettings(db);

    // The pause switch must also stop the drip service itself, otherwise queued leads keep receiving messages.
    let syncWarning: string | undefined;
    if (before.enabled !== after.enabled && isServiceConfigured(after)) {
      try {
        await servicePushConfig(after, { sendingEnabled: after.enabled });
      } catch (e: any) {
        syncWarning = `Saved, but could not ${after.enabled ? 'resume' : 'pause'} the drip service: ${e.message}`;
      }
    }

    return NextResponse.json({ success: true, settings: maskWaSettings(after), syncWarning });
  } catch (err: any) {
    console.error('[WA settings PUT]', err);
    return NextResponse.json({ success: false, error: 'Failed to save WhatsApp settings' }, { status: 500 });
  }
}
