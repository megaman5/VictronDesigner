import { z } from 'zod';
import { findBatteryBanks } from './battery-bank';
import type { SchematicComponent, Wire } from './schema';

const origin = z.enum(['explicit', 'assumption']).default('explicit');
const notes = z.array(z.string()).default([]).transform(values => values.map(value => value.trim()).filter(Boolean));
export const designRequirementsSchema = z.object({
  version: z.literal(1).default(1),
  equipment: z.array(z.object({
    id: z.string(), type: z.string(), name: z.string().optional(),
    quantity: z.number().int().min(1).max(1000).default(1), origin,
    minimumProperties: z.record(z.number().nonnegative()).default({}),
    exactProperties: z.record(z.number().nonnegative()).optional(),
  })).default([]),
  connections: z.array(z.object({
    id: z.string(), fromComponentId: z.string(), toComponentId: z.string(),
    polarity: z.string().optional(), origin,
    fromTerminal: z.string().optional(), toTerminal: z.string().optional(),
    gauge: z.string().optional(),
    minimumWires: z.number().int().min(1).max(20).optional(),
  })).default([]),
  aggregates: z.array(z.object({ id: z.string(), type: z.enum(['battery', 'solar-panel']), property: z.enum(['capacity', 'watts']), minimum: z.number().positive() })).optional(),
  paths: z.array(z.object({ id: z.string(), fromComponentId: z.string(), toComponentId: z.string(), polarity: z.string(), viaComponentIds: z.array(z.string()).default([]) })).optional(),
  fixedEquipment: z.array(z.object({ id: z.string(), type: z.string(), properties: z.record(z.unknown()).optional() })).optional(),
  interfaces: z.array(z.object({id:z.string(), fromType:z.string(), fromTerminal:z.string(), toType:z.string(), toTerminal:z.string()})).optional(),
  manualChecks: notes.optional(),
  dcVoltage: z.number().positive(),
  mode: z.enum(['electrical', 'layout']).optional(),
  wireUnits: z.enum(['awg', 'metric']).optional(),
  constraints: notes,
  preferences: notes,
  assumptions: notes,
});
export type DesignRequirements = z.infer<typeof designRequirementsSchema>;
export interface RequirementIssue { ruleId: string; severity: 'error' | 'warning'; category: 'requirements'; message: string; componentIds: string[]; }
export interface RequirementCheck { complete: boolean; status: 'complete' | 'incomplete' | 'needs-review'; checkedCount: number; issues: RequirementIssue[]; uncheckedConstraints?: string[]; scope?: string; }

// Deliberately conservative: richer/custom requests can supply reviewed structured
// requirements. The original prompt stays as context for AI iteration.
const equipmentPatterns: [string, string][] = [
  ['battery', 'batter(?:y|ies)(?: bank)?'], ['solar-panel', 'solar panels?'],
  ['mppt', '(?:mppt(?: controller)?|solar controller)s?'], ['smartshunt', 'smartshunts?'],
  ['multiplus', 'multiplus(?:-ii)?'], ['inverter', 'inverters?'],
  ['cerbo', 'cerbo(?: gx)?'], ['gx-touch', 'gx touch(?: 50| 70)?'], ['tank-sender', '(?:tank|fuel|water) (?:senders?|sensors?)'], ['dc-panel', 'dc (?:distribution )?panels?'],
  ['ac-panel', 'ac (?:(?:distribution )?panels?|load (?:box(?:es)?|cent(?:er|re)s?))'], ['dc-load', 'dc loads?'], ['ac-load', 'ac loads?'],
];
function excludedEquipmentAt(prompt: string, index: number) {
  const clause = prompt.slice(0, index).split(/[.;\n]/).at(-1) || '';
  return /(?:no|without|exclude|not)\b[^.;\n]*$/i.test(clause) && !/\b(?:but|include|with)\b/i.test(clause.split(/(?:no|without|exclude|not)\b/i).at(-1) || '');
}

function replacedEquipmentAt(prompt: string, index: number) {
  // A model on the source side of "replace X with Y" is context, not requested hardware.
  const clause = prompt.slice(0, index).split(/[.;\n]/).at(-1) || '';
  return /\b(?:replace|swap|change|upgrade\s+from|instead of|remove|old|existing|current)\b(?:(?!\b(?:with|to|by|add|install|use)\b)[^.;\n])*$/i.test(clause);
}

/** Only explicit inverter model ratings; PV limits and charger ratios are not a main DC voltage. */
export function requestedInverterRatings(prompt: string) {
  return Array.from(prompt.matchAll(/\b(multiplus(?:-ii)?|quattro|phoenix(?:[- ]inverter)?)\s+(12|24|48)\s*v?\s*\/\s*(\d{3,5})\s*(?:va\b|\/)/gi))
    .filter(match => !excludedEquipmentAt(prompt, match.index!) && !replacedEquipmentAt(prompt, match.index!))
    .map(match => ({ index: match.index!, type: /^multiplus/i.test(match[1]) ? 'multiplus' : /^quattro/i.test(match[1]) ? 'quattro' : 'phoenix-inverter', voltage: Number(match[2]), powerRating: Number(match[3]) }));
}

export function extractDesignRequirements(prompt: string, dcVoltage: number): DesignRequirements {
  const originalPrompt = prompt;
  // Dotted/parenthesized list markers are explicit. Bare markers need a
  // consecutive list, otherwise a real quantity such as "2 batteries" wins.
  const rows = Array.from(prompt.matchAll(/^[ \t]*(\d+)([.)])?[ \t]+(?=\S)/gm));
  const bareList = rows.length >= 3 && rows.every((row, index) => Number(row[1]) === index + 1) &&
    !rows.some(row => /^(?:batteries(?: bank)?|solar panels|mppts|mppt controllers|solar controllers|smartshunts|inverters|(?:tank|fuel|water) (?:senders|sensors)|(?:ac|dc) (?:distribution )?panels|(?:ac|dc) loads)\b/i.test(prompt.slice(row.index! + row[0].length)));
  prompt = prompt.replace(/^[ \t]*(\d+)([.)])?[ \t]+(?=\S)/gm, (marker, _number, punctuation) => punctuation || bareList ? '' : marker);
  const equipment: DesignRequirements['equipment'] = [];
  const excludedAt = (index: number) => excludedEquipmentAt(prompt, index);
  const inverterRatings = requestedInverterRatings(prompt);
  for (const [type, pattern] of equipmentPatterns) {
    const regex = new RegExp(`\\b(?:(\\d+)\\s+)?(${pattern})\\b`, 'gi');
    for (const match of Array.from(prompt.matchAll(regex))) {
      if (excludedAt(match.index!) || (['multiplus','inverter'].includes(type) && replacedEquipmentAt(prompt, match.index!))) continue;
      // A load center/box is distribution hardware, not an appliance demand.
      if (type === 'ac-load' && /^\s+(?:box(?:es)?|cent(?:er|re)s?)\b/i.test(prompt.slice(match.index! + match[0].length))) continue;
      // A mounting accessory is not a second powered display.
      if (type === 'gx-touch' && /^(?:\s+(?:50|70))?\s+(?:wall\s+)?mount(?:ing)?\b/i.test(prompt.slice(match.index! + match[0].length))) continue;
      // A model suffix such as 100/50 MPPT or 2012 inverter is not a quantity.
      if (match[1] && (Number(match[1]) > 1000 || /[\d/|.-]$/.test(prompt.slice(0, match.index!)))) { match[1] = ''; }
      equipment.push({ id: `equipment-${equipment.length + 1}`, type, quantity: Math.max(1, Math.min(Number(match[1] || 1), 1000)), origin: 'explicit', minimumProperties: {} });
    }
  }
  // These devices have no verified electrical model. Require separate custom
  // hardware instead of accepting a passing reference in another part's label.
  for (const [name, pattern] of [['isolation transformer', /\b(?:(\d+)\s+)?isolation transformers?\b/gi], ['RCBO', /\b(?:(\d+)\s+)?rcbos?\b/gi]] as const) {
    for (const match of Array.from(prompt.matchAll(pattern))) {
      if (excludedAt(match.index!) || replacedEquipmentAt(prompt, match.index!)) continue;
      equipment.push({id:`manual-equipment-${equipment.length+1}`,type:'custom',name,quantity:Math.max(1,Math.min(Number(match[1] || 1),1000)),origin:'explicit',minimumProperties:{}});
    }
  }
  for (const match of Array.from(prompt.matchAll(/\b(\d+(?:\.\d+)?)\s*(kw|w|amps?|a)\s+(?:dc\s+)?(thruster|windlass|winch|pump|fridge|dc load)\b/gi))) {
    if (excludedAt(match.index!)) continue;
    const property = /a/i.test(match[2]) ? 'amps' : 'watts';
    equipment.push({id:`load-duty-${equipment.length+1}`,type:'dc-load',name:match[3],quantity:1,origin:'explicit',minimumProperties:{[property]:Number(match[1])*(match[2].toLowerCase()==='kw'?1000:1)}});
  }
  for (const rating of inverterRatings) {
    // Attach the model contract to its matching mention, without creating a second inverter.
    const requirement = equipment.find(e => e.type === rating.type && !e.exactProperties);
    if (requirement) requirement.exactProperties = { voltage: rating.voltage, powerRating: rating.powerRating };
    else equipment.push({ id: `inverter-model-${equipment.length + 1}`, type: rating.type, quantity: 1, origin: 'explicit', minimumProperties: {}, exactProperties: { voltage: rating.voltage, powerRating: rating.powerRating } });
  }
  const aggregates: NonNullable<DesignRequirements['aggregates']> = [];
  const capacity = prompt.match(/\b(\d+(?:\.\d+)?)\s*ah\s+(?:\w+\s+){0,2}batter/i);
  if (capacity && !excludedAt(capacity.index!)) aggregates.push({ id: 'aggregate.battery-capacity', type: 'battery', property: 'capacity', minimum: Number(capacity[1]) });
  const solar = prompt.match(/\b(\d+(?:\.\d+)?)\s*(kw|w)\s+(?:solar|pv)\b/i);
  if (solar && !excludedAt(solar.index!)) aggregates.push({ id: 'aggregate.solar-power', type: 'solar-panel', property: 'watts', minimum: Number(solar[1]) * (solar[2].toLowerCase() === 'kw' ? 1000 : 1) });
  // Branded arrays are often described as "24 each ... 580W panels".
  // Their schematic can use grouped array components, so verify total power.
  const countedSolar = prompt.match(/\b(\d+)\s+(?:each\s+(?:(?!\b\d+\s|\b(?:batter(?:y|ies)|and|with|mppts?|controllers?|inverters?)\b)[^.;\n]){0,80}?|(?=\d+(?:\.\d+)?\s*w))\b(\d+(?:\.\d+)?)\s*w\s+(?:solar\s+)?panels?\b/i);
  if (countedSolar && !excludedAt(countedSolar.index!)) aggregates.push({id:'aggregate.counted-solar-power',type:'solar-panel',property:'watts',minimum:Number(countedSolar[1])*Number(countedSolar[2])});
  const multipliedSolar = prompt.match(/\b(\d+)\s*[x×]\s*(\d+(?:\.\d+)?)\s*w\s+(?:(?:monocrystalline|polycrystalline)\s+)?(?:solar\s+)?(?:pv\s+)?(?:panels?|modules?)\b/i);
  if (multipliedSolar && !excludedAt(multipliedSolar.index!)) aggregates.push({id:'aggregate.multiplied-solar-power',type:'solar-panel',property:'watts',minimum:Number(multipliedSolar[1])*Number(multipliedSolar[2])});
  const interfaces: NonNullable<DesignRequirements['interfaces']> = [];
  if (/\b(?:cerbo|gx)\b/i.test(prompt) && /monitor|ve[ .-]?(?:bus|direct)/i.test(prompt)) {
    if (equipment.some(e => ['inverter','multiplus'].includes(e.type))) interfaces.push({id:'interface.inverter-monitoring',fromType:'inverter',fromTerminal:'ve-bus',toType:'cerbo',toTerminal:'ve-bus'});
    if (equipment.some(e => e.type === 'smartshunt')) interfaces.push({id:'interface.shunt-monitoring',fromType:'smartshunt',fromTerminal:'data',toType:'cerbo',toTerminal:'ve-direct'});
    if (equipment.some(e => e.type === 'mppt')) interfaces.push({id:'interface.solar-monitoring',fromType:'mppt',fromTerminal:'ve-direct',toType:'cerbo',toTerminal:'ve-direct'});
  }
  const manualChecks = /remote (?:on.?off|switch|control)|mounting|approved|certified/i.test(prompt) ? ['Remote control, mounting and approval claims require manufacturer-specific manual review; labels alone do not verify them.'] : [];
  if (equipment.some(e => e.type === 'custom' && e.name === 'isolation transformer')) manualChecks.push('Isolation transformer winding isolation, shore/boat earthing and neutral bonding require manufacturer-specific manual review; these calculations are not supported.');
  if (equipment.some(e => e.type === 'custom' && e.name === 'RCBO')) manualChecks.push('RCBO residual-current operation, pole switching and protective coordination require manufacturer-specific manual review; a breaker label does not verify these functions.');
  return { version: 1, interfaces, manualChecks, mode: /\b(?:layout[ -]only|(?:no|without|exclude) (?:all |any )?wir(?:es|ing)\b(?!\s+changes?))\b/i.test(prompt) ? 'layout' : 'electrical', wireUnits: /\bmetric\b|mm[²2]/i.test(prompt) ? 'metric' : undefined, equipment, connections: [], aggregates, dcVoltage: requestedDCVoltage(prompt) ?? dcVoltage, constraints: originalPrompt.trim() ? [originalPrompt.trim()] : [], preferences: [], assumptions: [] };
}

// Only an explicit system/bank voltage changes the project. Converter ratios and
// auxiliary load voltages do not define the main DC domain.
export function requestedDCVoltage(prompt: string): number | undefined {
  // Prefer explicitly named main/house system voltage over any battery mention.
  const explicit = prompt.match(/\b(12|24|48)\s*v(?:olt)?s?\s*(?:dc\s*)?(?:main\s+|house\s+)?system\b|\b(?:system|house bank|main bank)\s*(?:voltage)?\s*(?:to|of|is|=|:|at)?\s*(12|24|48)\s*v\b/i);
  if (explicit) return Number(explicit[1] || explicit[2]);
  for (const match of Array.from(prompt.matchAll(/\b(12|24|48)\s*v(?:olt)?s?\s*(?:dc\s*)?(?:\w+\s+){0,2}(?:house|batter(?:y|ies)|bank)\b/gi))) {
    const suffix = prompt.slice(match.index! + match[0].length);
    if (/start(?:er|ing)|aux(?:iliary)?|charger/i.test(match[0]) || /^\s+chargers?\b/i.test(suffix)) continue;
    return Number(match[1]);
  }
  const voltages = new Set(requestedInverterRatings(prompt).map(r => r.voltage));
  return voltages.size === 1 ? Array.from(voltages)[0] : undefined;
}

function typeMatches(actual: string, required: string) {
  return actual === required || (required === 'inverter' && ['multiplus', 'quattro', 'phoenix-inverter'].includes(actual));
}
export function isManualEquipmentRequirement(requirement: {type:string; name?:string}) {
  return requirement.type === 'custom' && ['isolation transformer','rcbo'].includes(requirement.name?.toLowerCase() ?? '');
}
export function checkDesignRequirements(requirements: DesignRequirements, components: SchematicComponent[], wires: Wire[], systemVoltage: number): RequirementCheck {
  const issues: RequirementIssue[] = [];
  const add = (id: string, message: string, componentIds: string[] = []) => issues.push({ ruleId: id, severity: 'error', category: 'requirements', message, componentIds });
  if (components.some(c => c.type === 'battery') && !findBatteryBanks(components, wires).some(bank => bank.bankVoltage === requirements.dcVoltage)) add('requirement.bank-voltage', `No battery bank matches the requested ${requirements.dcVoltage}V DC domain. Preserve the requested voltage; do not relabel supplied batteries. Correct generated properties only when they contradict the requested model.`, components.filter(c => c.type === 'battery').map(c => c.id));
  if (requirements.dcVoltage !== systemVoltage) add('requirement.dc-voltage', `Requested ${requirements.dcVoltage}V DC; design uses ${systemVoltage}V DC.`);
  const assignedManualHardware = new Map<string,string>();
  for (const requirement of requirements.equipment) {
    const manualHardware=isManualEquipmentRequirement(requirement);
    const named = components.filter(component => typeMatches(component.type, requirement.type) && (!requirement.name || component.name.toLowerCase().includes(requirement.name.toLowerCase())));
    const matches = named.filter(component => (!manualHardware || !assignedManualHardware.has(component.id) || assignedManualHardware.get(component.id) === requirement.name?.toLowerCase()) && Object.entries(requirement.exactProperties ?? {}).every(([key, value]) => Number(component.properties?.[key]) === value) && Object.entries(requirement.minimumProperties).every(([key, value]) => {
      const p = component.properties ?? {}, voltage = Number(p.voltage ?? systemVoltage);
      const watts = Math.max(Number(p.watts ?? p.power ?? 0), Number(p.amps ?? 0) * voltage);
      const actual = key === 'amps' ? (voltage > 0 ? watts / voltage : 0) : key === 'watts' ? watts : Number(p[key]);
      return actual >= value;
    }));
    if (manualHardware) {
      // Prefer a directly named device over a reference in another device's
      // label. Each physical component can fulfill only one hardware role.
      matches.sort((a,b)=>a.name.toLowerCase().indexOf(requirement.name!.toLowerCase())-b.name.toLowerCase().indexOf(requirement.name!.toLowerCase()));
      for (const component of matches.slice(0,requirement.quantity)) assignedManualHardware.set(component.id,requirement.name!.toLowerCase());
    }
    if (matches.length < requirement.quantity) add(requirement.id, `Requires ${requirement.quantity} ${requirement.name || requirement.type}; found ${matches.length} meeting the requested specifications${requirement.exactProperties ? ` (${Object.entries(requirement.exactProperties).map(([key,value])=>`${key}=${value}`).join(', ')}; powerRating is VA, not watts)` : ''}.`, named.map(component => component.id));
  }
  for (const requirement of requirements.connections) {
    const matches = wires.filter(wire => (!requirement.polarity || wire.polarity === requirement.polarity) && (!requirement.gauge || wire.gauge?.replace(/\s*AWG$/i, '').trim() === requirement.gauge.replace(/\s*AWG$/i, '').trim()) &&
      ((wire.fromComponentId === requirement.fromComponentId && wire.toComponentId === requirement.toComponentId && (!requirement.fromTerminal || wire.fromTerminal === requirement.fromTerminal) && (!requirement.toTerminal || wire.toTerminal === requirement.toTerminal)) ||
       (wire.toComponentId === requirement.fromComponentId && wire.fromComponentId === requirement.toComponentId && (!requirement.fromTerminal || wire.toTerminal === requirement.fromTerminal) && (!requirement.toTerminal || wire.fromTerminal === requirement.toTerminal))));
    if (new Set(matches.map(wire => wire.id)).size < (requirement.minimumWires ?? 1)) {
      add(requirement.id, `Missing required ${requirement.polarity || ''} connection ${requirement.fromComponentId} to ${requirement.toComponentId}.`, [requirement.fromComponentId, requirement.toComponentId]);
    }
  }
  for (const requirement of requirements.interfaces ?? []) {
    const connected = wires.some(w => {
      const from = components.find(c => c.id === w.fromComponentId), to = components.find(c => c.id === w.toComponentId);
      return from && to && ((typeMatches(from.type,requirement.fromType) && typeMatches(to.type,requirement.toType) && w.fromTerminal === requirement.fromTerminal && w.toTerminal === requirement.toTerminal) || (typeMatches(to.type,requirement.fromType) && typeMatches(from.type,requirement.toType) && w.toTerminal === requirement.fromTerminal && w.fromTerminal === requirement.toTerminal));
    });
    if (!connected) add(requirement.id, `Missing requested data connection: ${requirement.fromType} ${requirement.fromTerminal} to ${requirement.toType} ${requirement.toTerminal}.`);
  }
  for (const aggregate of requirements.aggregates ?? []) {
    const matches = components.filter(c => c.type === aggregate.type);
    const values = matches.map(c => Number(c.properties?.[aggregate.property]));
    const banks = aggregate.type === 'battery' ? findBatteryBanks(components, wires).filter(bank => bank.bankVoltage === systemVoltage) : [];
    const total = aggregate.type === 'battery' ? banks.reduce((sum, bank) => sum + bank.capacityAh, 0) : values.reduce((sum, value) => sum + (Number.isFinite(value) && value >= 0 ? value : 0), 0);
    if ((aggregate.type !== 'battery' && values.some(v => !Number.isFinite(v) || v < 0)) || total < aggregate.minimum) add(aggregate.id, `Requires at least ${aggregate.minimum} ${aggregate.property === 'capacity' ? 'Ah at system voltage' : 'W'} of ${aggregate.type}; declared total is ${total}.`, matches.map(c => c.id));
  }
  for (const fixed of requirements.fixedEquipment ?? []) {
    const actual = components.find(c => c.id === fixed.id);
    if (!actual || actual.type !== fixed.type || Object.entries(fixed.properties ?? {}).some(([key, value]) => JSON.stringify(actual.properties?.[key]) !== JSON.stringify(value))) add(`fixed.${fixed.id}`, `Preserve fixed equipment ${fixed.id} and its declared properties.`, [fixed.id]);
  }
  for (const path of requirements.paths ?? []) {
    const chain = [path.fromComponentId, ...path.viaComponentIds, path.toComponentId];
    const connected = new Set(chain).size === chain.length && chain.every(id => components.some(c => c.id === id)) && chain.slice(1).every((to, index) => wires.some(wire => wire.polarity === path.polarity && ((wire.fromComponentId === chain[index] && wire.toComponentId === to) || (wire.toComponentId === chain[index] && wire.fromComponentId === to))));
    if (!connected) add(path.id, `Missing required ${path.polarity} path from ${path.fromComponentId} to ${path.toComponentId} through every declared intermediate component in order.`, chain);
  }
  const constraints = requirements.constraints.map(value => value.trim()).filter(Boolean);
  const manual = requirements.manualChecks ?? [];
  const complete = issues.length === 0 && manual.length === 0;
  return { complete, status: issues.length ? 'incomplete' : manual.length ? 'needs-review' : 'complete', checkedCount: requirements.equipment.length + requirements.connections.length + (requirements.aggregates?.length ?? 0) + (requirements.paths?.length ?? 0) + (requirements.fixedEquipment?.length ?? 0) + 1, scope: 'Declared equipment, specifications, capacities, connections, paths, and DC voltage. Original prose and installation approval require manual review.', uncheckedConstraints: [...constraints, ...manual], issues };
}
