import { checkDesignRequirements, isManualEquipmentRequirement, type DesignRequirements } from './design-requirements';
import { panelOperatingValue } from './pv-analysis';
import { buildDesignReview } from './design-review';
import { electricalFingerprint, ratedContinuousWatts, converterRatio } from './electrical-analysis';

export const AI_POLICY_VERSION = '2026-12-20.1';
export type AIBlockerKind = 'missing-equipment' | 'missing-specification' | 'unsupported-analysis' | 'repairable-wiring' | 'layout' | 'manual-requirement';
export interface AIBlocker { kind: AIBlockerKind; message: string; componentIds: string[]; wireId?: string; field?: string; suggestedType?: string }

/** Only provably impossible equipment changes prevent a fixed-canvas wiring request. */
export function wirePreflight(components: any[], requirements?: DesignRequirements): AIBlocker[] {
  const blockers: AIBlocker[] = [];
  const batteries = components.filter(c => c.type === 'battery');
  const protection = components.some(c => ['fuse', 'dc-breaker', 'lynx-class-t-power-in', 'lynx-distributor'].includes(c.type));
  if (batteries.length && !protection) blockers.push({ kind: 'missing-equipment', message: 'Add battery overcurrent protection (a fuse or DC breaker), then run AI Wire. Wiring alone cannot add protection.', componentIds: batteries.map(c => c.id), suggestedType: 'fuse' });
  // Series wiring can make a 24V bank from 12V batteries; it cannot turn a
  // fixed 24V main inverter into a 12V device. A converter permits separate domains.
  if (requirements) {
    for (const c of components.filter(c=>['inverter','multiplus','quattro','phoenix-inverter'].includes(c.type))) {
      const voltage=Number(c.properties?.voltage);
      if (voltage>0 && voltage!==requirements.dcVoltage && !components.some(c => c.type === 'orion-dc-dc' && converterRatio(c)?.inV === requirements.dcVoltage && converterRatio(c)?.outV === voltage)) blockers.push({kind:'missing-specification',componentIds:[c.id],field:'voltage',message:`${c.name || c.id} is rated ${voltage}V but the project is ${requirements.dcVoltage}V. Confirm the intended system voltage or add the correct converter before AI Wire.`});
    }
  }
  const displays = components.filter(c => c.type === 'gx-touch');
  if (displays.length && !components.some(c => c.type === 'cerbo')) blockers.push({kind:'missing-equipment',componentIds:displays.map(c=>c.id),suggestedType:'cerbo',message:'Add a Cerbo GX for the GX Touch HDMI and USB power connections before AI Wire. The display cannot connect directly to the battery.'});
  const mppts = components.filter(c => c.type === 'mppt');
  if (mppts.length && !components.some(c => c.type === 'solar-panel')) blockers.push({ kind: 'missing-equipment', message: 'Add the solar panels connected to your MPPT before running AI Wire.', componentIds: mppts.map(c => c.id), suggestedType: 'solar-panel' });
  if (requirements && ((requirements.equipment?.length ?? 0) || requirements.aggregates?.some(r => r.type === 'solar-panel'))) {
    // Equipment duty/count and PV wattage are independent of wiring. Battery
    // bank capacity and voltage are not: series/parallel wiring can change them.
    const equipmentIds = new Set((requirements.equipment ?? []).map(r => r.id));
    const solarIds = new Set((requirements.aggregates ?? []).filter(r => r.type === 'solar-panel').map(r => r.id));
    const check = checkDesignRequirements({...requirements, equipment: requirements.equipment ?? [], connections: requirements.connections ?? [], constraints: requirements.constraints ?? []}, components, [], requirements.dcVoltage);
    for (const issue of check.issues) {
      if (!equipmentIds.has(issue.ruleId) && !solarIds.has(issue.ruleId)) continue;
      const required = requirements.equipment?.find(r => r.id === issue.ruleId);
      const missingCount = required && !Object.keys(required.minimumProperties).length && !Object.keys(required.exactProperties ?? {}).length;
      blockers.push({ kind: missingCount ? 'missing-equipment' : 'missing-specification', message: `${issue.message} Update the fixed equipment before AI Wire.`, componentIds: issue.componentIds, ...(missingCount ? {suggestedType: required.type} : {}) });
    }
  }
  if (components.some(c => ['inverter','multiplus','quattro','phoenix-inverter'].includes(c.type)) && !components.some(c => ['ac-load','blue-smart-charger'].includes(c.type))) {
    const panels = components.filter(c => c.type === 'ac-panel');
    if (panels.length) blockers.push({kind:'missing-specification',componentIds:panels.map(c=>c.id),field:'watts',message:'Add the intended AC loads with watts or amps before AI Wire. An AC distribution panel is not a load; wiring alone cannot supply the missing demand.'});
  }
  const positive = (value: unknown) => typeof value === 'number' && Number.isFinite(value) && value > 0;
  for (const component of components) {
    const p = component.properties ?? {};
    if (component.type === 'solar-panel') {
      const value = panelOperatingValue(component);
      if (value.status !== 'known') blockers.push({ kind: 'missing-specification', componentIds: [component.id], field: value.reason?.includes('Isc') ? 'isc' : value.reason?.includes('Voc') ? 'voc' : 'watts', message: `${component.name ?? component.id}: ${value.reason} Check the panel datasheet and update Properties before AI Wire; wiring cannot change fixed ratings.` });
    }
    if (component.type === 'blue-smart-charger' && !positive(p.acInputAmps)) blockers.push({ kind: 'missing-specification', componentIds: [component.id], field: 'acInputAmps', message: `Set the rated AC input current for ${component.name ?? component.id} in Properties → Charger Specifications before AI Wire. Use the charger nameplate or datasheet; its DC output amps are not its AC input amps.` });
    let field: string | undefined;
    if (['dc-load', 'ac-load'].includes(component.type) && !positive(p.watts ?? p.power) && !positive(p.amps)) field = 'watts';
    if (component.type === 'mppt' && !positive(p.maxCurrent ?? p.amps)) field = 'maxCurrent';
    if (['inverter', 'multiplus', 'quattro', 'phoenix-inverter'].includes(component.type) && !components.some(c => c.type === 'ac-load') && !positive(p.dcInputAmps) && !positive(p.dcInputWatts) && !ratedContinuousWatts(component)) field = 'dcInputAmps';
    if (field) blockers.push({ kind: 'missing-specification', message: field === 'dcInputAmps' ? `Add the intended AC loads, or set the VA rating or DC input sizing current for ${component.name ?? component.id} in Properties, so its cables can be sized.` : `Set ${field} for ${component.name ?? component.id} in Properties before AI Wire.`, componentIds: [component.id], field });
  }
  return blockers;
}

export function classifyAIIssue(issue: any): AIBlockerKind {
  if (/^Legacy estimate \(unverified\)/i.test(issue.message)) return 'unsupported-analysis';
  if (/physical wire length|AI-estimated physical/i.test(issue.message)) return 'missing-specification';
  if (issue.category === 'layout') return 'layout';
  if (issue.category === 'requirements') return 'manual-requirement';
  if (issue.ruleId === 'analysis.equipment-rating') return 'missing-specification';
  if (issue.category !== 'unresolved') return 'repairable-wiring';
  if (issue.ruleId === 'analysis.unsupported' || issue.ruleId === 'analysis.component-unsupported' || /unsupported terminals/i.test(issue.message)) return 'unsupported-analysis';
  if (/set |declare|physical.*length|rated.*current|power factor/i.test(issue.message)) return 'missing-specification';
  if (/connect |disconnected|missing.*terminal|no connected|single supported source/i.test(issue.message) && !/multiple.source/i.test(issue.message)) return 'repairable-wiring';
  return 'unsupported-analysis';
}

export function isRepairableAIIssue(issue: any): boolean {
  return classifyAIIssue(issue) === 'repairable-wiring' &&
    (issue.severity === 'error' || issue.category === 'unresolved' ||
      (issue.category === 'ai-quality' && /not connected to any wires|disconnected/i.test(issue.message)));
}

export function candidateReview(candidate: any, systemVoltage: number) {
  return candidate.review ?? buildDesignReview({ components: candidate.components || [], wires: candidate.wires || [], systemVoltage }, candidate.validation ?? { score: 0, issues: [] });
}
export function candidateRank(candidate: any) {
  const issues = candidate.review?.issues ?? candidate.validation?.issues ?? [];
  return [candidate.requirementCheck?.issues?.length ?? 0,
    issues.filter((i: any) => i.severity === 'error' && i.category !== 'layout').length,
    issues.filter((i: any) => i.category === 'unresolved').length,
    -(candidate.review?.score ?? candidate.validation?.score ?? 0)];
}
export function prefersAICandidate(candidate: any, best: any) {
  if (!best) return true;
  const a = candidateRank(candidate), b = candidateRank(best);
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] < b[i];
  return false;
}
export function candidateDecision(candidate: any, minScore = 70) {
  const issues = candidate.review?.issues ?? candidate.validation?.issues ?? [];
  const fixedIds = new Set((candidate.requirements?.fixedEquipment ?? []).map((c: any) => c.id));
  const blockedRating = issues.some((i: any) => i.severity === 'error' && !/connected circuit|connected custom/i.test(i.message) && (i.ruleId === 'analysis.equipment-rating' || /voltage mismatch|(?:fuse|breaker).*undersized|fuse.*rating|exceed.*(?:inverter|capacity)/i.test(i.message)) && i.componentIds?.some((id: string) => fixedIds.has(id)));
  const fixedCanvas = fixedIds.size > 0 && (candidate.components ?? []).every((c: any) => fixedIds.has(c.id));
  const fixedBlockers = fixedCanvas ? wirePreflight(candidate.components ?? [], candidate.requirements) : [];
  // These conductor defects can be corrected independently of missing fixed
  // equipment specifications. Keep those blockers after the wiring repair;
  // hardware ratings and unsupported calculations are never waived.
  const safetyRepairs = issues.filter((i: any) => i.severity === 'error' && (
    (/is bypassed:/.test(i.message) && /cannot protect the wire/.test(i.message)) ||
    (i.category === 'wire-sizing' && i.wireId && /^Ground wire gauge .*should match hot\/neutral wire gauge/.test(i.message))
  ));
  if (safetyRepairs.length) return {stop:false,reason:'repairable-issues',continuationReasons:safetyRepairs.map((i: any)=>i.message)};
  if (blockedRating || fixedBlockers.length) return { stop: true, reason: 'fixed-equipment-needs-review', continuationReasons: [] };
  // AI Wire cannot add the missing fuse; say so instead of redrawing the wires.
  const needsFuse = (i: any) => fixedCanvas && i.ruleId === 'protection.charger-branch';
  const repairable = issues.filter((i: any) => isRepairableAIIssue(i) && !needsFuse(i));
  const manualIds = new Set((candidate.requirements?.equipment ?? []).filter(isManualEquipmentRequirement).map((e:any)=>e.id));
  const unmet = (candidate.requirementCheck?.issues ?? []).filter((i:any)=>!manualIds.has(i.ruleId));
  if (repairable.length || unmet.length) return { stop: false, reason: 'repairable-issues', continuationReasons: [...repairable.map((i: any) => i.message), ...unmet.map((i: any) => i.message)] };
  if (issues.some(needsFuse)) return { stop: true, reason: 'fixed-equipment-needs-review', continuationReasons: [] };
  const unresolved = issues.filter((i: any) => i.category === 'unresolved');
  if (unresolved.length || issues.some((i: any) => i.severity === 'error' && i.category !== 'layout')) return { stop: true, reason: 'unsupported-calculations', continuationReasons: [] };
  // Layout and prose requirements do not justify repeated electrical regeneration.
  return { stop: true, reason: candidate.requirementCheck?.complete && (candidate.review?.score ?? candidate.validation?.score ?? 0) >= minScore ? 'quality-threshold' : 'supported-checks-complete', continuationReasons: [] };
}

/** Ignore drawing order, wire IDs, and endpoint direction, but retain multiplicity and specifications. */
export function semanticCandidateSignature(candidate: any) {
  const components = (candidate.components ?? []).map((c: any) => ({ id: c.id, type: c.type, properties: c.properties })).sort((a: any, b: any) => a.id.localeCompare(b.id));
  const wires = (candidate.wires ?? []).map((w: any) => ({ ends: [`${w.fromComponentId}:${w.fromTerminal}`, `${w.toComponentId}:${w.toTerminal}`].sort(), polarity: w.polarity, gauge: w.gauge, length: w.length, conductorMaterial: w.conductorMaterial })).map(electricalFingerprint).sort();
  const issues = (candidate.review?.issues ?? candidate.validation?.issues ?? []).map((i: any) => ({ rule: i.ruleId ?? i.category, message: i.message, severity: i.severity, components: [...(i.componentIds ?? [])].sort() })).map(electricalFingerprint).sort();
  return electricalFingerprint({ components, wires, issues, requirements: candidate.requirementCheck?.issues });
}

export function wiringChanges(before: any[], after: any[]) {
  const key = (w: any) => electricalFingerprint({ ends: [`${w.fromComponentId}:${w.fromTerminal}`, `${w.toComponentId}:${w.toTerminal}`].sort(), gauge: w.gauge, length: w.length, polarity: w.polarity });
  const remaining = new Map<string, any[]>();
  for (const w of before) { const k = key(w); remaining.set(k, [...(remaining.get(k) ?? []), w]); }
  const added: any[] = [];
  for (const w of after) { const group = remaining.get(key(w)); if (group?.length) group.pop(); else added.push(w); }
  return { added, removed: Array.from(remaining.values()).flat() };
}
export class AICorrectionTracker {
  private signatures = new Map<string, number>();
  private best: any;
  private unproductive = 0;
  observe(candidate: any) {
    const improved = prefersAICandidate(candidate, this.best);
    if (improved) { this.best = candidate; this.unproductive = 0; } else this.unproductive++;
    const signature = semanticCandidateSignature(candidate);
    const count = (this.signatures.get(signature) ?? 0) + 1;
    this.signatures.set(signature, count);
    return { improved, stop: count >= 3 || this.unproductive >= 2, reason: count >= 3 ? 'repeated-candidate' : 'no-progress' };
  }
}
