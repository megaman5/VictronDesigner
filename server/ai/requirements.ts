import { createHash } from 'node:crypto';
import { restoreWireLengths } from './wire-lengths';
import type { Response } from 'express';
import { buildDesignReview } from '../../shared/design-review';
import { checkDesignRequirements, designRequirementsSchema, extractDesignRequirements, type RequirementCheck, requestedDCVoltage, requestedInverterRatings } from '../../shared/design-requirements';
import { AI_POLICY_VERSION, isRepairableAIIssue } from '../../shared/ai-policy';
import { ELECTRICAL_ENGINE_VERSION, converterRatio } from '../../shared/electrical-analysis';
import { getComponentDimensions } from '../../client/src/lib/terminal-config';
import { parseReferenceImage } from './reference-image';

// Access to another product's private project is not supplied by a canvas.
// Ask for its contents rather than treating a capability question as an edit.
function requiresExternalProjectAccess(prompt: string) {
  const direct = /\b(?:look\s+(?:at|in(?:to)?|inside)|access|open|inspect|view|read|check|bekijk|openen)\s+(?:(?:my|our|the|a|mijn|ons|het|een)\s+)?(?:claude|chatgpt|gemini)\s+(?:project|chat|conversation)\b/i;
  const dutch = /\b(?:in|naar)\s+(?:mijn|ons|het|een)\s+(?:claude|chatgpt|gemini)\s+project\b[^.!?;\n]{0,40}\b(?:kijken|lezen|inzien)\b/i;
  return prompt.split(/[.!?;\n]+/).some(clause => {
    const match=direct.exec(clause) ?? dutch.exec(clause);
    if (!match) return false;
    const prefix=clause.slice(0,match.index), suffix=clause.slice(match.index+match[0].length);
    // "I read ..." describes the user's own action; pasted details are local
    // input. Neither asks us to access the external account.
    if (/^\s*(?:I|we|ik|wij)\s+(?:(?:have|had|already|just|heb|hebben)\s+)*$/i.test(prefix)) return false;
    if (/\b(?:do not|don't|never|no need to)\b[^,;]*$/i.test(prefix) || /^\s*niet\b/i.test(clause)) return false;
    if (/^\s*(?:\(\s*)?(?:(?:details|contents?|notes|summary|text|design|export)\s+)?(?:(?:I|we)(?:['’]ve|\s+have)?\s+)?(?:pasted|copied|included|provided|shown|below|above|here)\b/i.test(suffix)) return false;
    return true;
  });
}

export function createRequirementContext(body: any) {
  if (!body.referenceImage && requiresExternalProjectAccess(String(body.prompt || ''))) throw Object.assign(
    new Error('I cannot access private Claude, ChatGPT or Gemini projects. Please paste the relevant design details or describe the change you want on this canvas. Your current design has not been changed.'),
    {status:422,field:'prompt',stopReason:'clarification-required'});
  const systemVoltage = (body.existingDesign || Array.isArray(body.components) ? undefined : requestedDCVoltage(String(body.prompt || ''))) ?? Number(body.systemVoltage ?? 12);
  if (!Number.isFinite(systemVoltage) || systemVoltage <= 0) throw Object.assign(new Error('Set a positive DC system voltage.'), {status:400});
  const prompt = String(body.prompt || '');
  const existing = body.components ?? body.existingDesign?.components ?? [];
  const conflictingKit = requestedInverterRatings(prompt).find(r => r.voltage !== systemVoltage && !existing.some((c:any) => c.type === 'orion-dc-dc' && converterRatio(c)?.inV === systemVoltage && converterRatio(c)?.outV === r.voltage));
  if (conflictingKit && !/\b(?:orion|dc[- ]?dc)\b/i.test(prompt)) throw Object.assign(new Error(`The requested inverter is rated ${conflictingKit.voltage}V but the project is ${systemVoltage}V. Confirm the intended project voltage in settings or specify the correct DC-DC converter. Existing battery ratings have not been changed.`), {status:422,field:'systemVoltage'});
  const parsed = designRequirementsSchema.safeParse(body.requirements || extractDesignRequirements(String(body.prompt || ''), systemVoltage));
  if (!parsed.success) throw Object.assign(new Error(`Invalid design requirements: ${parsed.error.issues.map(issue => `${issue.path.join('.')}: ${issue.message}`).join('; ')}`), { status: 400 });
  const requirements = parsed.data;
  // Older load-box prompts were saved as appliance requirements. Correct only
  // that proven parser shape; retain genuine appliance specifications.
  const savedPrompt = requirements.constraints.join(' ');
  const savedEquipment = extractDesignRequirements(savedPrompt, systemVoltage).equipment;
  if (/\bac load (?:box(?:es)?|cent(?:er|re)s?)\b/i.test(savedPrompt) &&
      savedEquipment.some(e => e.type === 'ac-panel') && !savedEquipment.some(e => e.type === 'ac-load')) {
    for (const requirement of requirements.equipment) {
      if (requirement.type === 'ac-load' && !requirement.name && !Object.keys(requirement.minimumProperties).length && !Object.keys(requirement.exactProperties ?? {}).length) requirement.type = 'ac-panel';
    }
  }
  const extracted = extractDesignRequirements(prompt, systemVoltage);
  for (const required of extracted.equipment.filter(e => e.type === 'custom')) {
    const present=requirements.equipment.find(e => e.type === required.type && e.name?.toLowerCase() === required.name?.toLowerCase());
    if (present) present.quantity=Math.max(present.quantity,required.quantity);
    else requirements.equipment.push({...required,id:`prompt-${required.id}`});
  }
  requirements.manualChecks = Array.from(new Set([...(requirements.manualChecks ?? []), ...(extracted.manualChecks ?? [])]));
  // Project voltage is authoritative after a manual change; prompt changes also
  // update the saved checklist rather than trapping the project behind a 422.
  requirements.dcVoltage = systemVoltage;
  body.systemVoltage = systemVoltage;
  if (Array.isArray(body.components) || body.existingDesign?.wires?.length) requirements.mode = "electrical";
  if (Array.isArray(body.components)) requirements.fixedEquipment = body.components.map((c: any) => ({ id: c.id, type: c.type, properties: c.properties }));
  // A controller-only edit must not silently discard existing panels.
  if (body.existingDesign && /\b(?:replace|change|upgrade)\b/i.test(prompt) && /\bmppts?\b/i.test(prompt) && !/\b(?:panels?|arrays?|solar|pv|remove|delete)\b/i.test(prompt)) {
    const watts = existing.filter((c:any)=>c.type==='solar-panel').reduce((sum:number,c:any)=>sum+Number(c.properties?.watts||0),0);
    if (watts > 0) requirements.aggregates = [...(requirements.aggregates || []), {id:'aggregate.preserved-solar-power',type:'solar-panel',property:'watts',minimum:watts}];
  }

  for (const connection of requirements.connections) {
    const a = existing.find((c: any) => c.id === connection.fromComponentId), b = existing.find((c: any) => c.id === connection.toComponentId);
    const battery = a?.type === 'battery' ? a : b?.type === 'battery' ? b : null;
    const other = battery === a ? b : a;
    if (connection.polarity === 'positive' && battery && other && !['fuse', 'dc-breaker', 'lynx-class-t-power-in', 'lynx-distributor'].includes(other.type)) throw Object.assign(new Error('A required direct battery-positive connection conflicts with battery overcurrent protection. Require a protected path through a fuse or DC breaker instead.'), { status: 422, field: `requirements.connections.${connection.id}` });
  }
  // Only the picture's size and hash are kept, so logs stay small and the
  // input hash still changes when the picture does.
  const referenceImage = parseReferenceImage(body.referenceImage);
  const inputSnapshot = { prompt: body.prompt || '', systemVoltage, settings: { maxIterations: body.maxIterations ?? 6, minQualityScore: body.minQualityScore ?? 70, validationFeedback: body.validationFeedback ?? null, wireCalculationIssues: body.wireCalculationIssues ?? [] }, existingDesign: body.existingDesign || (body.components ? { components: body.components, wires: body.wires || [] } : null), requirements, ...(referenceImage ? { referenceImage: { bytes: referenceImage.bytes, sha256: referenceImage.sha256 } } : {}) };
  const inputHash = createHash('sha256').update(JSON.stringify(inputSnapshot)).digest('hex');
  const allowWireLengthChanges = /\blengths?\b|\blonger\b|\bshorter\b|\b\d+(?:\.\d+)?\s*(?:ft|feet|foot|meters?|metres?|m)\b/i.test(String(body.prompt || ''));
  return { requirements, inputHash, inputSnapshot, allowWireLengthChanges, referenceImage, abortCause: undefined as (() => string | undefined) | undefined };
}
export function annotateCandidate(candidate: any, context: ReturnType<typeof createRequirementContext>) {
  if (context.requirements.mode === 'layout') candidate.wires = [];
  restoreWireLengths(candidate.wires ?? [], context.inputSnapshot.existingDesign?.wires ?? [], context.allowWireLengthChanges);
  candidate.systemVoltage = context.inputSnapshot.systemVoltage;
  candidate.requirements = context.requirements;
  candidate.inputHash = context.inputHash;
  candidate.requirementCheck = checkDesignRequirements(context.requirements, candidate.components || [], candidate.wires || [], context.inputSnapshot.systemVoltage);
  if (candidate.validation) candidate.review = buildDesignReview({ components: candidate.components || [], wires: candidate.wires || [], systemVoltage: context.inputSnapshot.systemVoltage, requirements: context.requirements }, candidate.validation);
  if (context.requirements.mode === 'layout' && candidate.review) {
    candidate.review.issues = candidate.review.issues.filter((issue: any) => issue.category === 'layout' || issue.category === 'requirements');
    candidate.review.valid = !candidate.review.issues.some((issue: any) => issue.severity === 'error');
    candidate.review.score = Math.max(0, 100 - candidate.review.issues.filter((issue: any) => issue.severity === 'error').length * 15);
  }
  if (candidate.review) {
    candidate.review.score = Math.min(candidate.review.score, Math.max(0, 100 - candidate.requirementCheck.issues.length * 15));
    const claims = JSON.stringify({description:candidate.description,recommendations:candidate.recommendations,components:candidate.components});
    if (!candidate.review.issues.some((i:any) => i.ruleId === 'approval.manual-review') && /\b(?:victron[ -]approved|manufacturer[ -]approved|certified (?:safe|installation)|installation[ -]ready|fully compliant)\b/i.test(claims)) {
      candidate.review.issues.push({severity:'warning',category:'unresolved',ruleId:'approval.manual-review',message:'Manufacturer approval, mounting suitability and installation compliance have not been verified. Confirm against the equipment manuals and an installer review.'});
      candidate.review.score = Math.min(candidate.review.score,95);
    }
  }
  const issues = candidate.review?.issues ?? [];
  const errors = issues.filter((issue: any) => issue.severity === 'error' && issue.category !== 'layout' && issue.category !== 'requirements');
  const unresolved = issues.filter((issue: any) => issue.category === 'unresolved' && issue.ruleId !== 'requirement.manual-review');
  candidate.runStatus = { requestCompleted: true, usableCandidate: Boolean(candidate.components?.length), electricalCheck: context.requirements.mode === 'layout' ? 'not-checked' : errors.length ? 'failed' : unresolved.length ? 'incomplete' : candidate.review ? 'passed' : 'not-checked', requirementsCheck: candidate.requirementCheck.status, electricalErrorCount: errors.length, unresolvedCount: unresolved.length, checkedRequirementCount: candidate.requirementCheck.checkedCount, policyVersion: AI_POLICY_VERSION, analysisVersion: ELECTRICAL_ENGINE_VERSION };
  candidate.runStatus.layoutCheck = issues.some((issue:any) => issue.category === 'layout' && issue.severity === 'error') ? 'failed' : 'passed';
  const abortCause = context.abortCause?.();
  if (abortCause) { candidate.stopReason = abortCause; candidate.runStatus.requestCompleted = false; }
  candidate.runStatus.outcome = !abortCause && candidate.runStatus.layoutCheck === 'passed' && candidate.runStatus.electricalCheck === 'passed' && candidate.requirementCheck.complete ? 'checked-draft' : 'needs-review';
  if (candidate.review) candidate.qualityScore = candidate.review.score;
  if (candidate.runStatus.outcome === 'needs-review' && !candidate.description) candidate.description = context.requirements.mode === 'layout' ? 'Layout draft only. Electrical connections and installation have not been checked.' : 'Draft needs review. Resolve the listed errors, incomplete calculations and requirements before using it.';
  if (!String(candidate.description ?? '').startsWith('Unverified AI description:') && /\b(?:approved|certified|fully (?:safe|validated)|installation.ready)\b/i.test(candidate.description ?? '')) candidate.description = `Unverified AI description: ${candidate.description} Manufacturer approval and installation compliance have not been checked.`;
  return candidate;
}
export function prefersRequirementCandidate(candidate: RequirementCheck, best: RequirementCheck | undefined) {
  if (!best) return true;
  return candidate.issues.length < best.issues.length;
}
export function requirementFeedback(context: ReturnType<typeof createRequirementContext>, best?: any) {
  return `\n\nREVIEWED REQUIREMENTS:\n${JSON.stringify(context.requirements)}\nUNMET REQUIREMENTS:\n${best?.requirementCheck?.issues.map((issue: any) => issue.message).join('\n') || 'None detected; preserve all requested equipment and circuits.'}\nUse only the supplied prompt, pictures and canvas; private projects in other services are not accessible. Preserve unaffected component IDs, properties, names, and positions. Repair only equipment and connections affected by the listed issues. Never reduce requested load watts, peak current, battery capacity or change voltage ratings to improve a score. Correct generated properties that contradict the explicit requested model; preserve supplied hardware ratings. Honor exactProperties model ratings: powerRating is apparent power in VA, not continuous watts; a 3000VA model must remain powerRating:3000. Wall mounts are accessories, not extra powered displays. Isolation transformers and RCBOs are manual-equipment requirements: do not invent generic custom placeholders or their terminals. Preserve supplied custom hardware and list missing devices for manual configuration. Do not invent installed fuse ratings; leave unknown ratings for manual review. Do not claim manufacturer approval or installation certification. Sensor, data and remote control requests require explicit compatible terminals and connections; a name or property is not a circuit.`;
}
export function repairFeedback(candidate: any) {
  const issues = (candidate?.review?.issues ?? candidate?.validation?.issues ?? []).filter(isRepairableAIIssue);
  return `\n\nSUPPORTED REPAIR FEEDBACK:\n${issues.map((issue: any) => `${issue.message}${issue.suggestion ? ` — ${issue.suggestion}` : ''} (equipment: ${(issue.componentIds ?? []).join(', ')}, wire: ${issue.wireId ?? ''})`).join('\n') || 'No repairable electrical issues.'}\nUse practical estimated one-way wire lengths in feet, with routing and service slack, when lengths are not supplied. Size conductors using those values. Honor requested length changes. Preserve other existing lengths. Do not invent manufacturer ratings or current sharing to resolve unsupported checks. Preserve unaffected connections and equipment.`;
}
export function reviewFeedback(candidate: any) {
  const review = candidate?.review ?? candidate?.validation;
  return { score: review?.score ?? 0, errors: (review?.issues ?? []).filter((i: any) => i.severity === 'error').map((i: any) => i.message), warnings: (review?.issues ?? []).filter((i: any) => i.severity === 'warning').map((i: any) => i.message), wireSizingIssues: (review?.issues ?? []).filter((i: any) => i.category === 'wire-sizing').map((i: any) => i.message), suggestions: (review?.issues ?? []).map((i: any) => i.suggestion).filter(Boolean) };
}

// Repairs preserve equipment outside the explicitly affected subgraph. Existing
// manually supplied components are always fixed, even when their wiring is wrong.
export function preserveRepairEquipment(candidate: any, best: any, fixed: any[] = [], allowWireLengthChanges = false, context?: ReturnType<typeof createRequirementContext>) {
  const repairIssues = (best?.review?.issues ?? best?.validation?.issues ?? []).filter(isRepairableAIIssue);
  const affected = new Set<string>(repairIssues.flatMap((issue: any) => issue.componentIds || []));
  for (const issue of best?.requirementCheck?.issues || []) for (const id of issue.componentIds) affected.add(id);
  const preserve = new Map<string, any>();
  for (const component of best?.components || []) {
    if (!affected.has(component.id) || component.type === 'custom') preserve.set(component.id, component);
    else {
      // Repairs may change topology and placement, never the electrical duty.
      const proposed = candidate.components?.find((c: any) => c.id === component.id);
      if (proposed) {
        proposed.type = component.type; proposed.name = component.name;
        const properties = { ...proposed.properties };
        // Generated protection ratings can be repaired. Requested/fixed hardware
        // is restored below; load duty may increase but must never be lowered.
        if (!['fuse','dc-breaker','ac-breaker','switch'].includes(component.type)) {
          for (const field of ['watts','power','powerRating','amps','peakAmps','peakWatts','capacity','dcInputAmps','dcInputWatts']) {
            const previous = component.properties?.[field];
            if (typeof previous === 'number' && !(Number(properties[field]) >= previous)) properties[field] = previous;
          }
          for (const field of ['voltage','inputVoltage','outputVoltage','acVoltage']) if (component.properties?.[field] !== undefined) properties[field] = component.properties[field];
        }
        // A generated value that violates an explicit model contract is not a
        // requested rating. Permit only the exact requested correction; fixed
        // canvas hardware is still restored unconditionally below.
        for (const requirement of best?.requirements?.equipment ?? []) {
          if (requirement.type !== component.type || (requirement.name && !component.name.toLowerCase().includes(requirement.name.toLowerCase()))) continue;
          if (!best?.requirementCheck?.issues?.some((i:any) => i.ruleId === requirement.id && i.componentIds.includes(component.id))) continue;
          for (const [field, expected] of Object.entries(requirement.exactProperties ?? {})) {
            if (Number(component.properties?.[field]) !== expected && Number(proposed.properties?.[field]) === expected) properties[field] = expected;
          }
        }
        // A new kit's single generated battery can also have inherited the
        // old default voltage. Accept a proposed correction to the kit domain,
        // preserving stored energy rather than an Ah value at the wrong voltage.
        const targetVoltage = best?.requirements?.dcVoltage;
        const originalIds = new Set((context?.inputSnapshot.existingDesign?.components ?? []).map((c:any)=>c.id));
        const explicitBatteryVoltage = String(context?.inputSnapshot.prompt ?? '').match(/\b(12|24|48)\s*v\s+(?:\w+\s+){0,2}batter/i)?.[1];
        if (context && component.type === 'battery' && !originalIds.has(component.id) &&
            (best.components ?? []).filter((c:any)=>c.type==='battery').length === 1 &&
            requestedInverterRatings(context.inputSnapshot.prompt).some(r=>r.voltage===targetVoltage) &&
            (!explicitBatteryVoltage || Number(explicitBatteryVoltage)===targetVoltage) &&
            best.requirementCheck?.issues?.some((i:any)=>i.ruleId==='requirement.bank-voltage' && i.componentIds.includes(component.id)) &&
            Number(proposed.properties?.voltage)===targetVoltage) {
          const oldVoltage = Number(component.properties?.voltage), oldCapacity = Number(component.properties?.capacity);
          const minimumCapacity = Math.max(0, ...(best.requirements?.aggregates ?? []).filter((r:any)=>r.type==='battery' && r.property==='capacity').map((r:any)=>r.minimum));
          if (oldVoltage > 0 && targetVoltage > 0 && oldVoltage !== targetVoltage &&
              (!(oldCapacity > 0) || Number(proposed.properties?.capacity) * targetVoltage >= oldCapacity * oldVoltage) &&
              (!minimumCapacity || Number(proposed.properties?.capacity) >= minimumCapacity)) {
            properties.voltage = targetVoltage;
            if (oldCapacity > 0 && Number(proposed.properties?.capacity) * targetVoltage >= oldCapacity * oldVoltage) properties.capacity = proposed.properties.capacity;
          }
        }
        proposed.properties = properties;
      }
      else preserve.set(component.id, component);
    }
  }
  for (const component of fixed) preserve.set(component.id, component);
  candidate.components = (candidate.components || []).map((component: any) => preserve.get(component.id) || component);
  const present = new Set(candidate.components.map((component: any) => component.id));
  for (const component of Array.from(preserve.values())) if (!present.has(component.id)) candidate.components.push(component);
  const affectedWires = new Set<string>(repairIssues.flatMap((issue: any) => [issue.wireId, ...(issue.wireIds || [])].filter(Boolean)));
  const connectionKey = (wire: any) => [ `${wire.fromComponentId}:${wire.fromTerminal}`, `${wire.toComponentId}:${wire.toTerminal}` ].sort().join('|');
  const stableWires = new Map<string, any[]>();
  for (const wire of best?.wires || []) {
    if ((best?.components || []).some((c: any) => c.type === 'custom' && [wire.fromComponentId, wire.toComponentId].includes(c.id)) || (!affectedWires.has(wire.id) && !affected.has(wire.fromComponentId) && !affected.has(wire.toComponentId))) {
      const key = connectionKey(wire); stableWires.set(key, [...(stableWires.get(key) ?? []), wire]);
    }
  }
  candidate.wires = (candidate.wires || []).map((wire: any) => {
    const original = stableWires.get(connectionKey(wire))?.shift();
    if (!original) return wire;
    if (allowWireLengthChanges && Number(wire.length) > 0 && Number(wire.length) !== Number(original.length)) return { ...original, length: wire.length, gauge: wire.gauge ?? original.gauge, lengthEstimated: true };
    return original;
  });
  // A new DC edge between the same parts can replace a cable landing on a
  // different bus port. Restore unrelated omissions and deliberate parallel
  // runs, but not the obsolete edge beside that replacement. AC/data/custom
  // terminals can represent independent circuits and are not interchangeable.
  const pairKey = (wire:any) => JSON.stringify([[wire.fromComponentId,wire.toComponentId].sort(),wire.polarity]);
  const originalEdges = new Set((best?.wires ?? []).map(connectionKey));
  const customIds = new Set((best?.components ?? []).filter((c:any)=>c.type==='custom').map((c:any)=>c.id));
  const replaceableDC = (wire:any) => ['positive','negative'].includes(wire.polarity) &&
    !customIds.has(wire.fromComponentId) && !customIds.has(wire.toComponentId) &&
    !/data|ve[-.]|hdmi|usb|tank|signal|return/i.test(`${wire.fromTerminal} ${wire.toTerminal}`);
  const replacedPairs = new Set(candidate.wires.filter((wire:any)=>replaceableDC(wire) && !originalEdges.has(connectionKey(wire))).map(pairKey));
  for (const remaining of Array.from(stableWires.values())) candidate.wires.push(...remaining.filter(wire=>!replaceableDC(wire) || !replacedPairs.has(pairKey(wire))));
  if (!fixed.length && best?.components?.length) resolveCandidateCollisions(candidate, new Set(preserve.keys()));
}
// nginx closes proxied requests at 300s and non-streaming AI Wire sends no
// bytes until it finishes, so the whole run must end comfortably before that.
export const AI_RUN_TIMEOUT_MS = 280_000;

export function createAIRunBudget(res: Response, requestedIterations: unknown, timeoutMs = AI_RUN_TIMEOUT_MS) {
  const controller = new AbortController();
  const abort = (cause: string) => controller.abort(Object.assign(new Error(cause === 'run-deadline' ? 'AI reached the time limit (about 4.5 minutes). Review the best draft or try a smaller request.' : 'AI request disconnected or cancelled.'), { name: 'AbortError', abortCause: cause, status: cause === 'run-deadline' ? 504 : undefined }));
  const timer = setTimeout(() => abort('run-deadline'), timeoutMs);
  timer.unref?.();
  const cleanup = () => { clearTimeout(timer); res.off('close', close); res.off('finish', cleanup); };
  const close = () => { if (!res.writableEnded) abort('client-disconnected'); cleanup(); };
  res.once('close', close);
  res.once('finish', cleanup);
  const requested = Number(requestedIterations);
  const maxIterations = Number.isFinite(requested) ? Math.min(6, Math.max(1, Math.floor(requested))) : 6;
  return { signal: controller.signal, deadline: Date.now() + timeoutMs, maxIterations, abortCause: () => controller.signal.reason?.abortCause, exhausted: () => controller.signal.aborted };
}

export function candidateSucceeded(candidate: any, abortCause?: string): boolean {
  return !abortCause && candidate?.runStatus?.outcome === 'checked-draft';
}

export function preserveInitialCustomEquipment(candidate: any, context: ReturnType<typeof createRequirementContext>) {
  candidate.components=(candidate.components || []).map((c:any)=>({...c}));
  const existing = context.inputSnapshot.existingDesign;
  const prompt = String(context.inputSnapshot.prompt);
  const placementRequested = /\b(?:move|rotate|mirror|layout|arrange|align|tidy|position|space|reorganize)\b/i.test(prompt);
  const originalIds = new Set<string>((existing?.components || []).map((c:any)=>c.id));
  if (!context.requirements.fixedEquipment?.length && !placementRequested) {
    const originals=new Map<string,any>((existing?.components || []).map((c:any)=>[c.id,c]));
    for (const c of candidate.components || []) {
      const original=originals.get(c.id);
      if (original) { c.x=original.x;c.y=original.y; }
    }
  }

  // A rating change to one Orion must not delete a different installed unit.
  const chargerEdit = prompt.match(/\b(?:change|upgrade|replace)\s+(?:the\s+)?orion\s+(\d+)\s*(?:amps?|a)\b[^.;\n]*?\bto\s+(\d+)\s*(?:amps?|a)\b/i);
  const restoredIds = new Set<string>();
  if (chargerEdit) {
    const editedIds = new Set((existing?.components ?? []).filter((c:any)=>c.type==='orion-dc-dc' && Number(c.properties?.amps)===Number(chargerEdit[1])).map((c:any)=>c.id));
    const branchIds = new Set((existing?.wires ?? []).flatMap((wire:any)=>editedIds.has(wire.fromComponentId)?[wire.toComponentId]:editedIds.has(wire.toComponentId)?[wire.fromComponentId]:[]));
    const removals = Array.from(prompt.matchAll(/\b(?:remove|delete|disconnect|replace)\s+([^.;\n]*?)(?=\b(?:remove|delete|disconnect|replace|keep|preserve|add|install|connect|wire|change|upgrade)\b|[.;\n]|$)/gi)).filter(match=>
      !/\b(?:do not|don't|never)\s*$/i.test(prompt.slice(0,match.index))
    ).flatMap(match=>match[1].toLowerCase().split(/\b(?:with|but|then|do not|don't|never)\b/)[0].split(/,|\band\b/).map(target=>target.trim()).filter(Boolean));
    const removedIds = new Set<string>();
    for (const target of removals) {
      const names = (c:any) => [c.id,c.name].filter(Boolean).some(name=>
        ` ${target} `.includes(` ${String(name).toLowerCase()} `));
      const orion = /\borions?\b|\b(?:other|second|duplicate)\s+charger\b/.test(target);
      const rating = orion ? target.match(/\b(\d+)\s*(?:amps?|a)\b/) : undefined;
      const matches = (existing?.components ?? []).filter((c:any)=>!editedIds.has(c.id) &&
        (orion ? c.type==='orion-dc-dc' && (!rating || Number(c.properties?.amps)===Number(rating[1]))
          : names(c) || target.includes(c.type.replaceAll('-', ' '))));
      const named = matches.filter(names);
      // A generic singular reference is ambiguous when several units match.
      const selected = named.length===1 ? named : matches.length===1 || /^all\b/.test(target) ? matches : [];
      for (const c of selected) removedIds.add(c.id);
    }
    for (const original of existing?.components ?? []) {
      if (editedIds.has(original.id) || branchIds.has(original.id) || removedIds.has(original.id)) continue;
      if (!candidate.components.some((c:any) => c.id === original.id)) {
        candidate.components.push(structuredClone(original));
        restoredIds.add(original.id);
      }
    }
  }
  const removalClauses = Array.from(prompt.toLowerCase().matchAll(/\b(?:remove|delete|replace)\s+([^.;\n]+)/g)).map(match => match[1].replace(/^(?:the|all|this)\s+/, ''));
  const custom = (existing?.components ?? []).filter((c: any) => c.type === 'custom' && !removalClauses.some(clause => clause.startsWith(String(c.name).toLowerCase()) || /^custom(?: components?)?\b/.test(clause)));
  for (const original of custom) {
    const index = (candidate.components ?? []).findIndex((c: any) => c.id === original.id);
    if (index < 0) candidate.components.push(original);
    else {
      const proposed = candidate.components[index];
      candidate.components[index] = { ...original, properties: { ...original.properties } };
      for (const key of ['x', 'y']) {
        if (proposed[key] !== undefined) candidate.components[index][key] = proposed[key];
      }
      for (const key of ['rotation', 'mirrorX', 'mirrorY']) {
        if (proposed.properties?.[key] !== undefined) candidate.components[index].properties[key] = proposed.properties[key];
      }
    }
  }
  const present = new Set((candidate.components ?? []).map((c: any) => c.id));
  const customIds = new Set([...custom.map((c: any) => c.id), ...Array.from(restoredIds)]);
  candidate.wires ??= [];
  const endpointKey = (wire: any) => [`${wire.fromComponentId}:${wire.fromTerminal}`,`${wire.toComponentId}:${wire.toTerminal}`].sort().join('|');
  // Only new proposed connections indicate rewiring. Restoring one omitted
  // branch must not suppress another branch sharing the same terminal.
  const existingEdges = new Set((existing?.wires ?? []).map(endpointKey));
  const sharedHubs = new Set((candidate.components ?? []).filter((component: any) => /^(?:battery$|busbar-|lynx-(?:distributor|power-in|class-t-power-in)$)/.test(component.type)).map((component: any) => component.id));
  const replacementEdges = candidate.wires.filter((wire: any) => !existingEdges.has(endpointKey(wire)));
  const requestedDisconnect = /\b(?:remove|delete|disconnect)\b[^.;\n]*\b(?:wire|wires|connection|connections)\b|\bdisconnect\b/i.test(prompt);
  for (const original of existing?.wires ?? []) {
    if (requestedDisconnect) continue;
    if (!customIds.has(original.fromComponentId) && !customIds.has(original.toComponentId)) continue;
    if (!present.has(original.fromComponentId) || !present.has(original.toComponentId)) continue;
    const terminalRewired = replacementEdges.some((wire: any) => [
      [original.fromComponentId, original.fromTerminal], [original.toComponentId, original.toTerminal],
    ].some(([id, terminal]) => (customIds.has(id) || !sharedHubs.has(id)) &&
      ((wire.fromComponentId === id && wire.fromTerminal === terminal) || (wire.toComponentId === id && wire.toTerminal === terminal))));
    if (!terminalRewired && !candidate.wires.some((wire: any) => endpointKey(wire) === endpointKey(original))) candidate.wires.push(original);
  }
  if (!context.requirements.fixedEquipment?.length) resolveCandidateCollisions(candidate, originalIds, placementRequested ? originalIds : new Set());
}

/** Resolve layout only after restoration; never mutate shared best/input objects. */
function resolveCandidateCollisions(candidate:any, preservedIds=new Set<string>(), requestedPositions=new Set<string>()) {
  candidate.components=(candidate.components || []).map((c:any)=>({...c}));
  const placed:any[]=[];
  const ordered=[...candidate.components].sort((a:any,b:any)=>Number(a.type!=='custom')-Number(b.type!=='custom') || Number(!preservedIds.has(a.id))-Number(!preservedIds.has(b.id)));
  for (const c of ordered) {
    const size=getComponentDimensions(c.type,c.properties);
    const overlaps=(p:any,gap=0)=>{const d=getComponentDimensions(p.type,p.properties);return c.x<p.x+d.width+gap && c.x+size.width+gap>p.x && c.y<p.y+d.height+gap && c.y+size.height+gap>p.y;};
    if (!requestedPositions.has(c.id) && (!preservedIds.has(c.id) || placed.some(p=>overlaps(p)))) {
      c.x=Math.max(60,c.x||60);c.y=Math.max(60,c.y||60);
      for (let attempt=0;attempt<=placed.length;attempt++) {
        const collisions=placed.filter(p=>overlaps(p,30));
        if (!collisions.length) break;
        c.y=Math.ceil(Math.max(...collisions.map(p=>p.y+getComponentDimensions(p.type,p.properties).height+60))/20)*20;
      }
    }
    placed.push(c);
  }
}
