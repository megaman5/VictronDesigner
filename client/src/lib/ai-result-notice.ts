/** Completion means a draft arrived; the checked result determines the notice. */
export function aiResultNotice(data: any, kind: 'Design' | 'Wiring') {
  const status = data.runStatus;
  const timedOut = ['run-deadline', 'provider-timeout', 'client-disconnected'].includes(data.stopReason);
  if (status?.electricalCheck === 'failed') return {
    title: `${kind} draft needs corrections`,
    description: `${status.electricalErrorCount ?? 'Some'} electrical errors remain. Open Review before using this draft. Undo is available.`,
    variant: 'destructive' as const,
  };
  if (status?.electricalCheck === 'not-checked') return { title: `${kind} layout draft`, description: 'Electrical checks were not performed. Open Review before wiring or installation. Undo is available.' };
  if (data.stopReason === 'provider-error') return {title: `${kind} draft needs review`, description:'The AI service could not finish. The earlier draft was kept; open Review before using it. Undo is available.'};
  if (timedOut || status?.electricalCheck === 'incomplete' || status?.outcome === 'needs-review' || status?.requirementsCheck && status.requirementsCheck !== 'complete') return {
    title: `${kind} draft needs review`,
    description: `${timedOut ? 'The time limit was reached; the best draft was kept. ' : ''}Some checks are incomplete. Open Review to see what needs attention. Undo is available.`,
  };
  return { title: `${kind} updated`, description: 'Undo is available.' };
}
