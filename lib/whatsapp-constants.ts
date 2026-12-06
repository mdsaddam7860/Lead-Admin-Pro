// Shared by client and server. Keep service keys in sync with wa-drip-service.
export const WA_SERVICES = [
  { key: 'WEB_DEV', label: 'Website Development' },
  { key: 'AI_AUTOMATION', label: 'AI Automation' },
  { key: 'INTEGRATION', label: 'API Integration' },
] as const;

export type WaServiceKey = (typeof WA_SERVICES)[number]['key'];

const LEGACY_SERVICE_MAP: Record<string, WaServiceKey> = {
  web_development: 'WEB_DEV',
  web_dev: 'WEB_DEV',
  ai_automation: 'AI_AUTOMATION',
  api_integration: 'INTEGRATION',
  integration: 'INTEGRATION',
};

export function normalizeWaServiceKey(v: unknown): WaServiceKey | null {
  if (typeof v !== 'string') return null;
  const trimmed = v.trim();
  const upper = trimmed.toUpperCase();
  if (WA_SERVICES.some((s) => s.key === upper)) return upper as WaServiceKey;
  return LEGACY_SERVICE_MAP[trimmed.toLowerCase()] ?? null;
}

export const isWaServiceKey = (v: unknown): v is WaServiceKey => normalizeWaServiceKey(v) !== null;

export const WA_STEP1_BUTTONS = [
  { type: 'QUICK_REPLY', label: 'Tell me more' },
  { type: 'QUICK_REPLY', label: 'Not Interested' },
  { type: 'URL', label: 'View Our Services' },
] as const;

export const WA_TOTAL_STEPS = 15;
export const WA_STEPS: { n: number; label: string }[] = [
  'Intro', 'Follow-up', 'Action-list offer', 'Free review offer', 'Quick chat offer',
  'Free checklist', 'Reply YES for ideas', 'Soft nudge', 'Check-in', 'Practical tip',
  'Free mini-review', 'Who handles this?', 'Opt-out reminder', 'Second-to-last note', 'Final message',
].map((label, i) => ({ n: i + 1, label }));

export type WaStatus =
  | 'ENROLLING' | 'QUEUED' | 'SENT' | 'DELIVERED' | 'READ'
  | 'COMPLETED' | 'REPLIED' | 'OPTED_OUT' | 'FAILED';

/** Higher wins. A lead's status only moves up (events can arrive out of order); FAILED is lowest. */
export const WA_STATUS_ORDER: WaStatus[] = [
  'FAILED', 'ENROLLING', 'QUEUED', 'SENT', 'DELIVERED', 'READ', 'COMPLETED', 'REPLIED', 'OPTED_OUT',
];

/** wa_status values that mean "already in the drip" for the skip / retry decision. */
export const WA_ACTIVE_STATUSES: WaStatus[] = [
  'ENROLLING', 'QUEUED', 'SENT', 'DELIVERED', 'READ', 'COMPLETED', 'REPLIED',
];

export const WA_SKIP_REASON_LABELS: Record<string, string> = {
  ALREADY_ENROLLED: 'Already enrolled / messaged',
  OPTED_OUT: 'Opted out of WhatsApp',
  NO_MOBILE_NUMBER: 'No valid mobile number',
  BLACKLISTED: 'On DND blacklist',
  ARCHIVED: 'In cold archive',
  TRASHED: 'In trash',
  CALL_NOT_INTERESTED: 'Marked Not Interested on call',
  CALL_WRONG_NUMBER: 'Marked Wrong Number on call',
  PREVIOUSLY_FAILED: 'Previous enrollment failed (enable retry)',
  ENROLL_IN_PROGRESS: 'Being enrolled by another request',
};

export const WA_FILTER_OPTIONS = [
  { value: 'ALL', label: 'WhatsApp: All' },
  { value: 'HUMAN_REPLY_NEEDED', label: 'Needs human reply' },
  { value: 'NOT_ENROLLED', label: 'Not enrolled' },
  { value: 'ENROLLED', label: 'Enrolled / messaged' },
  { value: 'REPLIED', label: 'Replied' },
  { value: 'COMPLETED', label: 'Sequence complete' },
  { value: 'OPTED_OUT', label: 'Opted out' },
  { value: 'FAILED', label: 'Failed' },
] as const;