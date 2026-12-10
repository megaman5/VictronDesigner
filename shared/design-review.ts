import { dataConnectionIssues } from './data-connections';
import type { ValidationIssue, ValidationResult } from './schema';
import { designRequirementsSchema, checkDesignRequirements, type RequirementCheck } from './design-requirements';
import { analyzeElectricalDesign, electricalFingerprint, type AnalysisResult, type AnalysisOptions, type AnalysisComponent, type AnalysisWire } from './electrical-analysis';

export type ReviewStatus = 'unchecked' | 'stale' | 'checking' | 'current' | 'failed';
export interface ReviewIssue extends ValidationIssue { id: string; ruleId: string }
export interface DesignReviewResult extends ValidationResult { issues: ReviewIssue[]; analysis: AnalysisResult; checkedFingerprint: string; requirementCheck?: RequirementCheck; layoutMetrics?: {avgComponentSpacing?: number; layoutEfficiency?: number} }
export function reviewFingerprint(input: { components: AnalysisComponent[]; wires: AnalysisWire[]; systemVoltage: number; options?: AnalysisOptions; requirements?: unknown }): string {
  // Match the JSON actually sent to the server: undefined object properties
  // are omitted by fetch's JSON.stringify, including optional panel ratings.
  const payload = { components: input.components, wires: input.wires, systemVoltage: input.systemVoltage,
    options: input.options ?? {}, ...(input.requirements === undefined ? {} : { requirements: input.requirements }) };
  return electricalFingerprint(JSON.parse(JSON.stringify(payload)));
}

/** Legacy structural rules remain useful; sizing is exclusively the shared engine's supported analysis. */
export function buildDesignReview(input: {components: AnalysisComponent[]; wires: AnalysisWire[]; systemVoltage: number; options?: AnalysisOptions; requirements?: unknown}, legacy: Pick<ValidationResult, "valid" | "score" | "issues"> & {metrics?: {avgComponentSpacing?: number; layoutEfficiency?: number}}): DesignReviewResult {
  const analysis = analyzeElectricalDesign(input, input.options);
  const issues: ValidationIssue[] = legacy.issues.flatMap(issue => {
    if (issue.category === 'layout') return [];
    if (issue.category !== 'wire-sizing') return [issue];
    if (/cannot determine current/i.test(issue.message)) return [];
    // Keep protection, missing gauges, grounding and parallel-conductor constraints.
    const currentEstimate = /insufficient for|running at|voltage drop:|Parallel wire runs used for/i.test(issue.message);
    if (!currentEstimate) return [issue];
    const value = issue.wireId ? analysis.wires[issue.wireId] : undefined;
    if (value?.status === 'known') return [];
    return [{...issue, severity: 'warning' as const, category: 'unresolved', message: `Legacy estimate (unverified): ${issue.message}`, suggestion: 'The shared analyzer cannot resolve this circuit. Review this estimate independently before relying on it.'}];
  });
  issues.push(...dataConnectionIssues(input.components as any[], input.wires as any[]));
  const add = (ruleId: string, issue: ValidationIssue) => issues.push(Object.assign(issue, { ruleId }));
  let requirementCheck: RequirementCheck | undefined;
  if (input.requirements !== undefined) {
    const parsed = designRequirementsSchema.safeParse(input.requirements);
    if (parsed.success) {
      requirementCheck = checkDesignRequirements(parsed.data, input.components as any[], input.wires as any[], input.systemVoltage);
      for (const issue of requirementCheck.issues) add(issue.ruleId, issue);
      for (const message of parsed.data.manualChecks ?? []) add('requirement.manual-review', {severity:'warning',category:'unresolved',message});
    } else add('requirement.invalid', {severity:'warning', category:'unresolved', message:'The saved requirements checklist could not be checked.'});
  }
  for (const value of Object.values(analysis.wires)) {
    if (value.reason === 'Data cables are not sized as power conductors.') continue;
    if (value.status !== 'known') add(`analysis.${value.status}`, { severity: 'warning', category: 'unresolved', wireId: value.wireId, message: value.reason ?? 'Wire analysis is unresolved.', suggestion: 'Review the connected equipment and declared values. This wire has no verified sizing result.' });
    for (const message of value.issues) {
      const equipmentRating = /Set the continuous current rating|exceeds its [\d.]+A continuous rating/.test(message);
      // Issues are verified checks, including those retained from a known relay state.
      // An unresolved result in another state must not erase a proven conductor overload.
      const wire = equipmentRating ? input.wires.find(w => w.id === value.wireId) : undefined;
      add(equipmentRating ? 'analysis.equipment-rating' : 'analysis.wire-sizing', {severity: 'error', category: 'wire-sizing', wireId: value.wireId, message, ...(wire ? {componentIds: [wire.fromComponentId, wire.toComponentId]} : {})});
    }
    for (const message of value.status === 'known' ? value.ratedOutputWarnings ?? [] : []) add('analysis.rated-output', {severity: 'warning', category: 'wire-sizing', wireId: value.wireId, message, suggestion: 'Upsize this cable if the inverter may run at full power later (Victron sizes the battery cable for the inverter rating).'});
  }
  for (const [id, value] of Object.entries(analysis.components)) if (value.status === 'unsupported') add('analysis.component-unsupported', {severity:'warning', category:'unresolved', componentIds:[id], message:value.reason ?? 'Component analysis is unsupported.'});
  for (const c of input.components.filter(c=>['lynx-distributor','lynx-class-t-power-in'].includes(c.type))) {
    const used=input.wires.filter(w=>(w.fromComponentId===c.id && w.fromTerminal?.startsWith('fuse-')) || (w.toComponentId===c.id && w.toTerminal?.startsWith('fuse-')));
    if (!used.length) continue;
    const rating=Number(c.properties?.fuseRating);
    if (!(rating>0) || (c.type==='lynx-class-t-power-in' && ![225,250,300,350,400].includes(rating))) add('analysis.equipment-rating',{severity:'error',category:'unresolved',componentIds:[c.id],message:`Set the installed ${c.type==='lynx-class-t-power-in'?'Class-T':'MEGA'} fuse rating for ${c.name || c.id}. Fuse holders alone do not provide protection.`});
    // Several conductors on one slot share one fuse: do not certify their total
    // from individual cable currents. The installation needs a slot-level review.
    add('lynx.fuse-manual-review',{severity:'warning',category:'unresolved',componentIds:[c.id],message:`Verify each installed fuse in ${c.name || c.id} against its circuit current, cable rating and interrupt capacity; integrated fuse coordination is not calculated.`});
  }
  // Operating charger current does not verify battery-fed branch protection.
  // Bare busbars have no slot fuse; retain an explicit coordination gate rather
  // than approving a smaller charger cable from its normal output alone.
  if (input.components.some(c => c.type === 'battery')) for (const wire of input.wires) {
    const endpoints = [[wire.fromComponentId,wire.fromTerminal],[wire.toComponentId,wire.toTerminal]];
    const charger = endpoints.find(([id,terminal]) => {
      const c=input.components.find(c=>c.id===id);
      return (c?.type==='mppt' && terminal==='batt-positive') || (c?.type==='orion-dc-dc' && terminal==='output-positive') || (c?.type==='blue-smart-charger' && terminal==='dc-positive');
    });
    if (!charger) continue;
    const hubEndpoint=endpoints.find(([id])=>id!==charger[0]);
    const hub=input.components.find(c=>c.id===hubEndpoint?.[0]);
    if (hub?.type!=='busbar-positive' && !(hub?.type==='lynx-power-in' && !String(hubEndpoint?.[1]).includes('negative') && !String(hubEndpoint?.[1]).startsWith('neg-'))) continue;
    add('protection.charger-branch-manual-review',{severity:'warning',category:'unresolved',wireId:wire.id,componentIds:[charger[0]!,hub.id],message:`Battery-fed charger branch on unfused ${hub.name || hub.id} requires protection coordination review. Charger output current does not establish cable fault protection.`,suggestion:'Verify a protective device in every battery-fed path against this cable rating and the equipment specifications. A Lynx Power In contains no branch fuses; do not assume the battery main fuse protects every smaller cable.'});
  }
  const seenIssues = new Set<string>();
  const enriched = issues.map(issue => {
    const ruleId = (issue as ReviewIssue).ruleId ?? `legacy.${issue.category}.${electricalFingerprint(issue.message.replace(/\d+(\.\d+)?/g, '#').replace(/"[^"]*"/g, '#'))}`;
    const id = electricalFingerprint({ruleId, components: issue.componentIds ?? [], wires: issue.wireIds ?? [issue.wireId], message: issue.message});
    return {...issue, ruleId, id};
  }).filter(issue => {
    const key=`${issue.id}:${issue.severity}`;
    if (seenIssues.has(key)) return false;
    seenIssues.add(key);return true;
  });
  const errors = enriched.filter(i => i.severity === 'error').length;
  const unresolvedCount = enriched.filter(i => i.category === 'unresolved').length;
  const warnings = enriched.filter(i => i.severity === 'warning' && i.category !== 'unresolved').length;
  const information = enriched.filter(i => i.severity === 'info').length;
  const score = Math.max(0, 100 - errors * 15 - unresolvedCount * 5 - warnings * 3 - information);
  return {score, layoutMetrics: legacy.metrics, valid: !enriched.some(i => i.severity === 'error'), issues: enriched, analysis, requirementCheck, checkedFingerprint: reviewFingerprint(input)};
}
export function reviewHeadline(result: ValidationResult | null, status: ReviewStatus): string {
  if (status === 'failed') return 'Review failed — retry to check this design';
  if (status === 'checking') return 'Checking current design…';
  if (status === 'stale') return 'Design changed — previous review is out of date';
  if (status !== 'current' || !result) return 'Design has not been checked';
  const errors = result.issues.filter(i => i.severity === 'error').length;
  const unresolved = result.issues.filter(i => i.category === 'unresolved').length;
  if (errors) return `${errors} error${errors === 1 ? '' : 's'} ${errors === 1 ? 'needs' : 'need'} attention`;
  if (unresolved) return `${unresolved} unresolved calculation${unresolved === 1 ? '' : 's'}`;
  return result.issues.some(i => i.severity === 'warning') ? 'Review warnings before proceeding' : 'No errors found in supported checks';
}
