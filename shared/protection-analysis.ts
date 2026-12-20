import type { ValidationIssue } from './schema';
import { FUSE_TYPES } from './protection-devices';
import { isLynxBusbarLink, isLynxFusedPort } from './lynx-connections';
import { formatWireGauge, getWireAmpacity } from './wire-calculator';
import { conductsDC, terminalDomain, type AnalysisComponent, type AnalysisOptions, type AnalysisResult, type AnalysisWire } from './electrical-analysis';

type ProtectionIssue = ValidationIssue & { ruleId: string };
type Input = { components: AnalysisComponent[]; wires: AnalysisWire[] };

const LYNX_CLASS_T_RATINGS = [225, 250, 300, 350, 400];
/** Sizes sold across fuses and breakers, for "the next standard size up". */
const STANDARD_RATINGS = Array.from(new Set(Object.values(FUSE_TYPES).flatMap(f => f.ratings))).sort((a, b) => a - b);

/**
 * Largest fuse or breaker that protects a cable of this ampacity. ABYC E-11
 * allows the next standard size above the ampacity, up to 150% of it.
 */
export function largestProtectingRating(ampacityA: number, ratings: number[] = STANDARD_RATINGS): number {
  const next = ratings.find(r => r >= ampacityA);
  return next !== undefined && next <= ampacityA * 1.5 ? next : ampacityA;
}

/** Fuse ratings for a Lynx module's slots: set per slot, else read from its name, else the one shared rating. */
export function lynxSlotRating(c: AnalysisComponent, slot: string): { amps?: number; perSlot: boolean } {
  const own = Number(c.properties?.fuseRatings?.[slot]);
  if (own > 0) return { amps: own, perSlot: true };
  const index = Number(slot.replace('fuse-', ''));
  const name = String(c.name ?? '');
  // "Lynx Distributor (F1: 60A, F2: 60A, F4: 200A)"
  const labelled = Array.from(name.matchAll(/\bF([1-4])\s*[:=]\s*(\d+)\s*A\b/gi)).find(m => Number(m[1]) === index);
  if (labelled) return { amps: Number(labelled[2]), perSlot: true };
  // "1000A Lynx Distributor (350A/80A/80A/80A MEGA)"
  const list = name.match(/\d+\s*A(?:\s*\/\s*\d+\s*A)+/i)?.[0].split('/').map(v => parseInt(v, 10));
  if (list?.[index - 1]) return { amps: list[index - 1], perSlot: true };
  const shared = Number(c.properties?.fuseRating);
  return { amps: shared > 0 ? shared : undefined, perSlot: false };
}

const ampacityOf = (w: AnalysisWire, o: AnalysisOptions): number | undefined =>
  (w.gauge && getWireAmpacity(w.gauge, o.insulationType, o.temperatureC, o.bundlingFactor)) || undefined;

export interface LynxSlotPlan {
  component: AnalysisComponent; slot: string; family: 'Class-T' | 'MEGA';
  /** Declared rating, and whether it was given for this exact slot. */
  rating?: number; perSlot: boolean;
  /** Rating that carries the circuit and protects the cable, if one is made. */
  pick?: number; currentA?: number; limitA?: number; smallestA: number; largestA: number; cableText?: string; wireId?: string; problem?: string;
}

/** Every used Lynx fuse slot: does the fuse carry its circuit, and protect its cable? */
export function lynxSlotPlans(input: Input, analysis: AnalysisResult, options: AnalysisOptions = {}): LynxSlotPlan[] {
  return input.components.filter(c => ['lynx-distributor', 'lynx-class-t-power-in'].includes(c.type)).flatMap(c => {
    const classT = c.type === 'lynx-class-t-power-in', ratings = classT ? LYNX_CLASS_T_RATINGS : FUSE_TYPES.mega.ratings;
    const slots = new Map<string, AnalysisWire[]>();
    for (const w of input.wires) for (const [id, terminal] of [[w.fromComponentId, w.fromTerminal], [w.toComponentId, w.toTerminal]]) {
      if (id === c.id && isLynxFusedPort(c.type, terminal)) slots.set(terminal!, [...(slots.get(terminal!) ?? []), w]);
    }
    return Array.from(slots).sort(([a], [b]) => a.localeCompare(b)).map(([slot, wires]): LynxSlotPlan => {
      const { amps: rating, perSlot } = lynxSlotRating(c, slot);
      // Matching cables to the same part share the current; otherwise the fuse must protect the thinnest one alone.
      const groups = new Map<string, { ampacity: number; wires: AnalysisWire[] }>();
      for (const w of wires) {
        const key = `${w.fromComponentId === c.id ? w.toComponentId : w.fromComponentId}|${w.gauge}`, group = groups.get(key) ?? { ampacity: 0, wires: [] };
        group.ampacity += ampacityOf(w, options) ?? NaN; group.wires.push(w); groups.set(key, group);
      }
      const all = Array.from(groups.values());
      // A missing gauge is reported on the wire itself.
      const cable = all.every(g => g.ampacity > 0) ? all.reduce((a, b) => b.ampacity < a.ampacity ? b : a) : undefined;
      const limit = cable && largestProtectingRating(cable.ampacity, ratings);
      const currents = wires.map(w => analysis.wires[w.id]).map(v => v?.status === 'known' ? v.currentA! : NaN);
      const total = currents.reduce((s, a) => s + a, 0), current = Number.isFinite(total) ? total : undefined;
      const fits = (r: number) => (limit === undefined || r <= limit) && (current === undefined || r >= current);
      const cableText = cable && `${cable.wires.length > 1 ? `${cable.wires.length}x ` : ''}${formatWireGauge(cable.wires[0].gauge)} cable is good for ${Math.round(cable.ampacity)}A`;
      return {
        component: c, slot, family: classT ? 'Class-T' : 'MEGA', rating, perSlot, currentA: current, limitA: limit, smallestA: ratings[0], largestA: ratings[ratings.length - 1], cableText, wireId: cable?.wires[0].id,
        // 25% headroom when a size allows it, else any size that fits.
        pick: ratings.find(r => fits(r) && r >= (current ?? 0) * 1.25) ?? ratings.find(fits),
        problem: !rating ? undefined
          : limit !== undefined && rating > limit ? `a ${rating}A fuse is too big to protect its cable: the ${cableText}`
          : current !== undefined && rating < current ? `a ${rating}A fuse is too small for the ${current.toFixed(1)}A it carries`
          : classT && !ratings.includes(rating) ? `${rating}A is not a Class-T size this module takes (${ratings.join(', ')}A)` : undefined,
      };
    });
  });
}

function lynxSlotIssues(plans: LynxSlotPlan[]): ProtectionIssue[] {
  const issues: ProtectionIssue[] = [], unrated = new Map<AnalysisComponent, { family: string; advice: string[] }>();
  for (const plan of plans) {
    const { component: c, family, rating, pick, currentA } = plan, label = c.name || c.id, name = plan.slot.replace('fuse-', 'F');
    const at = { componentIds: [c.id], ...(plan.wireId ? { wireId: plan.wireId } : {}) };
    const advice = pick === undefined ? (currentA ?? 0) > plan.largestA ? `No ${family} fuse this module takes is big enough. Split this circuit across more slots, or fuse it separately with a larger fuse.` : `Use a thicker cable on ${name}.` : `Fit a ${pick}A ${family} fuse in ${name}${currentA === undefined ? '' : ` (it carries ${currentA.toFixed(1)}A)`}.`;
    if (!rating) {
      const entry = unrated.get(c) ?? { family, advice: [] };
      entry.advice.push(advice); unrated.set(c, entry);
    } else if (pick === undefined && plan.limitA !== undefined && plan.limitA < plan.smallestA) issues.push({ ruleId: 'protection.lynx-slot', severity: 'error', category: 'wire-sizing', ...at,
      message: `${label} slot ${name}: the smallest ${family} fuse is ${plan.smallestA}A, but the ${plan.cableText}.`, suggestion: `Use a thicker cable on ${name}, or feed this circuit from a small fuse block instead.` });
    // One shared number cannot describe four different circuits, so when a right
    // size exists a mismatch is advice on which fuse to buy. A rating given for
    // this exact slot, or a circuit no fuse fits, is a mistake in the design.
    else if (plan.problem) issues.push({ ruleId: 'protection.lynx-slot', severity: plan.perSlot || pick === undefined ? 'error' : 'warning', category: 'wire-sizing', ...at, message: `${label} slot ${name}: ${plan.problem}.`, suggestion: advice });
  }
  for (const [c, { family, advice }] of Array.from(unrated)) issues.push({ ruleId: 'analysis.equipment-rating', severity: 'error', category: 'unresolved', componentIds: [c.id],
    message: `Set the installed ${family} fuse rating for ${c.name || c.id}. Fuse holders alone do not provide protection.`, suggestion: advice.join(' ') });
  return issues;
}

/**
 * A charger limits its own output, but the battery at the other end does not: a
 * short in the charger's cable is fed by the battery. Walk from the charger's
 * cable to every battery; a fuse or breaker small enough for the cable must be
 * in the way on each path.
 */
function chargerBranchIssues(input: Input, options: AnalysisOptions): ProtectionIssue[] {
  const byId = new Map(input.components.map(c => [c.id, c])), issues: ProtectionIssue[] = [];
  const edges = new Map<string, Array<{ wire: AnalysisWire; here?: string; there: string; thereTerminal?: string }>>();
  for (const w of input.wires) {
    const a = byId.get(w.fromComponentId), b = byId.get(w.toComponentId);
    if (!a || !b || terminalDomain(a, w.fromTerminal) !== 'positive' || terminalDomain(b, w.toTerminal) !== 'positive') continue;
    edges.set(a.id, [...(edges.get(a.id) ?? []), { wire: w, here: w.fromTerminal, there: b.id, thereTerminal: w.toTerminal }]);
    edges.set(b.id, [...(edges.get(b.id) ?? []), { wire: w, here: w.toTerminal, there: a.id, thereTerminal: w.fromTerminal }]);
  }
  /** Rating of the fuse or breaker met when entering a part at `inT` and leaving at `outT`. */
  const protection = (c: AnalysisComponent, inT?: string, outT?: string): number | undefined => {
    if (inT === outT) return undefined; // two cables on one stud: nothing between them
    if (c.type === 'fuse') return Number(c.properties?.fuseRating ?? c.properties?.amps) || undefined;
    if (c.type === 'dc-breaker') return Number(c.properties?.amps ?? c.properties?.rating) || undefined;
    if (c.type === 'lynx-shunt') return /^batt/.test(inT ?? '') !== /^batt/.test(outT ?? '') ? Number(c.properties?.fuseRating) || undefined : undefined;
    const slots = [inT, outT].filter(t => isLynxFusedPort(c.type, t) && ['lynx-distributor', 'lynx-class-t-power-in'].includes(c.type)).map(t => lynxSlotRating(c, t!).amps ?? NaN);
    const rated = slots.filter(r => r > 0);
    return rated.length ? Math.min(...rated) : undefined;
  };
  for (const wire of input.wires) {
    const ends = [[wire.fromComponentId, wire.fromTerminal, wire.toComponentId, wire.toTerminal], [wire.toComponentId, wire.toTerminal, wire.fromComponentId, wire.fromTerminal]] as const;
    const end = ends.find(([id, terminal]) => {
      const type = byId.get(id)?.type;
      return (type === 'mppt' && terminal === 'batt-positive') || (type === 'orion-dc-dc' && terminal === 'output-positive') || (type === 'blue-smart-charger' && terminal === 'dc-positive');
    });
    const ampacity = ampacityOf(wire, options);
    const far = end && byId.get(end[2]);
    // A missing gauge, or a wire to a part that is gone, is reported on the wire.
    if (!end || !far || !ampacity) continue;
    // A Lynx slot fuse is checked with its slot, but protects nothing from a battery on the same stud.
    const onLynxSlot = far.type.startsWith('lynx-') && isLynxFusedPort(far.type, end[3]);
    const limit = largestProtectingRating(ampacity);
    const seen = new Set<string>();
    let unprotected = false, smallest = Infinity;
    // smallestHere: best (lowest) fuse met so far on this path; only paths still unprotected are followed.
    const queue: Array<{ id: string; terminal?: string; smallestHere: number }> = [{ id: end[2], terminal: end[3], smallestHere: Infinity }];
    for (let i = 0; i < queue.length; i++) {
      const { id, terminal, smallestHere } = queue[i], c = byId.get(id);
      const key = `${id}|${terminal}`;
      if (!c || seen.has(key)) continue;
      seen.add(key);
      if (c.type === 'battery') { unprotected = true; smallest = Math.min(smallest, smallestHere); continue; }
      if (!conductsDC(c) && c.type !== 'cyrix-ct') continue;
      for (const edge of edges.get(id) ?? []) {
        if (edge.wire.id === wire.id || (onLynxSlot && i === 0 && edge.here !== end[3])) continue;
        const rating = protection(c, terminal, edge.here);
        if (rating !== undefined && rating <= limit) continue;
        queue.push({ id: edge.there, terminal: edge.thereTerminal, smallestHere: Math.min(smallestHere, rating ?? Infinity) });
      }
    }
    if (!unprotected) continue;
    const charger = byId.get(end[0])!, name = charger.name || charger.id;
    const output = Number(charger.type === 'mppt' ? charger.properties?.maxCurrent ?? charger.properties?.amps : charger.properties?.amps ?? charger.properties?.maxCurrent);
    const size = output > 0 ? STANDARD_RATINGS.find(r => r >= output * 1.25 && r <= limit) ?? STANDARD_RATINGS.find(r => r >= output && r <= limit) : undefined;
    const add = `${size ? `${size}A fuse or breaker` : `fuse or breaker of at most ${limit}A`}`;
    // The far end is already a fuse feeding only this cable: it just needs the right size.
    const ownFuse = ['fuse', 'dc-breaker'].includes(far.type) && (edges.get(far.id) ?? []).filter(e => e.here === end[3]).length === 1;
    issues.push({
      ruleId: 'protection.charger-branch', severity: 'error', category: 'electrical', wireId: wire.id, componentIds: [charger.id, far.id],
      message: `The ${formatWireGauge(wire.gauge)} cable from ${name} to ${far.name || far.id} is not protected from the battery: ${Number.isFinite(smallest) ? `the smallest fuse between them is ${smallest}A, and` : 'there is no fuse or breaker between them, and'} the cable is good for ${Math.round(ampacity)}A.`,
      suggestion: ownFuse ? `Change ${far.name || far.id} to a ${add}.` : `Add a ${add} where this cable meets ${far.name || far.id}.`,
    });
  }
  return issues;
}

/** Bolted Lynx modules: no cable to size, but the bars have a rating. */
function lynxBusbarIssues(input: Input, analysis: AnalysisResult): ProtectionIssue[] {
  const byId = new Map(input.components.map(c => [c.id, c])), worst = new Map<string, number>();
  for (const w of input.wires) {
    const value = analysis.wires[w.id];
    if (value?.status !== 'known' || !isLynxBusbarLink(w, input.components as any[])) continue;
    for (const id of [w.fromComponentId, w.toComponentId]) worst.set(id, Math.max(worst.get(id) ?? 0, value.currentA!));
  }
  return Array.from(worst).flatMap(([id, amps]) => {
    const c = byId.get(id)!, p = c.properties ?? {};
    const rating = Number(p.maxCurrent ?? p.maxAmps ?? p.amps) || (c.type === 'lynx-smart-bms' ? 500 : 1000);
    return amps <= rating ? [] : [{ ruleId: 'analysis.equipment-rating', severity: 'error' as const, category: 'electrical' as const, componentIds: [id],
      message: `${c.name || c.id} carries ${amps.toFixed(0)}A through its bus bars, above its ${rating}A rating.` }];
  });
}

export function protectionIssues(input: Input, analysis: AnalysisResult, options: AnalysisOptions = {}): ProtectionIssue[] {
  return [...lynxSlotIssues(lynxSlotPlans(input, analysis, options)), ...chargerBranchIssues(input, options), ...lynxBusbarIssues(input, analysis)];
}
