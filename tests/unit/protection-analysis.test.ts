import { describe, expect, it } from 'vitest';
import { analyzeElectricalDesign } from '../../shared/electrical-analysis';
import { buildDesignReview } from '../../shared/design-review';
import { largestProtectingRating, lynxSlotRating } from '../../shared/protection-analysis';
import { validateDesign } from '../../server/design-validator';
import { generateShoppingList } from '../../server/export-utils';

const c = (id: string, type: string, properties: any = {}, name = id) => ({ id, type, name, x: 0, y: 0, properties });
const w = (id: string, a: string, at: string, b: string, bt: string, gauge = '4 AWG', length = 3) => ({ id, fromComponentId: a, fromTerminal: at, toComponentId: b, toTerminal: bt, polarity: 'positive', gauge, length });
const review = (components: any[], wires: any[]) => buildDesignReview({ components, wires, systemVoltage: 12 }, { valid: true, score: 100, issues: [] });
const rule = (r: ReturnType<typeof review>, id: string) => r.issues.filter(i => i.ruleId === id);
const battery = () => c('b', 'battery', { voltage: 12, capacity: 200 });

describe('charger cables are protected from the battery', () => {
  const branch = (mainFuse: number, gauge: string, chargerFuse?: number) => {
    const components = [battery(), c('main', 'fuse', { fuseRating: mainFuse }), c('bus', 'busbar-positive'), c('m', 'mppt', { maxCurrent: 30 }), ...(chargerFuse ? [c('cf', 'fuse', { fuseRating: chargerFuse })] : [])];
    const wires = [w('1', 'b', 'positive', 'main', 'in', '4/0 AWG'), w('2', 'main', 'out', 'bus', 'pos-1', '4/0 AWG'),
      ...(chargerFuse ? [w('3', 'bus', 'pos-2', 'cf', 'in', gauge), w('4', 'cf', 'out', 'm', 'batt-positive', gauge)] : [w('4', 'm', 'batt-positive', 'bus', 'pos-2', gauge)])];
    return rule(review(components, wires), 'protection.charger-branch');
  };
  it('reports a main fuse too big for the charger cable, with the size to add', () => {
    const [issue] = branch(400, '8 AWG');
    expect(issue).toMatchObject({ severity: 'error', wireId: '4' });
    expect(issue.message).toContain('400A'); expect(issue.suggestion).toContain('40A');
  });
  it('accepts a fuse that fits the cable, wherever it sits on the path', () => {
    expect(branch(400, '8 AWG', 40)).toEqual([]);
    expect(branch(80, '8 AWG')).toEqual([]);
  });
  it('says to change the fuse when the charger already has its own, too big', () => {
    expect(branch(400, '8 AWG', 200)[0].suggestion).toMatch(/^Change cf to a 40A/);
  });
  it('checks every battery, not just the first fused one', () => {
    const components = [battery(), c('b2', 'battery', { voltage: 12 }), c('f', 'fuse', { fuseRating: 60 }), c('bus', 'busbar-positive'), c('m', 'mppt', { maxCurrent: 30 })];
    const wires = [w('1', 'b', 'positive', 'f', 'in'), w('2', 'f', 'out', 'bus', 'pos-1'), w('3', 'm', 'batt-positive', 'bus', 'pos-2', '8 AWG')];
    expect(rule(review(components, wires), 'protection.charger-branch')).toEqual([]);
    expect(rule(review(components, [...wires, w('4', 'b2', 'positive', 'bus', 'pos-3')]), 'protection.charger-branch')).toHaveLength(1);
  });
  it('does not count a fuse when the battery cable shares the charger\'s side of it', () => {
    const components = [battery(), c('f', 'fuse', { fuseRating: 40 }), c('m', 'mppt', { maxCurrent: 30 })];
    expect(rule(review(components, [w('1', 'm', 'batt-positive', 'f', 'out', '8 AWG'), w('2', 'b', 'positive', 'f', 'out')]), 'protection.charger-branch')).toHaveLength(1);
  });
  it('reports a battery on the same Lynx slot stud, which the slot fuse does not separate', () => {
    const components = [battery(), c('l', 'lynx-distributor', { fuseRating: 80 }), c('m', 'mppt', { maxCurrent: 30 })];
    const charger = w('1', 'm', 'batt-positive', 'l', 'fuse-1', '8 AWG');
    const issues = (slot: string) => rule(review(components, [charger, w('2', 'b', 'positive', 'l', slot, '4/0 AWG')]), 'protection.charger-branch');
    expect(issues('fuse-1')).toHaveLength(1);
    expect(issues('fuse-2')).toEqual([]);
    expect(issues('main-positive')).toEqual([]);
  });
  it('does not crash on a charger cable to a part that no longer exists', () => {
    expect(() => review([battery(), c('m', 'mppt', { maxCurrent: 30 })], [w('1', 'm', 'batt-positive', 'gone', 'pos-1', '8 AWG')])).not.toThrow();
  });
  it('allows the next standard size up to 150% of the cable rating', () => {
    expect(largestProtectingRating(120)).toBe(125);
    expect(largestProtectingRating(25, [40, 60])).toBe(25);
  });
});

describe('Lynx fuse slots', () => {
  const lynx = (properties: any, gauge: string, name?: string) => {
    const components = [battery(), c('l', 'lynx-distributor', properties, name), c('m', 'mppt', { maxCurrent: 30 }), c('n', 'busbar-negative')];
    const wires = [w('b', 'b', 'positive', 'l', 'main-positive', '4/0 AWG'), w('m+', 'm', 'batt-positive', 'l', 'fuse-2', gauge), w('m-', 'm', 'batt-negative', 'n', 'neg-1', gauge), w('b-', 'b', 'negative', 'n', 'neg-2', '4/0 AWG')];
    return { components, wires, issues: rule(review(components, wires), 'protection.lynx-slot') };
  };
  it('passes a fuse that fits its circuit and cable', () => expect(lynx({ fuseRating: 60 }, '8 AWG').issues).toEqual([]));
  it('works out the right fuse when one shared rating does not suit the slot', () => {
    const { components, wires, issues } = lynx({ fuseRating: 125 }, '8 AWG');
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({ severity: 'warning', suggestion: 'Fit a 40A MEGA fuse in F2 (it carries 30.0A).' });
    const list = generateShoppingList({ components, wires, systemVoltage: 12 } as any);
    expect(list.find(i => i.item === 'MEGA fuse')?.description).toContain('F2: 40A');
  });
  it('treats a wrong rating given for that slot as an error', () => {
    expect(lynx({ fuseRatings: { 'fuse-2': 125 } }, '8 AWG').issues[0].severity).toBe('error');
    expect(lynx({ fuseRating: 60, fuseRatings: { 'fuse-2': 40 } }, '8 AWG').issues).toEqual([]);
  });
  it('rejects a cable thinner than the smallest MEGA fuse can protect', () => {
    expect(lynx({ fuseRating: 125 }, '16 AWG').issues[0]).toMatchObject({ severity: 'error', message: expect.stringContaining('smallest MEGA fuse is 40A') });
  });
  it('reads slot ratings from the name', () => {
    expect(lynxSlotRating(c('l', 'lynx-distributor', { fuseRating: 200 }, 'Lynx (F1: 60A, F4: 200A)'), 'fuse-1')).toEqual({ amps: 60, perSlot: true });
    expect(lynxSlotRating(c('l', 'lynx-distributor', { fuseRating: 350 }, '1000A Lynx Distributor (350A/80A/80A/80A MEGA)'), 'fuse-3')).toEqual({ amps: 80, perSlot: true });
    expect(lynxSlotRating(c('l', 'lynx-distributor', { fuseRating: 125 }, 'Lynx Distributor 1000A'), 'fuse-1')).toEqual({ amps: 125, perSlot: false });
  });
});

describe('parts that used to need a manual check', () => {
  const custom = (properties: any) => c('x', 'custom', { terminals: [{ id: 't1', type: 'positive' }, { id: 't2', type: 'negative' }], ...properties });
  const circuit = (part: any) => {
    const components = [battery(), c('bmv', 'bmv'), part];
    return analyzeElectricalDesign({ components, wires: [w('p', 'b', 'positive', 'x', 't1'), w('n', 'b', 'negative', 'x', 't2')], systemVoltage: 12 });
  };
  it('a battery monitor draws nothing worth sizing', () => expect(circuit(custom({ watts: 600 })).components.bmv).toMatchObject({ status: 'known', currentA: 0 }));
  it('sizes a custom part from its declared watts', () => expect(circuit(custom({ watts: 600 })).wires.p).toMatchObject({ status: 'known', currentA: 50, scenario: 'governing' }));
  it('asks for the one missing number when a custom part has none', () => {
    const r = circuit(custom({}));
    expect(r.wires.p.status).toBe('unknown'); expect(r.wires.p.reason).toBe('Set the watts or amps for "x" in Properties so its cables can be sized.');
  });
  it('calculates a bolted Lynx link and checks the module rating', () => {
    const components = [battery(), c('bms', 'lynx-smart-bms', { amps: 500 }), c('l', 'lynx-distributor', { fuseRating: 400 }), c('load', 'dc-load', { amps: 600 }), c('n', 'busbar-negative')];
    const wires = [w('b', 'b', 'positive', 'bms', 'batt-positive'), w('link', 'bms', 'system-positive', 'l', 'main-positive'), w('p', 'l', 'fuse-1', 'load', 'positive'), w('ln', 'load', 'negative', 'n', 'neg-1'), w('bn', 'b', 'negative', 'n', 'neg-2')];
    const r = review(components, wires);
    expect(r.analysis.wires.link).toMatchObject({ status: 'known', currentA: 600, issues: [] }); expect(r.analysis.wires.link.calculation).toBeUndefined();
    expect(rule(r, 'analysis.equipment-rating')[0].message).toContain('above its 500A rating');
  });
  it('bounds an inverter-fed charger by volts x amps, and catches volts typed as amps', () => {
    const run = (acInputAmps: number) => analyzeElectricalDesign({ systemVoltage: 12, components: [battery(), c('inv', 'inverter', { powerRating: 1200 }), c('ch', 'blue-smart-charger', { amps: 15, voltage: 12, acVoltage: '230', acInputAmps })],
      wires: [w('p', 'b', 'positive', 'inv', 'dc-positive'), w('n', 'b', 'negative', 'inv', 'dc-negative'), w('h', 'inv', 'ac-out-hot', 'ch', 'ac-in-hot'), w('nn', 'inv', 'ac-out-neutral', 'ch', 'ac-in-neutral')] });
    expect(run(2).components.inv.status).toBe('known');
    expect(run(220).components.inv.reason).toContain('far more power');
  });
});

it('accepts AC loads run from shore power without an inverter', () => {
  const load = c('load', 'ac-load', { watts: 600, acVoltage: 120 });
  const missing = (components: any[]) => validateDesign(components, [], 12).issues.some(i => /no inverter found/.test(i.message));
  expect(missing([load])).toBe(true);
  expect(missing([load, c('shore', 'shore-power', { voltage: 120, maxAmps: 30 })])).toBe(false);
});
