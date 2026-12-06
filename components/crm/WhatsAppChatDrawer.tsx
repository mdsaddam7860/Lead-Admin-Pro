"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  X,
  Send,
  Loader2,
  MessageCircle,
  AlertTriangle,
  RefreshCw,
  ChevronUp,
  Maximize2,
  Minimize2,
  Ban,
} from "lucide-react";
import { toast } from "@/lib/toast";

export interface ChatLead {
  id: number;
  place_id: string;
  name: string;
  phone?: string;
  wa_status?: string | null;
  wa_opted_out?: number | boolean;
  wa_needs_human_reply?: number | boolean;
}

interface ChatMessage {
  id: string;
  direction: "IN" | "OUT";
  text: string;
  timestamp: string;
  status?: string;
}

type ManualStopReason = "ONBOARDED" | "CALL_BOOKED" | "MANUAL_OPT_OUT";

interface Props {
  lead: ChatLead | null;
  onClose: () => void;
  onReplied?: () => void;
}

function normalizeMessage(raw: any, fallbackIdx: number): ChatMessage {
  const dirRaw = String(
    raw.direction || raw.role || raw.from || ""
  ).toUpperCase();
  const isInbound =
    dirRaw === "IN" ||
    dirRaw === "INBOUND" ||
    dirRaw === "USER" ||
    dirRaw === "LEAD" ||
    raw.fromMe === false;

  return {
    id: String(
      raw.id ??
        raw.waMessageId ??
        raw.messageId ??
        `${fallbackIdx}-${raw.createdAt || raw.timestamp || ""}`
    ),
    direction: isInbound ? "IN" : "OUT",
    text: String(raw.text ?? raw.body ?? raw.content ?? raw.message ?? ""),
    timestamp: String(
      raw.createdAt ?? raw.timestamp ?? raw.sentAt ?? new Date().toISOString()
    ),
    status: raw.status ? String(raw.status) : undefined,
  };
}

export const WhatsAppChatDrawer: React.FC<Props> = ({
  lead,
  onClose,
  onReplied,
}) => {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [sending, setSending] = useState(false);
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [conflictError, setConflictError] = useState<string | null>(null);
  const [isExpanded, setIsExpanded] = useState(false);

  // Manual Stop Drip state
  const [showStopConfirm, setShowStopConfirm] = useState(false);
  const [stopReason, setStopReason] = useState<ManualStopReason>("ONBOARDED");
  const [stoppingDrip, setStoppingDrip] = useState(false);
  const [isDripStopped, setIsDripStopped] = useState(false);
  const [stopError, setStopError] = useState<string | null>(null);

  const bottomRef = useRef<HTMLDivElement | null>(null);

  const fetchHistory = useCallback(
    async (opts?: { before?: string; silent?: boolean }) => {
      if (!lead?.place_id) return;
      const before = opts?.before;
      const silent = opts?.silent;

      if (!silent) {
        before ? setLoadingOlder(true) : setLoading(true);
        setError(null);
      }

      try {
        const qs = new URLSearchParams({ limit: "50" });
        if (before) qs.set("before", before);
        const res = await fetch(
          `/api/whatsapp/chat/${encodeURIComponent(
            lead.place_id
          )}?${qs.toString()}`,
          { cache: "no-store" }
        );
        const d = await res.json().catch(() => ({}));
        if (!res.ok || d.success === false) {
          if (!silent)
            setError(d.error || `Failed to load chat (${res.status})`);
          return;
        }

        const rawList: any[] = Array.isArray(d.messages)
          ? d.messages
          : Array.isArray(d.data)
          ? d.data
          : [];
        const normalized = rawList.map((m, i) => normalizeMessage(m, i));

        if (before) {
          setMessages((prev) => {
            const seen = new Set(prev.map((m) => m.id));
            const older = normalized.filter((m) => !seen.has(m.id));
            return [...older, ...prev];
          });
        } else if (silent) {
          setMessages((prev) => {
            const seen = new Set(prev.map((m) => m.id));
            const incoming = normalized.filter((m) => !seen.has(m.id));
            if (incoming.length === 0) return prev;
            if (
              incoming.some((m) => m.direction === "IN") &&
              !lead.wa_opted_out &&
              !isDripStopped
            ) {
              setConflictError(null);
            }
            setTimeout(
              () => bottomRef.current?.scrollIntoView({ behavior: "smooth" }),
              50
            );
            return [...prev, ...incoming];
          });
        } else {
          setMessages(normalized);
          setTimeout(
            () => bottomRef.current?.scrollIntoView({ behavior: "smooth" }),
            50
          );
        }

        if (!silent) {
          const cursor =
            d.nextCursor ??
            d.before ??
            d.pagination?.nextCursor ??
            d.pagination?.before ??
            null;
          const more =
            typeof d.hasMore === "boolean"
              ? d.hasMore
              : typeof d.pagination?.hasMore === "boolean"
              ? d.pagination.hasMore
              : Boolean(cursor && normalized.length > 0);
          setNextCursor(cursor ? String(cursor) : null);
          setHasMore(more);
        }
      } catch (e: any) {
        if (!silent) setError(e?.message || "Could not reach chat service");
      } finally {
        if (!silent) {
          before ? setLoadingOlder(false) : setLoading(false);
        }
      }
    },
    [lead?.place_id, lead?.wa_opted_out, isDripStopped]
  );

  useEffect(() => {
    if (!lead) return;
    const alreadyStopped =
      Boolean(lead.wa_opted_out) || lead.wa_status === "OPTED_OUT";
    setMessages([]);
    setNextCursor(null);
    setHasMore(false);
    setText("");
    setError(null);
    setShowStopConfirm(false);
    setStopReason("ONBOARDED");
    setStopError(null);
    setIsDripStopped(alreadyStopped);
    setConflictError(
      alreadyStopped ? "This lead has opted out of WhatsApp messages." : null
    );
    fetchHistory();

    const interval = setInterval(() => {
      fetchHistory({ silent: true });
    }, 4000);
    return () => clearInterval(interval);
  }, [lead, fetchHistory]);

  if (!lead || typeof document === "undefined") return null;

  const canStopDrip = Boolean(lead.wa_status) && !isDripStopped;

  const handleStopDrip = async () => {
    if (!lead.place_id || stoppingDrip) return;
    setStoppingDrip(true);
    setStopError(null);

    try {
      const res = await fetch(
        `/api/crm/whatsapp/leads/${encodeURIComponent(lead.place_id)}/stop`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ reason: stopReason }),
        }
      );
      const d = await res.json().catch(() => ({}));

      if (!res.ok || d.success === false) {
        const msg = d.error || `Failed to stop drip (${res.status})`;
        setStopError(msg);
        toast.error(msg, lead.name);
        return;
      }

      setIsDripStopped(true);
      setShowStopConfirm(false);
      setConflictError("WhatsApp drip stopped for this lead.");
      toast.success("WhatsApp drip stopped", lead.name);
      onReplied?.();
    } catch (e: any) {
      const msg = e?.message || "Failed to stop WhatsApp drip";
      setStopError(msg);
      toast.error(msg, lead.name);
    } finally {
      setStoppingDrip(false);
    }
  };

  const sendReply = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = text.trim();
    if (!trimmed || sending || conflictError) return;

    setSending(true);
    setError(null);
    try {
      const res = await fetch(
        `/api/whatsapp/chat/${encodeURIComponent(lead.place_id)}/reply`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ text: trimmed }),
        }
      );
      const d = await res.json().catch(() => ({}));

      if (res.status === 409) {
        setConflictError(
          d.error ||
            "Cannot reply: 24-hour customer service window is closed or lead opted out."
        );
        return;
      }
      if (!res.ok || d.success === false) {
        setError(d.error || `Failed to send reply (${res.status})`);
        return;
      }

      setText("");
      const appended: ChatMessage = {
        id: String(d.message?.id ?? d.waMessageId ?? `local-${Date.now()}`),
        direction: "OUT",
        text: trimmed,
        timestamp: new Date().toISOString(),
        status: "SENT",
      };
      setMessages((prev) => [...prev, appended]);
      setTimeout(
        () => bottomRef.current?.scrollIntoView({ behavior: "smooth" }),
        50
      );
      toast.success("WhatsApp reply sent", lead.name);
      onReplied?.();
    } catch (e: any) {
      setError(e?.message || "Failed to send reply");
    } finally {
      setSending(false);
    }
  };

  const oldestCursor = nextCursor || messages[0]?.id || undefined;

  return createPortal(
    <div className="fixed inset-0 z-50 flex justify-end bg-slate-950/75 backdrop-blur-sm animate-fade-in">
      <div
        className={`w-full bg-slate-950 border-l border-slate-800 shadow-2xl flex flex-col h-screen transition-all duration-200 ${
          isExpanded ? "max-w-4xl" : "max-w-lg"
        }`}
      >
        {/* Header */}
        <div className="p-4 border-b border-slate-800 bg-slate-900/95 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="p-2 rounded-xl bg-emerald-500/15 border border-emerald-500/30 text-emerald-400 shrink-0">
              <MessageCircle className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h3 className="font-bold text-white text-sm truncate">
                {lead.name}
              </h3>
              <p className="text-[11px] text-slate-400 font-mono truncate">
                {lead.phone || lead.place_id}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            {canStopDrip && (
              <button
                type="button"
                onClick={() => {
                  setShowStopConfirm((prev) => !prev);
                  setStopError(null);
                }}
                disabled={stoppingDrip}
                title="Stop automated WhatsApp drip"
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold border border-rose-500/35 bg-rose-500/10 text-rose-300 hover:bg-rose-500/20 hover:text-rose-200 transition-colors disabled:opacity-50"
              >
                <Ban className="w-3.5 h-3.5" />
                <span>Stop Drip</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => setIsExpanded((prev) => !prev)}
              title={isExpanded ? "Restore size" : "Enlarge chat"}
              className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-colors"
            >
              {isExpanded ? (
                <Minimize2 className="w-4 h-4" />
              ) : (
                <Maximize2 className="w-4 h-4" />
              )}
            </button>
            <button
              type="button"
              onClick={() => fetchHistory()}
              disabled={loading}
              title="Refresh messages"
              className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-colors"
            >
              <RefreshCw
                className={`w-4 h-4 ${loading ? "animate-spin" : ""}`}
              />
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-colors"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Inline Stop Drip Confirmation */}
        {showStopConfirm && !isDripStopped && (
          <div className="px-4 py-3 border-b border-rose-500/30 bg-rose-950/35 space-y-2.5">
            <div className="text-xs font-medium text-rose-200">
              Stop automated WhatsApp follow-ups for this lead?
            </div>
            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
              <select
                value={stopReason}
                onChange={(e) =>
                  setStopReason(e.target.value as ManualStopReason)
                }
                disabled={stoppingDrip}
                className="flex-1 rounded-lg bg-slate-900 border border-slate-700 px-2.5 py-1.5 text-xs text-slate-200 focus:outline-none focus:border-rose-400"
              >
                <option value="ONBOARDED">Customer Applied / Onboarded</option>
                <option value="CALL_BOOKED">Call Booked / Active Sales</option>
                <option value="MANUAL_OPT_OUT">Manual Opt-Out</option>
              </select>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setShowStopConfirm(false)}
                  disabled={stoppingDrip}
                  className="px-2.5 py-1.5 rounded-lg text-xs text-slate-300 hover:bg-slate-800 transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleStopDrip}
                  disabled={stoppingDrip}
                  className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-rose-600 hover:bg-rose-500 text-white transition-colors disabled:opacity-50 inline-flex items-center gap-1.5"
                >
                  {stoppingDrip && (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  )}
                  <span>{stoppingDrip ? "Stopping..." : "Confirm Stop"}</span>
                </button>
              </div>
            </div>
            {stopError && (
              <div className="text-[11px] text-rose-300">{stopError}</div>
            )}
          </div>
        )}

        {/* Messages */}
        <div className="flex-1 overflow-y-auto p-4 space-y-3 bg-slate-950">
          {hasMore && oldestCursor && (
            <div className="flex justify-center">
              <button
                type="button"
                onClick={() => fetchHistory({ before: oldestCursor })}
                disabled={loadingOlder}
                className="px-3 py-1.5 rounded-full bg-slate-900 hover:bg-slate-800 border border-slate-700 text-xs text-slate-300 font-semibold flex items-center gap-1.5 disabled:opacity-50"
              >
                {loadingOlder ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <ChevronUp className="w-3.5 h-3.5" />
                )}
                <span>Load older messages</span>
              </button>
            </div>
          )}

          {loading ? (
            <div className="h-full flex flex-col items-center justify-center text-slate-400 text-xs gap-2 py-12">
              <Loader2 className="w-5 h-5 animate-spin text-emerald-400" />
              <span>Loading WhatsApp conversation...</span>
            </div>
          ) : error ? (
            <div className="p-3 rounded-xl bg-red-950/50 border border-red-500/40 text-red-300 text-xs">
              {error}
            </div>
          ) : messages.length === 0 ? (
            <div className="text-center text-slate-500 text-xs py-12">
              No WhatsApp messages recorded for this lead yet.
            </div>
          ) : (
            messages.map((m) => {
              const isOut = m.direction === "OUT";
              return (
                <div
                  key={m.id}
                  className={`flex ${isOut ? "justify-end" : "justify-start"}`}
                >
                  <div
                    className={`max-w-[82%] rounded-2xl px-3.5 py-2.5 text-xs leading-relaxed shadow-sm border ${
                      isOut
                        ? "bg-emerald-600/20 border-emerald-500/35 text-emerald-50 rounded-br-sm"
                        : "bg-slate-900 border-slate-800 text-slate-100 rounded-bl-sm"
                    }`}
                  >
                    <p className="whitespace-pre-wrap break-words">{m.text}</p>
                    <div
                      className={`mt-1 text-[10px] flex items-center gap-1.5 ${
                        isOut
                          ? "justify-end text-emerald-300/70"
                          : "text-slate-500"
                      }`}
                    >
                      <span>{isOut ? "You" : "Lead"}</span>
                      <span>•</span>
                      <span>{new Date(m.timestamp).toLocaleString()}</span>
                    </div>
                  </div>
                </div>
              );
            })
          )}
          <div ref={bottomRef} />
        </div>

        {/* 409 Conflict / Stopped Banner */}
        {conflictError && (
          <div className="mx-4 mb-2 p-3 rounded-xl bg-amber-950/60 border border-amber-500/40 text-amber-200 text-xs flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
            <span>{conflictError}</span>
          </div>
        )}

        {/* Composer */}
        <form
          onSubmit={sendReply}
          className="p-3.5 border-t border-slate-800 bg-slate-900/95 flex items-center gap-2"
        >
          <input
            type="text"
            value={text}
            onChange={(e) => setText(e.target.value)}
            disabled={sending || !!conflictError}
            placeholder={
              conflictError
                ? "Manual replies unavailable"
                : "Type a WhatsApp reply..."
            }
            className="flex-1 rounded-xl bg-slate-950 border border-slate-700 px-3.5 py-2.5 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-emerald-500 disabled:opacity-50"
          />
          <button
            type="submit"
            disabled={sending || !text.trim() || !!conflictError}
            className="px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 disabled:cursor-not-allowed text-white text-xs font-bold flex items-center gap-1.5 transition-all"
          >
            {sending ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Send className="w-4 h-4" />
            )}
            <span>Send</span>
          </button>
        </form>
      </div>
    </div>,
    document.body
  );
};
