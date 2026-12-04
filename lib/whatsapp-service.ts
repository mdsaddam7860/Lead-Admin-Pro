import type { WaSettings } from './whatsapp-settings';

/** Thin client for the wa-drip microservice. Server-side only (uses API keys). */
export class WaServiceError extends Error {
  constructor(message: string, public status?: number) {
    super(message);
    this.name = 'WaServiceError';
  }
}

const base = (s: WaSettings) => s.serviceUrl.replace(/\/+$/, '');

async function call<T>(
  s: WaSettings,
  path: string,
  opts: { method?: string; body?: unknown; key?: 'api' | 'admin' | 'none'; timeoutMs?: number } = {}
): Promise<{ status: number; data: T }> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (opts.key !== 'none') headers['X-API-Key'] = opts.key === 'admin' ? s.serviceAdminKey : s.serviceApiKey;
  let res: Response;
  try {
    res = await fetch(`${base(s)}${path}`, {
      method: opts.method || 'GET',
      headers,
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
      signal: AbortSignal.timeout(opts.timeoutMs ?? 30_000),
      cache: 'no-store',
    });
  } catch (err: any) {
    throw new WaServiceError(`Drip service unreachable: ${err?.cause?.code || err?.message || 'network error'}`);
  }
  const data = (await res.json().catch(() => ({}))) as T;
  return { status: res.status, data };
}

export interface ServiceLeadStatus {
  placeId: string;
  sentMessageNumber: number;
  isInterested: boolean;
  optedOut: boolean;
  awaitingHumanReply: boolean;
  sequenceComplete: boolean;
  unreachable: boolean;
  hasWhatsAppPhone: boolean;
  lastSentAt: string | null;
  serviceType: string | null;
}

export interface ImportResponse {
  success: boolean;
  count: number;
  created: number;
  skippedExisting: number;
  invalid: { index: number; placeId?: string; error: string }[];
  error?: string;
}

export async function serviceImport(s: WaSettings, leads: unknown[]): Promise<ImportResponse> {
  const { status, data } = await call<ImportResponse>(s, '/api/integration/import', { method: 'POST', body: leads, timeoutMs: 120_000 });
  if (status === 401) throw new WaServiceError('Drip service rejected the API key (401)', 401);
  if (status >= 400 || !data.success) throw new WaServiceError(data.error || `Drip service error (${status})`, status);
  return data;
}

export async function serviceStatusBatch(s: WaSettings, placeIds: string[]): Promise<Map<string, ServiceLeadStatus>> {
  const out = new Map<string, ServiceLeadStatus>();
  for (let i = 0; i < placeIds.length; i += 500) {
    const { status, data } = await call<{ success: boolean; statuses: ServiceLeadStatus[] }>(s, '/api/integration/status/batch', {
      method: 'POST',
      body: { placeIds: placeIds.slice(i, i + 500) },
    });
    if (status >= 400 || !data.success) throw new WaServiceError(`Status lookup failed (${status})`, status);
    for (const st of data.statuses) out.set(st.placeId, st);
  }
  return out;
}

export async function serviceHealth(s: WaSettings) {
  return call<{ status?: string; db?: boolean }>(s, '/health', { key: 'none', timeoutMs: 8_000 });
}

/** 404 on an unknown id proves the key is accepted; 401 means it isn't. */
export async function serviceAuthProbe(s: WaSettings) {
  return call<unknown>(s, '/api/integration/status/__crm_ping__', { timeoutMs: 8_000 });
}

export async function servicePushConfig(s: WaSettings, patch: Record<string, string | boolean>) {
  if (!s.serviceAdminKey) throw new WaServiceError('Service Admin Key is not set, so settings cannot be pushed to the drip service');
  const { status, data } = await call<{ success: boolean; config?: unknown; error?: unknown }>(s, '/admin/config', {
    method: 'PUT',
    key: 'admin',
    body: patch,
    timeoutMs: 15_000,
  });
  if (status === 401) throw new WaServiceError('Drip service rejected the Admin API key (401)', 401);
  if (status >= 400 || !data.success) throw new WaServiceError(`Drip service refused the config (${status}): ${JSON.stringify(data.error ?? '')}`.slice(0, 300), status);
  return data.config;
}
