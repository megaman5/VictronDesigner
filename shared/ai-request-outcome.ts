/** Log success describes checked design quality; request completion is separate. */
export interface AIRequestRecord {
  success?: boolean;
  errorMessage?: string;
  response?: {
    stopReason?: string;
    abortCause?: string;
    runStatus?: unknown;
    _debug?: { aiRouting?: unknown };
  } | null;
}
export type AIRequestOutcome = 'checked-draft' | 'needs-review' | 'blocked' | 'cancelled' | 'failed';
export function aiRequestOutcome(log: AIRequestRecord): AIRequestOutcome {
  const response = log.response;
  if (response?.stopReason === 'preflight-blocked' || response?.stopReason === 'clarification-required') return 'blocked';
  const routing = response?._debug?.aiRouting as { abortCause?: string } | undefined;
  const abortCause = response?.abortCause ?? routing?.abortCause;
  if (['client-disconnected', 'client-cancelled'].includes(abortCause ?? response?.stopReason ?? '')) return 'cancelled';
  if (log.errorMessage || response?.abortCause) return 'failed';
  const status = response?.runStatus as { requestCompleted?: boolean; outcome?: string; electricalCheck?: string; requirementsCheck?: string } | undefined;
  if (status?.requestCompleted === false) return 'failed';
  if (status?.outcome === 'needs-review' || (status?.requestCompleted === true &&
      (status.electricalCheck !== 'passed' || status.requirementsCheck !== 'complete'))) return 'needs-review';
  return log.success ? 'checked-draft' : 'failed';
}
export const AI_REQUEST_LABELS: Record<AIRequestOutcome, string> = {
  'checked-draft': 'Checked draft', 'needs-review': 'Needs review', blocked: 'Preflight blocked', cancelled: 'Cancelled', failed: 'Request failed',
};
/** Static wording only: customer prompts and design content must not enter alerts. */
export function aiReviewStopDescription(reason?: string): string {
  const descriptions: Record<string, string> = {
    'clarification-required': 'Paste the external project details or describe a change to this canvas.',
    'fixed-equipment-needs-review': 'The fixed equipment needs a user change before wiring can pass review.',
    'unsupported-calculations': 'Some calculations need equipment details that are not in the design.',
    'no-progress': 'Correction attempts stopped making progress.',
    'repeated-candidate': 'Correction attempts repeated the same result.',
    'layout-needs-review': 'The layout needs review.',
    'iteration-budget': 'The correction limit was reached.',
  };
  return descriptions[reason ?? ''] ?? 'The returned draft has unresolved review items.';
}
