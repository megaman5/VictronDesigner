import { DEVICE_DEFINITIONS } from './device-definitions';
import { findBatteryBanks } from './battery-bank';
import type { SchematicComponent, Wire } from './schema';
import type { ValidationIssue } from '../server/design-validator';

/** Trace positive DC nets through passive hardware. Converter input and output
 * stay separate even when both happen to use the same nominal voltage. */
export function dcVoltageIssues(components: SchematicComponent[], wires: Wire[]): ValidationIssue[] {
  const parent = new Map<string, string>();
  const find = (key: string): string => {
    if (!parent.has(key)) parent.set(key, key);
    const root = parent.get(key)!;
    if (root !== key) parent.set(key, find(root));
    return parent.get(key)!;
  };
  const join = (a: string, b: string) => parent.set(find(a), find(b));
  const key = (id: string, terminal: string) => `${id}:${terminal}`;
  const terms = (c: SchematicComponent): string[] => c.type === 'busbar-positive' ? ['main','pos-1','pos-2','pos-3','pos-4','pos-5','pos-6'] : c.type === 'custom' ? (Array.isArray(c.properties?.terminals) ? c.properties.terminals.filter((t: any) => t.type === 'positive').map((t: any) => t.id) : ['positive','in-positive','out-positive']) : DEVICE_DEFINITIONS[c.type === 'quattro' ? 'multiplus' : c.type]?.terminals.filter(t => t.type === 'positive').map(t => t.id) ?? [];
  const passive = new Set(['busbar-positive', 'dc-panel', 'fuse', 'dc-breaker', 'switch', 'lynx-class-t-power-in', 'lynx-power-in', 'lynx-distributor', 'lynx-shunt', 'lynx-smart-bms', 'battery-protect']);
  for (const c of components) {
    const terminals = terms(c);
    if (passive.has(c.type) || ['cyrix-ct', 'argofet'].includes(c.type)) for (const t of terminals.slice(1)) join(key(c.id, terminals[0]), key(c.id, t));
  }
  const byId = new Map(components.map(c => [c.id, c]));
  for (const w of wires) {
    const a = byId.get(w.fromComponentId), b = byId.get(w.toComponentId);
    if (!a || !b || !w.fromTerminal || !w.toTerminal || !terms(a).includes(w.fromTerminal) || !terms(b).includes(w.toTerminal)) continue;
    join(key(a.id, w.fromTerminal), key(b.id, w.toTerminal));
  }
  const declarations: { net: string; voltage: number; id: string }[] = [];
  const declare = (id: string, terminal: string, voltage: unknown) => {
    if (Number(voltage) > 0) declarations.push({ net: find(key(id, terminal)), voltage: Number(voltage), id });
  };
  const banks = findBatteryBanks(components, wires);
  for (const bank of banks) {
    const output = bank.batteryIds.find(id => !wires.some(w => (w.fromComponentId === id && w.fromTerminal === 'positive' && bank.batteryIds.includes(w.toComponentId) && w.toTerminal === 'negative') || (w.toComponentId === id && w.toTerminal === 'positive' && bank.batteryIds.includes(w.fromComponentId) && w.fromTerminal === 'negative')));
    if (output) declare(output, 'positive', bank.bankVoltage);
  }
  for (const c of components) {
    const p = c.properties ?? {};
    if (c.type === 'battery' || passive.has(c.type) || ['cerbo', 'smartshunt', 'bmv', 'battery-balancer', 'mppt'].includes(c.type)) continue;
    if (c.type === 'orion-dc-dc') {
      const m = String(p.model ?? c.name).match(/\b(12|24|48)\s*V?\s*\/\s*(12|24|48)(?!\d)/i);
      declare(c.id, 'input-positive', p.inputVoltage ?? m?.[1]);
      declare(c.id, 'output-positive', p.outputVoltage ?? m?.[2]);
    } else if (c.type === 'custom') {
      // Multivoltage custom hardware must be checked against its supported set,
      // rather than treating the editor's display voltage as a fixed rating.
      continue;
    } else for (const t of terms(c)) declare(c.id, t, p.voltage);
  }
  const issues: ValidationIssue[] = [];
  for (const net of Array.from(new Set(declarations.map(d => d.net)))) {
    const values = declarations.filter(d => d.net === net);
    if (new Set(values.map(d => d.voltage)).size < 2) continue;
    issues.push({ severity: 'error', category: 'electrical', message: `DC voltage mismatch on a connected circuit: ${values.map(d => `${byId.get(d.id)?.name ?? d.id} ${d.voltage}V`).join(', ')}.`, componentIds: Array.from(new Set(values.map(d => d.id))), suggestion: 'Keep the declared equipment ratings. Separate voltage domains with the correct DC-DC converter; check its input and output terminals.' });
  }
  for (const w of wires) {
    const a = byId.get(w.fromComponentId), b = byId.get(w.toComponentId);
    if (a?.type !== 'custom' || b?.type !== 'custom' || w.polarity !== 'positive' || !terms(a).includes(w.fromTerminal ?? '') || !terms(b).includes(w.toTerminal ?? '')) continue;
    const av = a.properties?.supportedVoltages, bv = b.properties?.supportedVoltages;
    if (Array.isArray(av) && av.length && Array.isArray(bv) && bv.length && !av.some(v => bv.includes(v))) issues.push({severity:'error', category:'electrical', wireId:w.id, componentIds:[a.id,b.id],message:'Voltage mismatch: connected custom components have no supported DC voltage in common.'});
  }
  // Auto-ranging and custom components are consumers of the local net voltage.
  for (const c of components) {
    const pv = Number(c.properties?.maxPVVoltage) || Number(String(c.properties?.model ?? c.name).match(/\b(75|100|150|250|450)\s*[|/]/)?.[1]);
    const supported = c.type === 'custom' ? c.properties?.supportedVoltages : c.type === 'mppt' && pv ? (pv >= 150 ? [12, 24, 48] : [12, 24]) : undefined;
    if (!Array.isArray(supported) || !supported.length) continue;
    for (const t of terms(c)) {
      const values = declarations.filter(d => d.net === find(key(c.id, t)));
      if (values.some(d => !supported.includes(d.voltage))) issues.push({ severity: 'error', category: 'electrical', componentIds: [c.id], message: `DC voltage mismatch: ${c.name} supports ${supported.join('/')}V, incompatible with its connected circuit.`, suggestion: 'Use compatible equipment or a converter; do not relabel the circuit voltage.' });
    }
  }
  return issues;
}
