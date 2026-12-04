// Shared by client and server. Keep service keys in sync with the drip microservice (GET /api/integration/services).

// Only Website Development is live for now (it uses the approved generic biz_seq_NN templates).
// To add a pitch later: create + get its 15 templates approved, add its key to ENABLED_SERVICE_TYPES on the
// drip service, then add the line here:
//   { key: 'ai_automation', label: 'AI Automation' },
//   { key: 'api_integration', label: 'API Integration' },
export const WA_SERVICES = [
  { key: 'web_development', label: 'Website Development' },
] as const;

export type WaServiceKey = (typeof WA_SERVICES)[number]['key'];
export const isWaServiceKey = (v: unknown): v is WaServiceKey => WA_SERVICES.some((s) => s.key === v);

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
  { value: 'NOT_ENROLLED', label: 'Not enrolled' },
  { value: 'ENROLLED', label: 'Enrolled / messaged' },
  { value: 'REPLIED', label: 'Replied' },
  { value: 'COMPLETED', label: 'Sequence complete' },
  { value: 'OPTED_OUT', label: 'Opted out' },
  { value: 'FAILED', label: 'Failed' },
] as const;
