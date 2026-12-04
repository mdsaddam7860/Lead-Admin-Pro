'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { MessageCircle, Loader2, Save, PlugZap, RefreshCw, CheckCircle2, XCircle, Dices, Copy } from 'lucide-react';
import { toast } from '@/lib/toast';

type SecretKey = 'serviceApiKey' | 'serviceAdminKey' | 'webhookSecret' | 'accessToken';
interface Loaded {
  enabled: boolean; serviceUrl: string; crmPublicUrl: string; phoneNumberId: string; wabaId: string;
  graphVersion: string; templateLanguage: string; templatePrefix: string;
  secrets: Record<SecretKey, { set: boolean; hint: string }>;
}

const inputCls = 'w-full rounded-xl bg-slate-900 border border-slate-700 text-slate-100 text-sm p-2.5 placeholder:text-slate-600 focus:outline-none focus:border-indigo-500';
const Field: React.FC<{ label: string; hint?: string; children: React.ReactNode }> = ({ label, hint, children }) => (
  <div className="space-y-1.5">
    <label className="text-xs font-bold text-slate-300 uppercase tracking-wide">{label}</label>
    {children}
    {hint && <p className="text-[11px] text-slate-500">{hint}</p>}
  </div>
);

export const WhatsAppSettingsCard: React.FC = () => {
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [origin, setOrigin] = useState('');
  const [form, setForm] = useState<Record<string, string>>({});
  const [secrets, setSecrets] = useState<Record<SecretKey, string>>({ serviceApiKey: '', serviceAdminKey: '', webhookSecret: '', accessToken: '' });
  const [enabled, setEnabled] = useState(false);
  const [busy, setBusy] = useState<'save' | 'test' | 'sync' | null>(null);
  const [testResult, setTestResult] = useState<any | null>(null);

  const load = useCallback(async () => {
    const res = await fetch('/api/crm/whatsapp/settings');
    const d = await res.json();
    if (!d.success) { toast.error(d.error || 'Could not load WhatsApp settings'); return; }
    const s: Loaded = d.settings;
    setLoaded(s);
    setOrigin(d.origin);
    setEnabled(s.enabled);
    setForm({ serviceUrl: s.serviceUrl, crmPublicUrl: s.crmPublicUrl, phoneNumberId: s.phoneNumberId, wabaId: s.wabaId, graphVersion: s.graphVersion, templateLanguage: s.templateLanguage, templatePrefix: s.templatePrefix });
  }, []);
  useEffect(() => { load(); }, [load]);

  const set = (k: string) => (e: React.ChangeEvent<HTMLInputElement>) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const setSecret = (k: SecretKey) => (e: React.ChangeEvent<HTMLInputElement>) => setSecrets((s) => ({ ...s, [k]: e.target.value }));
  const secretInput = (k: SecretKey, label: string, hint?: string) => (
    <Field label={label} hint={hint}>
      <input type="password" autoComplete="new-password" value={secrets[k]} onChange={setSecret(k)} className={inputCls}
        placeholder={loaded?.secrets[k].set ? `${loaded.secrets[k].hint} (saved, leave blank to keep)` : 'Not set'} />
    </Field>
  );

  const body = () => ({ ...form, ...secrets });

  const save = async () => {
    setBusy('save');
    try {
      const res = await fetch('/api/crm/whatsapp/settings', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...body(), enabled }) });
      const d = await res.json();
      if (!d.success) { toast.error(d.error || 'Save failed'); return; }
      setSecrets({ serviceApiKey: '', serviceAdminKey: '', webhookSecret: '', accessToken: '' });
      await load();
      d.syncWarning ? toast.warning(d.syncWarning, 'Saved') : toast.success('WhatsApp settings saved', 'Saved');
    } finally { setBusy(null); }
  };

  const test = async () => {
    setBusy('test'); setTestResult(null);
    try {
      const res = await fetch('/api/crm/whatsapp/settings/test', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body()) });
      const d = await res.json();
      d.success ? setTestResult(d) : toast.error(d.error || 'Test failed');
    } finally { setBusy(null); }
  };

  const sync = async () => {
    setBusy('sync');
    try {
      const res = await fetch('/api/crm/whatsapp/settings/sync', { method: 'POST' });
      const d = await res.json();
      if (!d.success) { toast.error(d.error || 'Sync failed'); return; }
      toast.success(`Pushed to drip service: ${d.pushed.join(', ')}`, 'Synced');
      (d.warnings || []).forEach((w: string) => toast.warning(w));
    } finally { setBusy(null); }
  };

  const genSecret = () => {
    const b = new Uint8Array(24); crypto.getRandomValues(b);
    setSecrets((s) => ({ ...s, webhookSecret: Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('') }));
  };

  if (!loaded) return <div className="glass-panel p-6 rounded-2xl border border-slate-800 text-slate-400 text-sm flex items-center gap-2"><Loader2 className="w-4 h-4 animate-spin" /> Loading WhatsApp settings…</div>;

  const callbackUrl = `${(form.crmPublicUrl || origin).replace(/\/+$/, '')}/api/crm/whatsapp/webhook`;
  const Row: React.FC<{ ok: boolean; title: string; detail: string }> = ({ ok, title, detail }) => (
    <div className="flex items-start gap-2 text-xs">
      {ok ? <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" /> : <XCircle className="w-4 h-4 text-red-400 shrink-0" />}
      <div><span className="font-bold text-white">{title}</span> <span className="text-slate-400">{detail}</span></div>
    </div>
  );

  return (
    <div className="glass-panel p-5 sm:p-6 rounded-2xl border border-emerald-500/30 bg-gradient-to-r from-slate-900/90 via-emerald-950/10 to-slate-900/90 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="p-3 rounded-2xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-400"><MessageCircle className="w-6 h-6" /></div>
          <div>
            <h3 className="text-base sm:text-lg font-bold text-white">WhatsApp Drip Campaign Settings</h3>
            <p className="text-xs text-slate-400">Owner only. Secrets are encrypted in the database and never shown again.</p>
          </div>
        </div>
        <label className="flex items-center gap-2 cursor-pointer select-none">
          <span className={`text-xs font-bold ${enabled ? 'text-emerald-300' : 'text-slate-400'}`}>{enabled ? 'Sending ON' : 'Sending OFF'}</span>
          <button type="button" onClick={() => setEnabled((v) => !v)} className={`w-11 h-6 rounded-full transition-all relative ${enabled ? 'bg-emerald-600' : 'bg-slate-700'}`} aria-pressed={enabled}>
            <span className={`absolute top-0.5 w-5 h-5 rounded-full bg-white transition-all ${enabled ? 'left-5' : 'left-0.5'}`} />
          </button>
        </label>
      </div>

      <div>
        <h4 className="text-sm font-bold text-white mb-2">Drip microservice</h4>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <Field label="Base URL" hint="e.g. http://localhost:4000"><input value={form.serviceUrl || ''} onChange={set('serviceUrl')} className={inputCls} placeholder="https://wa-drip.example.com" /></Field>
          {secretInput('serviceApiKey', 'Service API Key', 'The service\'s LEAD_GENERATOR_API_KEY')}
          {secretInput('serviceAdminKey', 'Service Admin Key (optional)', 'The service\'s ADMIN_API_KEY. Needed only to push settings and to pause/resume sending')}
          <Field label="CRM public URL (optional)" hint="Where the drip service reaches this CRM. Defaults to the address you are using now."><input value={form.crmPublicUrl || ''} onChange={set('crmPublicUrl')} className={inputCls} placeholder={origin} /></Field>
        </div>
      </div>

      <div>
        <h4 className="text-sm font-bold text-white mb-2">Status callbacks (drip service &rarr; CRM)</h4>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <div className="space-y-1.5">
            {secretInput('webhookSecret', 'Webhook Secret', 'At least 16 characters. Callbacks are signed with it (HMAC-SHA256)')}
            <button type="button" onClick={genSecret} className="text-[11px] text-indigo-300 hover:text-white inline-flex items-center gap-1"><Dices className="w-3 h-3" /> Generate a random secret</button>
          </div>
          <Field label="Callback URL" hint="Pushed to the drip service with 'Sync to service'">
            <div className="flex gap-2"><input readOnly value={callbackUrl} className={`${inputCls} font-mono text-xs`} />
              <button type="button" onClick={() => { navigator.clipboard?.writeText(callbackUrl); toast.info('Copied'); }} className="px-3 rounded-xl bg-slate-800 border border-slate-700 text-slate-300 hover:text-white"><Copy className="w-4 h-4" /></button></div>
          </Field>
        </div>
      </div>

      <div>
        <h4 className="text-sm font-bold text-white mb-2">Meta WhatsApp Cloud API</h4>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <Field label="Phone Number ID"><input value={form.phoneNumberId || ''} onChange={set('phoneNumberId')} className={inputCls} inputMode="numeric" /></Field>
          <Field label="WhatsApp Business Account ID"><input value={form.wabaId || ''} onChange={set('wabaId')} className={inputCls} inputMode="numeric" /></Field>
          {secretInput('accessToken', 'System User Access Token', 'Use a permanent System User token; temporary tokens expire in 24h')}
          <div className="grid grid-cols-3 gap-3">
            <Field label="Graph version"><input value={form.graphVersion || ''} onChange={set('graphVersion')} className={inputCls} placeholder="v25.0" /></Field>
            <Field label="Language"><input value={form.templateLanguage || ''} onChange={set('templateLanguage')} className={inputCls} placeholder="en" /></Field>
            <Field label="Template prefix"><input value={form.templatePrefix || ''} onChange={set('templatePrefix')} className={inputCls} placeholder="biz" /></Field>
          </div>
        </div>
      </div>

      <div className="flex flex-wrap gap-2">
        <button onClick={save} disabled={!!busy} className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white text-sm font-bold flex items-center gap-2">{busy === 'save' ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />} Save</button>
        <button onClick={test} disabled={!!busy} className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 disabled:opacity-50 border border-slate-700 text-white text-sm font-bold flex items-center gap-2">{busy === 'test' ? <Loader2 className="w-4 h-4 animate-spin" /> : <PlugZap className="w-4 h-4 text-emerald-400" />} Test connection</button>
        <button onClick={sync} disabled={!!busy || !loaded.secrets.serviceAdminKey.set} title={loaded.secrets.serviceAdminKey.set ? '' : 'Save the Service Admin Key first'} className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 disabled:opacity-40 border border-slate-700 text-white text-sm font-bold flex items-center gap-2">{busy === 'sync' ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCw className="w-4 h-4 text-sky-400" />} Sync to service</button>
      </div>

      {testResult && (
        <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-3 space-y-2">
          <Row ok={testResult.service.ok} title="Drip service" detail={testResult.service.detail} />
          <Row ok={testResult.meta.ok} title="Meta Cloud API" detail={`${testResult.meta.detail}${testResult.meta.verifiedName ? ` (${testResult.meta.verifiedName}, quality ${testResult.meta.quality || 'n/a'})` : ''}`} />
          <Row ok={testResult.templates.ok} title="Templates" detail={`${testResult.templates.detail} ${testResult.templates.sets.map((x: any) => `${x.set}: ${x.approved}/15 approved`).join(' · ')}`} />
          <Row ok={testResult.webhook.secretSet} title="Webhook" detail={testResult.webhook.detail} />
        </div>
      )}
    </div>
  );
};
