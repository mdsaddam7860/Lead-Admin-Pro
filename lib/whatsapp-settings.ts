import crypto from 'crypto';
import type { Pool } from 'mysql2/promise';

/**
 * WhatsApp configuration lives in `system_settings` (keys prefixed `wa_`).
 * Secrets are AES-256-GCM encrypted at rest so SQL dumps / DB readers don't get them in clear text.
 * Key: WA_SETTINGS_KEY env (recommended), falling back to JWT_SECRET.
 */
export interface WaSettings {
  enabled: boolean;
  serviceUrl: string;
  serviceApiKey: string;
  serviceAdminKey: string;
  webhookSecret: string;
  crmPublicUrl: string;
  phoneNumberId: string;
  wabaId: string;
  accessToken: string;
  graphVersion: string;
  templateLanguage: string;
  templatePrefix: string;
}

export const SECRET_FIELDS = ['serviceApiKey', 'serviceAdminKey', 'webhookSecret', 'accessToken'] as const;
export type SecretField = (typeof SECRET_FIELDS)[number];

const DB_KEYS: Record<keyof WaSettings, string> = {
  enabled: 'wa_enabled',
  serviceUrl: 'wa_service_url',
  serviceApiKey: 'wa_service_api_key',
  serviceAdminKey: 'wa_service_admin_key',
  webhookSecret: 'wa_webhook_secret',
  crmPublicUrl: 'wa_crm_public_url',
  phoneNumberId: 'wa_phone_number_id',
  wabaId: 'wa_waba_id',
  accessToken: 'wa_access_token',
  graphVersion: 'wa_graph_version',
  templateLanguage: 'wa_template_language',
  templatePrefix: 'wa_template_prefix',
};

const DEFAULTS: WaSettings = {
  enabled: false,
  serviceUrl: process.env.WA_SERVICE_URL || '',
  serviceApiKey: process.env.WA_SERVICE_API_KEY || '',
  serviceAdminKey: '',
  webhookSecret: process.env.WA_WEBHOOK_SECRET || '',
  crmPublicUrl: process.env.NEXT_PUBLIC_APP_URL || '',
  phoneNumberId: '',
  wabaId: '',
  accessToken: '',
  graphVersion: 'v25.0',
  templateLanguage: 'en',
  templatePrefix: 'biz',
};

// ---------- encryption ----------
const ENC_PREFIX = 'enc:v1:';
const encKey = () =>
  crypto.scryptSync(process.env.WA_SETTINGS_KEY || process.env.JWT_SECRET || 'super_secret_lead_radar_key_2026', 'leadcrm-wa-settings', 32);

export function encryptSecret(plain: string): string {
  if (!plain) return '';
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', encKey(), iv);
  const enc = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return ENC_PREFIX + Buffer.concat([iv, cipher.getAuthTag(), enc]).toString('base64');
}

export function decryptSecret(stored: string): string {
  if (!stored) return '';
  if (!stored.startsWith(ENC_PREFIX)) return stored; // tolerate manually inserted plain values
  try {
    const raw = Buffer.from(stored.slice(ENC_PREFIX.length), 'base64');
    const decipher = crypto.createDecipheriv('aes-256-gcm', encKey(), raw.subarray(0, 12));
    decipher.setAuthTag(raw.subarray(12, 28));
    return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString('utf8');
  } catch {
    return ''; // wrong key / corrupted: treat as not set rather than crash
  }
}

// ---------- load / save ----------
export async function loadWaSettings(db: Pool): Promise<WaSettings> {
  const [rows]: any = await db.execute("SELECT setting_key, setting_value FROM system_settings WHERE setting_key LIKE 'wa\\_%'");
  const map = new Map<string, string>(rows.map((r: any) => [r.setting_key, r.setting_value]));
  const out: any = { ...DEFAULTS };
  for (const field of Object.keys(DB_KEYS) as (keyof WaSettings)[]) {
    const raw = map.get(DB_KEYS[field]);
    if (raw === undefined) continue;
    if (field === 'enabled') out.enabled = raw === '1';
    else if ((SECRET_FIELDS as readonly string[]).includes(field)) out[field] = decryptSecret(raw);
    else out[field] = raw;
  }
  return out as WaSettings;
}

export interface WaSettingsPatch extends Partial<Omit<WaSettings, SecretField>>, Partial<Record<SecretField, string>> {}

/** Empty / undefined secret = keep existing. Use clearSecrets to remove one. */
export async function saveWaSettings(db: Pool, patch: WaSettingsPatch, clearSecrets: SecretField[] = []): Promise<void> {
  const upsert = (key: string, value: string) =>
    db.execute(
      `INSERT INTO system_settings (setting_key, setting_value) VALUES (?, ?)
       ON DUPLICATE KEY UPDATE setting_value = VALUES(setting_value), updated_at = CURRENT_TIMESTAMP`,
      [key, value]
    );

  for (const field of Object.keys(DB_KEYS) as (keyof WaSettings)[]) {
    const v = (patch as any)[field];
    const isSecret = (SECRET_FIELDS as readonly string[]).includes(field);
    if (isSecret) {
      if (clearSecrets.includes(field as SecretField)) {
        await db.execute('DELETE FROM system_settings WHERE setting_key = ?', [DB_KEYS[field]]);
      } else if (typeof v === 'string' && v.trim() !== '') {
        await upsert(DB_KEYS[field], encryptSecret(v.trim()));
      }
      continue;
    }
    if (v === undefined) continue;
    await upsert(DB_KEYS[field], field === 'enabled' ? (v ? '1' : '0') : String(v).trim());
  }
}

// ---------- safe view for the browser ----------
export interface MaskedWaSettings extends Omit<WaSettings, SecretField> {
  secrets: Record<SecretField, { set: boolean; hint: string }>;
}

export function maskWaSettings(s: WaSettings): MaskedWaSettings {
  const { serviceApiKey, serviceAdminKey, webhookSecret, accessToken, ...rest } = s;
  const m = (v: string) => ({ set: !!v, hint: v ? `••••${v.slice(-4)}` : '' });
  return { ...rest, secrets: { serviceApiKey: m(serviceApiKey), serviceAdminKey: m(serviceAdminKey), webhookSecret: m(webhookSecret), accessToken: m(accessToken) } };
}

export const isServiceConfigured = (s: WaSettings) => !!(s.serviceUrl && s.serviceApiKey);

export function webhookUrlFor(s: WaSettings, requestOrigin?: string): string {
  const base = (s.crmPublicUrl || requestOrigin || '').replace(/\/+$/, '');
  return base ? `${base}/api/crm/whatsapp/webhook` : '';
}
