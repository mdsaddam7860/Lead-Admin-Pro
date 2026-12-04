'use client';

import React from 'react';
import { MessageCircle } from 'lucide-react';
import { WA_SERVICES, WA_TOTAL_STEPS } from '@/lib/whatsapp-constants';

const STYLES: Record<string, { label: string; cls: string }> = {
  ENROLLING: { label: 'Enrolling…', cls: 'bg-slate-700/60 text-slate-200 border-slate-600' },
  QUEUED: { label: 'Queued', cls: 'bg-sky-500/15 text-sky-300 border-sky-500/30' },
  SENT: { label: 'Sent', cls: 'bg-blue-500/15 text-blue-300 border-blue-500/30' },
  DELIVERED: { label: 'Delivered', cls: 'bg-indigo-500/15 text-indigo-300 border-indigo-500/30' },
  READ: { label: 'Read', cls: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30' },
  REPLIED: { label: 'Replied: follow up', cls: 'bg-amber-500/20 text-amber-300 border-amber-500/40 animate-pulse' },
  COMPLETED: { label: 'Sequence done', cls: 'bg-teal-500/15 text-teal-300 border-teal-500/30' },
  OPTED_OUT: { label: 'Opted out', cls: 'bg-rose-500/15 text-rose-300 border-rose-500/30' },
  FAILED: { label: 'Failed', cls: 'bg-red-500/15 text-red-300 border-red-500/30' },
};

export const WhatsAppBadge: React.FC<{ lead: any }> = ({ lead }) => {
  const status: string | null = lead.wa_status || null;
  if (!status) {
    return <span className="text-[10px] text-slate-500 font-medium">Not enrolled</span>;
  }
  const st = STYLES[status] || STYLES.QUEUED;
  const service = WA_SERVICES.find((s) => s.key === lead.wa_service_type)?.label;
  const tooltip = [
    service && `Pitch: ${service}`,
    lead.wa_last_sent_at && `Last sent: ${new Date(lead.wa_last_sent_at).toLocaleString()}`,
    lead.wa_last_error && `Last error: ${lead.wa_last_error}`,
  ].filter(Boolean).join('\n');

  return (
    <div className="space-y-1" title={tooltip || undefined}>
      <span className={`inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full border ${st.cls}`}>
        <MessageCircle className="w-3 h-3" />
        {st.label}
      </span>
      {lead.wa_current_step > 0 && (
        <div className="text-[10px] text-slate-400 font-mono">Msg {lead.wa_current_step}/{WA_TOTAL_STEPS}</div>
      )}
      {service && <div className="text-[10px] text-slate-500">{service}</div>}
    </div>
  );
};
