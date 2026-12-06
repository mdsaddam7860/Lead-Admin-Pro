"use client";

import React, { useEffect, useMemo, useState } from "react";
import {
  X,
  MessageCircle,
  Loader2,
  AlertTriangle,
  CheckCircle2,
  Send,
  ExternalLink,
} from "lucide-react";
import { toast } from "@/lib/toast";
import {
  WA_SERVICES,
  WA_STEPS,
  WA_SKIP_REASON_LABELS,
  WA_STEP1_BUTTONS,
} from "@/lib/whatsapp-constants";

export interface WaEnrollFilters {
  status: string;
  callerId: string;
  leadType: string;
  search: string;
  view: string;
  wa: string;
}

interface Props {
  isOpen: boolean;
  selectedIds: number[];
  filters: WaEnrollFilters;
  totalMatching: number;
  onClose: () => void;
  onDone: () => void;
}

type Preview = {
  eligible: number;
  skipped: number;
  considered: number;
  matching: number;
  truncated: boolean;
  reasons: Record<string, number>;
};

export const WhatsAppEnrollModal: React.FC<Props> = ({
  isOpen,
  selectedIds,
  filters,
  totalMatching,
  onClose,
  onDone,
}) => {
  const [scope, setScope] = useState<"SELECTED" | "FILTERED">(
    selectedIds.length > 0 ? "SELECTED" : "FILTERED"
  );
  const [serviceType, setServiceType] = useState<string>("WEB_DEV");
  const [startMessage, setStartMessage] = useState<number>(1);
  const [previous, setPrevious] = useState<"SKIP" | "RETRY_FAILED">("SKIP");
  const [bypassCooldown, setBypassCooldown] = useState<boolean>(false);
  const [cfg, setCfg] = useState<{
    enabled: boolean;
    configured: boolean;
  } | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<any | null>(null);

  const filtersKey = JSON.stringify(filters);
  const idsKey = selectedIds.join(",");

  useEffect(() => {
    if (!isOpen) return;
    fetch("/api/crm/whatsapp/config")
      .then((r) => r.json())
      .then(
        (d) =>
          d.success && setCfg({ enabled: d.enabled, configured: d.configured })
      )
      .catch(() => {});
  }, [isOpen]);

  const payload = useMemo(
    () => ({
      scope,
      leadIds: selectedIds,
      filters,
      serviceType,
      startMessage,
      previous,
      bypassCooldown,
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      scope,
      idsKey,
      filtersKey,
      serviceType,
      startMessage,
      previous,
      bypassCooldown,
    ]
  );

  useEffect(() => {
    if (!isOpen || result) return;
    let cancelled = false;
    setPreviewing(true);
    const t = setTimeout(async () => {
      try {
        const res = await fetch("/api/crm/whatsapp/send", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ...payload, dryRun: true }),
        });
        const d = await res.json();
        if (cancelled) return;
        if (d.success) {
          setPreview({ ...d.summary, reasons: d.reasons });
          setError(null);
        } else setError(d.error || "Could not preview");
      } catch {
        if (!cancelled) setError("Could not reach the server");
      } finally {
        if (!cancelled) setPreviewing(false);
      }
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [isOpen, payload, result]);

  if (!isOpen) return null;

  const canSend =
    !!cfg?.enabled &&
    !!cfg?.configured &&
    !!preview &&
    preview.eligible > 0 &&
    !submitting &&
    !previewing;

  const submit = async () => {
    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch("/api/crm/whatsapp/send", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const d = await res.json();
      if (!d.success) {
        setError(d.error || "Enrollment failed");
        return;
      }
      setResult(d);
      const s = d.summary;
      if (s.failed > 0)
        toast.warning(
          `${s.enrolled} enrolled, ${s.failed} failed, ${s.skipped} skipped`,
          "WhatsApp enrollment"
        );
      else
        toast.success(
          `${s.enrolled} enrolled, ${s.skipped} skipped`,
          "WhatsApp enrollment"
        );
      onDone();
    } catch (e: any) {
      setError(e.message || "Enrollment failed");
    } finally {
      setSubmitting(false);
    }
  };

  const reasonRows = (reasons: Record<string, number>) =>
    Object.entries(reasons)
      .filter(([, n]) => n > 0)
      .map(([k, n]) => (
        <li key={k} className="flex justify-between gap-4">
          <span>
            {WA_SKIP_REASON_LABELS[k] ||
              (k === "FAILED" ? "Failed in drip service" : k)}
          </span>
          <span className="font-mono text-white">{n}</span>
        </li>
      ));

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/85 backdrop-blur-md animate-fade-in">
      <div className="glass-panel w-full max-w-xl rounded-2xl border border-slate-700 shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
        <div className="p-4 border-b border-slate-800 flex items-center justify-between bg-slate-900/90">
          <div className="flex items-center gap-2.5">
            <div className="p-2 rounded-xl bg-emerald-500/10 border border-emerald-500/20 text-emerald-400">
              <MessageCircle className="w-5 h-5" />
            </div>
            <div>
              <h3 className="font-bold text-white text-base">
                Enroll on WhatsApp Drip
              </h3>
              <p className="text-xs text-slate-400">
                15-message sequence, one message per day
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-all"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 space-y-4 overflow-y-auto flex-1 text-sm">
          {cfg && (!cfg.configured || !cfg.enabled) && (
            <div className="p-3 rounded-xl bg-amber-950/40 border border-amber-500/40 text-amber-200 text-xs flex gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>
                {!cfg.configured
                  ? "WhatsApp drip service is not configured yet."
                  : "WhatsApp sending is switched off."}{" "}
                Ask the Owner to update WhatsApp Settings (System tab).
              </span>
            </div>
          )}
          {error && (
            <div className="p-3 rounded-xl bg-red-950/50 border border-red-500/40 text-red-300 text-xs">
              {error}
            </div>
          )}

          {!result ? (
            <>
              <div className="space-y-2">
                <label className="text-xs font-bold text-slate-300 uppercase tracking-wide">
                  Who
                </label>
                <div className="grid grid-cols-1 gap-2">
                  <label
                    className={`flex items-center gap-2 p-2.5 rounded-xl border cursor-pointer ${
                      scope === "SELECTED"
                        ? "border-emerald-500/50 bg-emerald-500/10"
                        : "border-slate-700"
                    } ${
                      selectedIds.length === 0
                        ? "opacity-40 cursor-not-allowed"
                        : ""
                    }`}
                  >
                    <input
                      type="radio"
                      disabled={selectedIds.length === 0}
                      checked={scope === "SELECTED"}
                      onChange={() => setScope("SELECTED")}
                    />
                    <span className="text-slate-200">
                      Selected leads{" "}
                      <b className="text-white">({selectedIds.length})</b>
                    </span>
                  </label>
                  <label
                    className={`flex items-center gap-2 p-2.5 rounded-xl border cursor-pointer ${
                      scope === "FILTERED"
                        ? "border-emerald-500/50 bg-emerald-500/10"
                        : "border-slate-700"
                    }`}
                  >
                    <input
                      type="radio"
                      checked={scope === "FILTERED"}
                      onChange={() => setScope("FILTERED")}
                    />
                    <span className="text-slate-200">
                      All leads matching current filters{" "}
                      <b className="text-white">({totalMatching})</b>
                    </span>
                  </label>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <label className="text-xs font-bold text-slate-300 uppercase tracking-wide">
                    Service / pitch
                  </label>
                  <select
                    value={serviceType}
                    onChange={(e) => setServiceType(e.target.value)}
                    className="w-full rounded-xl bg-slate-900 border border-slate-700 text-slate-100 text-sm p-2.5"
                  >
                    {WA_SERVICES.map((s) => (
                      <option key={s.key} value={s.key}>
                        {s.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-bold text-slate-300 uppercase tracking-wide">
                    Start at message
                  </label>
                  <select
                    value={startMessage}
                    onChange={(e) => setStartMessage(Number(e.target.value))}
                    className="w-full rounded-xl bg-slate-900 border border-slate-700 text-slate-100 text-sm p-2.5"
                  >
                    {WA_STEPS.map((st) => (
                      <option key={st.n} value={st.n}>
                        {st.n}. {st.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              {startMessage > 1 && (
                <p className="text-[11px] text-amber-300">
                  Messages 1-{startMessage - 1} will be skipped for these leads.
                  Use this only for warm leads who already know you.
                </p>
              )}

              {startMessage === 1 && (
                <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-3 space-y-1.5">
                  <div className="text-[11px] font-bold text-slate-400 uppercase tracking-wide">
                    Step 1 Template Buttons
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {WA_STEP1_BUTTONS.map((btn) => (
                      <span
                        key={btn.label}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-800 border border-slate-700 text-[11px] font-semibold text-emerald-300"
                      >
                        {btn.type === "URL" && (
                          <ExternalLink className="w-3 h-3" />
                        )}
                        {btn.label}
                      </span>
                    ))}
                  </div>
                </div>
              )}

              <div className="space-y-2">
                <label className="text-xs font-bold text-slate-300 uppercase tracking-wide">
                  Already-messaged leads
                </label>
                <select
                  value={previous}
                  onChange={(e) => setPrevious(e.target.value as any)}
                  className="w-full rounded-xl bg-slate-900 border border-slate-700 text-slate-100 text-sm p-2.5"
                >
                  <option value="SKIP">
                    Skip leads already enrolled or messaged
                  </option>
                  <option value="RETRY_FAILED">
                    Also retry leads whose earlier enrollment failed
                  </option>
                </select>
                <p className="text-[11px] text-slate-500">
                  A running or finished sequence is never restarted, and
                  opted-out leads are never contacted.
                </p>
              </div>

              <label className="flex items-start gap-2.5 p-3 rounded-xl border border-slate-800 bg-slate-900/50 cursor-pointer">
                <input
                  type="checkbox"
                  checked={bypassCooldown}
                  onChange={(e) => setBypassCooldown(e.target.checked)}
                  className="mt-0.5 rounded border-slate-600 bg-slate-900 text-emerald-500 focus:ring-emerald-500"
                />
                <div className="space-y-0.5">
                  <span className="text-xs font-bold text-slate-200 block">
                    Bypass 24h cooldown
                  </span>
                  <span className="text-[11px] text-slate-400 block">
                    Skips the 24-hour cooldown gap only. Never overrides
                    opt-outs or failure caps.
                  </span>
                </div>
              </label>

              <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-3 space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-bold text-slate-300 uppercase tracking-wide">
                    Preview
                  </span>
                  {previewing && (
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-slate-400" />
                  )}
                </div>
                {preview ? (
                  <>
                    <div className="flex gap-4 text-slate-200">
                      <span>
                        <b className="text-emerald-300 text-lg">
                          {preview.eligible}
                        </b>{" "}
                        will be enrolled
                      </span>
                      <span>
                        <b className="text-slate-300 text-lg">
                          {preview.skipped}
                        </b>{" "}
                        skipped
                      </span>
                    </div>
                    {preview.truncated && (
                      <p className="text-[11px] text-amber-300">
                        {preview.matching} leads match; this run handles the
                        first {preview.considered}. Run again for the rest.
                      </p>
                    )}
                    {preview.skipped > 0 && (
                      <ul className="text-[11px] text-slate-400 space-y-0.5">
                        {reasonRows(preview.reasons)}
                      </ul>
                    )}
                  </>
                ) : (
                  <p className="text-xs text-slate-500">Calculating...</p>
                )}
              </div>
              <p className="text-[11px] text-slate-500">
                The first message goes out at the next daily run, not instantly.
              </p>
            </>
          ) : (
            <div className="space-y-3">
              <div className="flex items-center gap-2 text-emerald-300 font-bold">
                <CheckCircle2 className="w-5 h-5" /> Done
              </div>
              <div className="grid grid-cols-3 gap-2 text-center">
                <div className="rounded-xl bg-emerald-500/10 border border-emerald-500/30 p-2">
                  <div className="text-xl font-bold text-emerald-300">
                    {result.summary.enrolled}
                  </div>
                  <div className="text-[11px] text-slate-400">Enrolled</div>
                </div>
                <div className="rounded-xl bg-slate-800 border border-slate-700 p-2">
                  <div className="text-xl font-bold text-slate-200">
                    {result.summary.skipped}
                  </div>
                  <div className="text-[11px] text-slate-400">Skipped</div>
                </div>
                <div className="rounded-xl bg-red-500/10 border border-red-500/30 p-2">
                  <div className="text-xl font-bold text-red-300">
                    {result.summary.failed}
                  </div>
                  <div className="text-[11px] text-slate-400">Failed</div>
                </div>
              </div>
              {Object.keys(result.reasons || {}).length > 0 && (
                <ul className="text-xs text-slate-400 space-y-0.5">
                  {reasonRows(result.reasons)}
                </ul>
              )}
              {result.failed?.length > 0 && (
                <details className="text-xs text-slate-300">
                  <summary className="cursor-pointer text-red-300">
                    Show failures ({result.failed.length}
                    {result.summary.failed > result.failed.length ? "+" : ""})
                  </summary>
                  <ul className="mt-1 space-y-1 max-h-40 overflow-y-auto">
                    {result.failed.map((f: any) => (
                      <li key={f.id}>
                        <b>{f.name}</b>: {f.reason}
                      </li>
                    ))}
                  </ul>
                </details>
              )}
              {result.summary.truncated && (
                <p className="text-[11px] text-amber-300">
                  More leads match than one run handles. Run it again for the
                  rest.
                </p>
              )}
            </div>
          )}
        </div>

        <div className="p-4 border-t border-slate-800 bg-slate-900/90 flex justify-end gap-2">
          <button
            onClick={onClose}
            className="px-4 py-2 rounded-xl text-slate-300 hover:text-white hover:bg-slate-800 text-sm font-semibold"
          >
            {result ? "Close" : "Cancel"}
          </button>
          {!result && (
            <button
              onClick={submit}
              disabled={!canSend}
              className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 disabled:cursor-not-allowed text-white text-sm font-bold flex items-center gap-2"
            >
              {submitting ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Send className="w-4 h-4" />
              )}
              Enroll {preview?.eligible ?? 0} lead
              {preview?.eligible === 1 ? "" : "s"}
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
