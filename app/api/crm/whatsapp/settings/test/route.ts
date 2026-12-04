import { NextRequest, NextResponse } from 'next/server';
import { getPool, initDatabase } from '@/lib/db';
import { getSessionUser } from '@/lib/auth';
import { loadWaSettings, isServiceConfigured, type WaSettings } from '@/lib/whatsapp-settings';
import { serviceHealth, serviceAuthProbe } from '@/lib/whatsapp-service';

export const dynamic = 'force-dynamic';

const GRAPH = 'https://graph.facebook.com';

async function graphGet(path: string, token: string) {
  const res = await fetch(`${GRAPH}${path}`, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(10_000), cache: 'no-store' });
  const data: any = await res.json().catch(() => ({}));
  return { ok: res.ok, data };
}

// POST: non-destructive connectivity checks (no WhatsApp message is sent). Body may carry unsaved form values.
export async function POST(req: NextRequest) {
  try {
    await initDatabase();
    const user = getSessionUser(req);
    if (!user || user.role !== 'OWNER') {
      return NextResponse.json({ success: false, error: 'Access denied: only the Business Owner can test WhatsApp settings.' }, { status: 403 });
    }

    const saved = await loadWaSettings(getPool());
    const body = await req.json().catch(() => ({}));
    const s: WaSettings = { ...saved };
    for (const k of Object.keys(saved) as (keyof WaSettings)[]) {
      const v = body?.[k];
      if (typeof v === 'string' && v.trim() !== '') (s as any)[k] = v.trim();
    }
    s.serviceUrl = s.serviceUrl.replace(/\/+$/, '');

    // 1. Drip microservice: reachable, DB ok, API key accepted
    const service: { ok: boolean; detail: string } = { ok: false, detail: '' };
    if (!isServiceConfigured(s)) {
      service.detail = 'Service URL and API key are required.';
    } else {
      try {
        const h = await serviceHealth(s);
        if (h.status !== 200) service.detail = `Health check failed (HTTP ${h.status}).`;
        else {
          const probe = await serviceAuthProbe(s);
          if (probe.status === 401) service.detail = 'Service reachable, but the API key was rejected (401).';
          else if (probe.status === 404 || probe.status === 200) {
            service.ok = true;
            service.detail = `Reachable, API key accepted${h.data.db ? ', database OK' : ''}.`;
          } else service.detail = `Unexpected response from service (HTTP ${probe.status}).`;
        }
      } catch (e: any) {
        service.detail = e.message;
      }
    }

    // 2. Meta Cloud API: token valid for the phone number, and template approval status
    const meta: any = { ok: false, detail: '' };
    const templates: any = { ok: false, detail: '', sets: [] as any[] };
    if (!s.accessToken || !s.phoneNumberId) {
      meta.detail = 'Access token and Phone Number ID are required.';
      templates.detail = 'Skipped.';
    } else {
      try {
        const r = await graphGet(`/${s.graphVersion}/${s.phoneNumberId}?fields=display_phone_number,verified_name,quality_rating`, s.accessToken);
        if (!r.ok) meta.detail = r.data?.error?.message || 'Meta rejected the token / Phone Number ID.';
        else {
          meta.ok = true;
          meta.verifiedName = r.data.verified_name;
          meta.displayPhone = r.data.display_phone_number;
          meta.quality = r.data.quality_rating;
          meta.detail = `Token valid for ${r.data.display_phone_number || s.phoneNumberId}.`;
        }
      } catch (e: any) {
        meta.detail = `Could not reach Meta: ${e.message}`;
      }

      if (s.wabaId && meta.ok) {
        try {
          const counts = new Map<string, { approved: number; total: number }>();
          const re = new RegExp(`^${s.templatePrefix.replace(/[^a-z0-9_]/g, '')}_(?:(web|ai|api)_)?seq_(\\d{2})$`);
          let next: string | null = `${GRAPH}/${s.graphVersion}/${s.wabaId}/message_templates?fields=name,status,language&limit=200`;
          for (let page = 0; next && page < 5; page++) {
            const res: Response = await fetch(next, { headers: { Authorization: `Bearer ${s.accessToken}` }, signal: AbortSignal.timeout(10_000), cache: 'no-store' });
            const d: any = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(d?.error?.message || 'template lookup failed');
            for (const t of d.data || []) {
              const m = re.exec(t.name);
              if (!m || t.language !== s.templateLanguage) continue;
              // the generic biz_seq_NN set is the Website Development pitch
              const key = m[1] ? ({ web: 'web_development', ai: 'ai_automation', api: 'api_integration' } as any)[m[1]] : 'web_development';
              const c = counts.get(key) || { approved: 0, total: 0 };
              c.total++;
              if (t.status === 'APPROVED') c.approved++;
              counts.set(key, c);
            }
            next = d.paging?.next || null;
          }
          templates.sets = [...counts.entries()].map(([set, c]) => ({ set, ...c }));
          templates.ok = templates.sets.some((x: any) => x.approved === 15);
          templates.detail = templates.sets.length
            ? 'A template set can send only when all 15 of its templates are APPROVED.'
            : `No templates named ${s.templatePrefix}_*_seq_NN in language "${s.templateLanguage}". Run the createTemplates script.`;
        } catch (e: any) {
          templates.detail = `Template lookup failed: ${e.message}`;
        }
      } else {
        templates.detail = s.wabaId ? 'Skipped (Meta check failed).' : 'WhatsApp Business Account ID not set.';
      }
    }

    const webhook = { secretSet: !!s.webhookSecret, detail: s.webhookSecret ? 'Webhook secret is set.' : 'Webhook secret missing: status callbacks will be rejected.' };
    return NextResponse.json({ success: true, service, meta, templates, webhook });
  } catch (err: any) {
    console.error('[WA settings test]', err);
    return NextResponse.json({ success: false, error: 'Connection test failed unexpectedly' }, { status: 500 });
  }
}
