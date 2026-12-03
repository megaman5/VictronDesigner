import type { SchematicComponent } from './schema';

/** Only the module busbar ends bolt together; fused/load ports still use cables. */
export function isLynxBusbarLink(wire: {fromComponentId:string;toComponentId:string;fromTerminal?:string;toTerminal?:string}, components: Pick<SchematicComponent,'id'|'type'>[]): boolean {
  const types=new Set(['lynx-distributor','lynx-class-t-power-in','lynx-power-in','lynx-shunt','lynx-smart-bms']);
  const a=components.find(c=>c.id===wire.fromComponentId),b=components.find(c=>c.id===wire.toComponentId);
  if (!a || !b || a.id===b.id || !types.has(a.type) || !types.has(b.type)) return false;
  const end=(t?:string)=>t?.match(/^(?:main|bus-out|batt|system)-(positive|negative)$/)?.[1];
  return !!end(wire.fromTerminal) && end(wire.fromTerminal)===end(wire.toTerminal);
}

export function isLynxFusedPort(type: string, terminal?: string): boolean {
  return (type==='lynx-class-t-power-in' ? /^fuse-[12]$/ : /^fuse-[1-4]$/).test(terminal || '');
}
