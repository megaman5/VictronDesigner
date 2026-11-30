import { getComponentTerminals } from '../client/src/lib/terminal-config';
import { DEVICE_DEFINITIONS } from './device-definitions';
import type { SchematicComponent, Wire, ValidationIssue } from './schema';

const protocol = (terminal: string) => terminal === 'data' ? 've-direct' : terminal;
/** A data terminal is never a ground/power terminal. Tank inputs are paired,
 * while the display uses two separate cables (HDMI and USB power). */
export function dataConnectionError(a: SchematicComponent, at: string, b: SchematicComponent, bt: string): string | undefined {
  const terminals = (c: SchematicComponent) => c.type === 'custom' ? (Array.isArray(c.properties?.terminals) ? c.properties.terminals : []) : DEVICE_DEFINITIONS[c.type === 'quattro' ? 'multiplus' : c.type]?.terminals ?? getComponentTerminals(c.type, c.properties);
  const ad = terminals(a).find((t: any) => t.id === at);
  const bd = terminals(b).find((t: any) => t.id === bt);
  if (ad?.type !== 'data' && bd?.type !== 'data') return;
  if ((!ad && a.type === 'custom') || (!bd && b.type === 'custom')) return; // Unknown custom interfaces remain unresolved.
  if (ad?.type !== 'data' || bd?.type !== 'data') return 'Data/sensor terminals must not connect to power or protective ground.';
  if (a.type === 'tank-sender' || b.type === 'tank-sender') {
    const senderTerminal = a.type === 'tank-sender' ? at : bt;
    const other = a.type === 'tank-sender' ? b : a;
    const cerboTerminal = a.type === 'tank-sender' ? bt : at;
    if (other.type !== 'cerbo' || !(senderTerminal === 'signal' ? /^tank-[1-4]$/ : /^tank-return-[1-4]$/).test(cerboTerminal)) return 'Connect resistive sender signal and return to the matching Cerbo tank input pair.';
  } else if ((a.type === 'custom' && !/^(?:data|ve-direct|ve-bus|ve-can|hdmi|usb)$/.test(at)) || (b.type === 'custom' && !/^(?:data|ve-direct|ve-bus|ve-can|hdmi|usb)$/.test(bt))) {
    // A user-defined interface may be drawn, but custom behavior remains an
    // unsupported/manual check in the shared analyzer. Do not invent a protocol.
    return;
  } else if (protocol(at) !== protocol(bt)) return `Incompatible data ports: ${at} and ${bt}. Use matching interfaces.`;
}
export function dataConnectionIssues(components: SchematicComponent[], wires: Wire[]): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const byId = new Map(components.map(c => [c.id, c]));
  const tankInputs = new Map<string, { cerboId: string; input: string; senderIds: Set<string> }>();
  for (const w of wires) {
    const a = byId.get(w.fromComponentId), b = byId.get(w.toComponentId);
    if (!a || !b) continue;
    const error = dataConnectionError(a, w.fromTerminal ?? '', b, w.toTerminal ?? '');
    if (error) issues.push({ severity: 'error', category: 'terminal', wireId: w.id, componentIds: [a.id,b.id], message: error });
    const sender = a.type === 'tank-sender' ? a : b.type === 'tank-sender' ? b : undefined;
    const peer = sender === a ? b : a;
    const input = (sender === a ? w.toTerminal : w.fromTerminal)?.match(/^tank-(?:return-)?([1-4])$/)?.[1];
    if (!error && sender && peer.type === 'cerbo' && input) {
      const key = JSON.stringify([peer.id, input]);
      const occupancy = tankInputs.get(key) ?? { cerboId: peer.id, input, senderIds: new Set<string>() };
      occupancy.senderIds.add(sender.id);
      tankInputs.set(key, occupancy);
    }
  }
  for (const c of components.filter(c => ['gx-touch', 'tank-sender'].includes(c.type))) {
    const connections = wires.flatMap(w => w.fromComponentId === c.id ? [{terminal:w.fromTerminal, peer:byId.get(w.toComponentId), peerTerminal:w.toTerminal}] : w.toComponentId === c.id ? [{terminal:w.toTerminal, peer:byId.get(w.fromComponentId), peerTerminal:w.fromTerminal}] : []);
    for (const t of DEVICE_DEFINITIONS[c.type].terminals) if (!connections.some(w => w.terminal === t.id && w.peer?.type === 'cerbo' && !dataConnectionError(c, t.id, w.peer, w.peerTerminal ?? ''))) issues.push({ severity:'error',category:'terminal',componentIds:[c.id],message:`${c.name}: missing compatible ${t.label} connection to Cerbo GX.` });
    if (c.type === 'tank-sender') {
      const signal = connections.find(w => w.terminal === 'signal'), ret = connections.find(w => w.terminal === 'return');
      if (signal && ret && (signal.peer?.id !== ret.peer?.id || signal.peerTerminal?.match(/\d$/)?.[0] !== ret.peerTerminal?.match(/\d$/)?.[0])) issues.push({ severity:'error',category:'terminal',componentIds:[c.id],message:`${c.name}: signal and return must use the same Cerbo tank input pair.` });
      if (c.properties?.sensorType && c.properties.sensorType !== 'resistive') issues.push({severity:'warning',category:'unresolved',componentIds:[c.id],message:'Non-resistive tank senders require an interface such as GX Tank 140; direct Cerbo tank wiring is unsupported.'});
    }
  }
  for (const { cerboId, input, senderIds } of Array.from(tankInputs.values())) {
    if (senderIds.size > 1) issues.push({ severity: 'error', category: 'terminal', componentIds: [cerboId, ...Array.from(senderIds)], message: `Multiple tank senders share Cerbo input ${input}. Use a separate signal/return input pair for each sender.` });
  }
  return issues;
}
