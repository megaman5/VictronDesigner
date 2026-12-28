import type { SchematicComponent, Wire } from "@shared/schema";
import { getComponentTerminals, type Terminal } from "../client/src/lib/terminal-config";
import { wireGaugeAreaMm2 } from "../shared/wire-calculator";
import { analyzeElectricalDesign } from "../shared/electrical-analysis";
import { restoreWireLengths } from "./ai/wire-lengths";
import { solveDcWireCurrents } from "../client/src/lib/dc-current-solver";
import { calculateWireSize, calculateInverterDCInput, getACVoltage } from "./wire-calculator";

/**
 * Deterministic repair pass for AI-generated designs.
 *
 * The model gets two things wrong far more than anything else: it invents
 * terminal ids that do not exist on a component, and it guesses wire gauges
 * instead of sizing them. Both are things we can work out exactly, so we fix
 * them here rather than spending iterations asking the model to try again.
 */

export interface DesignRepair {
  kind: "terminal-remapped" | "wire-dropped" | "gauge-resized" | "orientation" | "property-backfilled" | "polarity-corrected";
  wireId?: string;
  detail: string;
}

export interface NormalizedDesign {
  components: SchematicComponent[];
  wires: Wire[];
  repairs: DesignRepair[];
}

const INVERTER_TYPES = new Set(["inverter", "multiplus", "phoenix-inverter", "quattro"]);

/** Terminal types that can legitimately carry a wire of the given polarity. */
function compatibleTypes(polarity: string | undefined): string[] {
  switch (polarity) {
    case "positive": return ["positive", "pv-positive"];
    case "negative": return ["negative", "pv-negative"];
    case "hot": return ["ac-in", "ac-out", "hot"];
    case "neutral": return ["neutral", "ac-in", "ac-out"];
    case "ground": return ["ground"];
    default: return [];
  }
}

/** Shared words between two terminal ids, used to pick the closest match. */
function tokenOverlap(a: string, b: string): number {
  const ta = new Set(a.split(/[-_]/));
  const tb = b.split(/[-_]/);
  return tb.filter(t => ta.has(t)).length;
}

/**
 * Components whose terminals are interchangeable slots on one electrical node.
 * Only these get the "spread across free slots" preference - on anything else
 * the terminals mean different things and shuffling them would be wrong.
 */
/**
 * Devices with a battery side and a system side that must not be swapped: all
 * current has to pass through the shunt/contactor for them to work at all.
 * Only these get side-aware terminal matching - an MPPT's "batt" vs "pv"
 * terminals are a different distinction entirely.
 */
const BATTERY_SIDE_DEVICES = new Set(["lynx-shunt", "lynx-smart-bms", "smartshunt"]);

const INTERCHANGEABLE_SLOTS = new Set([
  "busbar-positive",
  "busbar-negative",
  "lynx-class-t-power-in",
  "lynx-power-in",
  "dc-panel",
  "ac-panel",
]);

/**
 * Choose the best real terminal to stand in for one the model invented.
 *
 * Scoring, in order of weight: an exact polarity-type match; whether the other
 * end of the wire implies the battery side or the system side (a Lynx Shunt or
 * Smart BMS must not have those swapped); a free slot, but only where slots are
 * genuinely interchangeable; then the closest name.
 */
function pickReplacement(
  invalidId: string,
  polarity: string | undefined,
  terminals: Terminal[],
  usedTerminalIds: Set<string>,
  componentType: string,
  otherEndType: string | undefined
): Terminal | null {
  const allowed = compatibleTypes(polarity);
  const candidates = terminals.filter(t => allowed.includes(t.type));
  if (candidates.length === 0) return null;

  const exactPolarity = polarity === "positive" ? "positive"
    : polarity === "negative" ? "negative"
    : null;

  const slotsInterchangeable = INTERCHANGEABLE_SLOTS.has(componentType);
  const otherEndIsBattery = otherEndType === "battery";

  const sideScore = (t: Terminal) => {
    if (!BATTERY_SIDE_DEVICES.has(componentType)) return 0;
    const isBatterySide = t.id.includes("batt");
    // Wire from the bank lands on the battery side; anything else on the system side.
    return otherEndIsBattery === isBatterySide ? 50 : -50;
  };

  const score = (t: Terminal) =>
    (exactPolarity && t.type === exactPolarity ? 100 : 0) +
    sideScore(t) +
    (slotsInterchangeable && !usedTerminalIds.has(t.id) ? 25 : 0) +
    tokenOverlap(invalidId, t.id) * 5;

  return [...candidates].sort((a, b) => score(b) - score(a))[0];
}

/**
 * Repair invalid terminal references and size every wire the design can be
 * reasoned about. Returns new arrays; the inputs are not mutated.
 */
export function normalizeAIDesign(
  componentsIn: SchematicComponent[],
  wiresIn: Wire[],
  systemVoltage: number,
  lengths?: { existingWires: Wire[]; allowWireLengthChanges?: boolean; wireUnits?: "awg" | "metric" }
): NormalizedDesign {
  const components = componentsIn.map(c => ({ ...c }));
  const repairs: DesignRepair[] = [];

  // --- 0. Orientation sanity ---------------------------------------------
  // The model can now orient components, and a bad value here would skew the
  // whole layout: terminal positions come from the rotation, so "rotation: 45"
  // would put terminals somewhere the router cannot reach. Snap to the nearest
  // quarter turn and drop anything that is not a real value.
  for (const c of components) {
    const raw = c.properties?.rotation;
    if (raw === undefined || raw === null) continue;

    const n = Number(raw);
    if (!Number.isFinite(n)) {
      c.properties = { ...c.properties, rotation: 0 };
      repairs.push({
        kind: "orientation",
        detail: `${c.name || c.id}: dropped non-numeric rotation "${raw}"`,
      });
      continue;
    }

    const normalized = ((Math.round(n / 90) * 90) % 360 + 360) % 360;
    if (normalized !== n) {
      c.properties = { ...c.properties, rotation: normalized };
      repairs.push({
        kind: "orientation",
        detail: `${c.name || c.id}: rotation ${n} snapped to ${normalized}`,
      });
    }
  }

  // --- 0b. MPPT PV voltage backfill --------------------------------------
  // The PV-overvoltage check silently skips any MPPT with no maxPVVoltage
  // set - not a warning, just a safety check that never runs. The prompt
  // asks for "model": "100|20" (rated PV voltage | max charge current), so
  // when maxPVVoltage is missing it is mechanically derivable from the model
  // string already required for other reasons, rather than a second field
  // asked of the model that could drift out of sync with the first.
  for (const c of components) {
    if (c.type !== "mppt") continue;
    if (Number(c.properties?.maxPVVoltage) > 0) continue;

    const model = String(c.properties?.model ?? "");
    const match = model.match(/^(\d+)\s*[|/]\s*\d+$/);
    if (!match) continue;

    const derived = Number(match[1]);
    c.properties = { ...c.properties, maxPVVoltage: derived };
    repairs.push({
      kind: "property-backfilled",
      detail: `${c.name || c.id}: maxPVVoltage set to ${derived} from model "${model}"`,
    });
  }

  const byId = new Map(components.map(c => [c.id, c]));
  const terminalsFor = new Map<string, Terminal[]>();
  for (const c of components) {
    terminalsFor.set(c.id, getComponentTerminals(c.type, c.properties));
  }

  // Terminals the model used that really do exist - so replacements can
  // prefer a free slot rather than doubling up on an occupied one.
  const usedByComponent = new Map<string, Set<string>>();
  const markUsed = (compId: string, termId: string | null | undefined) => {
    if (!termId) return;
    if (!usedByComponent.has(compId)) usedByComponent.set(compId, new Set());
    usedByComponent.get(compId)!.add(termId);
  };
  for (const w of wiresIn) {
    const fromTerms = terminalsFor.get(w.fromComponentId);
    const toTerms = terminalsFor.get(w.toComponentId);
    if (fromTerms?.some(t => t.id === w.fromTerminal)) markUsed(w.fromComponentId, w.fromTerminal);
    if (toTerms?.some(t => t.id === w.toTerminal)) markUsed(w.toComponentId, w.toTerminal);
  }

  // --- 1. Terminal repair -------------------------------------------------
  const wires: Wire[] = [];
  for (const original of wiresIn) {
    const wire: Wire = { ...original };
    let drop = false;

    for (const end of ["from", "to"] as const) {
      const compId = end === "from" ? wire.fromComponentId : wire.toComponentId;
      const termId = end === "from" ? wire.fromTerminal : wire.toTerminal;
      const comp = byId.get(compId);
      const terminals = terminalsFor.get(compId);

      // Unknown component is a different problem; leave it for the validator.
      if (!comp || comp.type === "custom" || !terminals || terminals.length === 0) continue;
      if (terminals.some(t => t.id === termId)) continue;
      if (["gx-touch", "tank-sender"].includes(comp.type) || /ve-|data|remote|tank|sensor|hdmi|usb/i.test(String(termId))) continue;

      const otherEndId = end === "from" ? wire.toComponentId : wire.fromComponentId;
      const replacement = pickReplacement(
        String(termId ?? ""),
        wire.polarity as string | undefined,
        terminals,
        usedByComponent.get(compId) ?? new Set(),
        comp.type,
        byId.get(otherEndId)?.type
      );

      if (!replacement) {
        drop = true;
        repairs.push({
          kind: "wire-dropped",
          wireId: wire.id,
          detail: `No ${wire.polarity ?? "compatible"} terminal on ${comp.type} to replace "${termId}"`,
        });
        break;
      }

      if (end === "from") wire.fromTerminal = replacement.id;
      else wire.toTerminal = replacement.id;
      markUsed(compId, replacement.id);

      repairs.push({
        kind: "terminal-remapped",
        wireId: wire.id,
        detail: `${comp.type}: "${termId}" -> "${replacement.id}"`,
      });
    }

    // BatteryProtect/Cyrix GND is a DC control return, not protective earth.
    // Require a real negative terminal at both ends; leave PE mistakes visible.
    const controlGround = [
      [wire.fromComponentId, wire.fromTerminal], [wire.toComponentId, wire.toTerminal],
    ].some(([id, terminal]) => ['battery-protect', 'cyrix-ct'].includes(byId.get(id!)?.type ?? '') && terminal === 'ground');
    if (!drop && wire.polarity === 'ground' && controlGround &&
      terminalsFor.get(wire.fromComponentId)?.some(t => t.id === wire.fromTerminal && t.type === 'negative') &&
      terminalsFor.get(wire.toComponentId)?.some(t => t.id === wire.toTerminal && t.type === 'negative')) {
      wire.polarity = 'negative';
      repairs.push({ kind: 'polarity-corrected', wireId: wire.id, detail: 'DC control GND return: ground -> negative' });
    }
    if (!drop) wires.push(wire);
  }

  // --- 2. Wire sizing -----------------------------------------------------
  // Restore measured lengths after terminal matching, before conductor sizing.
  if (lengths) restoreWireLengths(wires, lengths.existingWires, lengths.allowWireLengthChanges);
  const analysis = analyzeElectricalDesign({ components, wires, systemVoltage });
  for (const wire of wires) {
    const value = analysis.wires[wire.id];
    if (value?.status !== 'known' || !value.calculation || value.calculation.status === 'error') continue;
    const current = value.sizingCurrentA ?? value.currentA!;
    const calc = value.calculation;

    // calculateWireSize already returns the gauge with an " AWG" suffix
    const recommended = stripAwg(calc.recommendedGauge);
    if (recommended && (recommended !== stripAwg(wire.gauge) || lengths?.wireUnits === "metric")) {
      const before = wire.gauge;
      const existingArea = wireGaugeAreaMm2(wire.gauge), recommendedArea = wireGaugeAreaMm2(`${recommended} AWG`);
      if (existingArea && recommendedArea && existingArea >= recommendedArea && lengths?.wireUnits !== "metric") continue;
      const metric = lengths?.wireUnits === "metric" || /mm[²2]/i.test(wire.gauge ?? "");
      const requiredArea = Math.max(existingArea ?? 0, recommendedArea ?? 0);
      const metricArea = requiredArea && [0.5, 0.75, 1, 1.5, 2.5, 4, 6, 10, 16, 25, 35, 50, 70, 95, 120, 150, 185, 240].find(area => area >= requiredArea);
      wire.gauge = metric && metricArea ? `${metricArea} mm²` : `${recommended} AWG`;
      wire.current = current;
      if (wire.gauge === before) continue;
      repairs.push({
        kind: "gauge-resized",
        wireId: wire.id,
        detail: `${before ?? "unset"} -> ${wire.gauge} for ${current.toFixed(1)}A over ${wire.length}ft`,
      });
    }
  }

  return { components, wires, repairs };
}

function stripAwg(g: string | null | undefined): string | undefined {
  return g ? g.replace(" AWG", "").trim() : undefined;
}

/** AC voltage for a wire, taken from whichever end declares one. */
function acVoltageForWire(wire: Wire, byId: Map<string, SchematicComponent>): number {
  const from = byId.get(wire.fromComponentId);
  const to = byId.get(wire.toComponentId);
  for (const c of [to, from]) {
    if (!c) continue;
    if (c.type === "ac-load" || c.properties?.acOutputVoltage !== undefined || c.properties?.acVoltage !== undefined) {
      return getACVoltage(c);
    }
  }
  return 120;
}

/**
 * Current through a wire: the DC solver where it can root the wire, otherwise
 * a direct estimate from the load or inverter on either end.
 */
function currentForWire(
  wire: Wire,
  components: SchematicComponent[],
  byId: Map<string, SchematicComponent>,
  dcCurrents: Map<string, number>,
  systemVoltage: number
): number {
  const solved = wire.id ? dcCurrents.get(wire.id) : undefined;
  if (solved && solved > 0) return solved;

  const from = byId.get(wire.fromComponentId);
  const to = byId.get(wire.toComponentId);

  for (const comp of [to, from]) {
    if (!comp) continue;

    if (comp.type === "ac-load") {
      const watts = Number(comp.properties?.watts ?? comp.properties?.power ?? 0);
      const v = getACVoltage(comp);
      if (watts > 0 && v > 0) return watts / v;
    }

    if (comp.type === "dc-load") {
      const watts = Number(comp.properties?.watts ?? comp.properties?.power ?? 0);
      const v = Number(comp.properties?.voltage ?? systemVoltage);
      if (watts > 0 && v > 0) return watts / v;
    }

    if (INVERTER_TYPES.has(comp.type) && (wire.polarity === "positive" || wire.polarity === "negative")) {
      const r = calculateInverterDCInput(comp.id, components, [], systemVoltage);
      if (r.dcInputCurrent > 0) return r.dcInputCurrent;
      const watts = Number(comp.properties?.watts ?? comp.properties?.powerRating ?? 0);
      if (watts > 0) return watts / 0.875 / systemVoltage;
    }
  }

  return 0;
}
