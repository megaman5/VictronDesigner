import { describe, it, expect } from 'vitest';
import { applyDesignEdits, editRepairRequest, isEditReply, parseRepairReply, rejectedEditsFeedback, summarizeEdits } from '../../server/ai/design-edits';

const base = () => ({
  components: [
    { id: 'bat', type: 'battery', name: 'Battery', x: 0, y: 0, properties: { voltage: 12, capacity: 200 } },
    { id: 'load', type: 'dc-load', name: 'Fridge', x: 400, y: 0, properties: { watts: 60 } },
  ],
  wires: [
    { id: 'w1', fromComponentId: 'bat', fromTerminal: 'positive', toComponentId: 'load', toTerminal: 'positive', polarity: 'positive', gauge: '10 AWG', length: 6 },
    { id: 'w2', fromComponentId: 'bat', fromTerminal: 'negative', toComponentId: 'load', toTerminal: 'negative', polarity: 'negative', gauge: '10 AWG', length: 6 },
  ],
});

describe('AI repair edits', () => {
  it('puts a fuse into an existing wire and leaves everything else exactly as it was', () => {
    const before = base();
    const { design, outcome } = applyDesignEdits(before, [
      { op: 'add_component', component: { id: 'fuse', type: 'fuse', name: '20A Fuse', x: 200, y: 0, properties: { amps: 20 } } },
      { op: 'remove_wire', id: 'w1' },
      { op: 'add_wire', wire: { fromComponentId: 'bat', fromTerminal: 'positive', toComponentId: 'fuse', toTerminal: 'in', polarity: 'positive', gauge: '10 AWG', length: 2 } },
      { op: 'add_wire', wire: { fromComponentId: 'fuse', fromTerminal: 'out', toComponentId: 'load', toTerminal: 'positive', polarity: 'positive', gauge: '10 AWG', length: 4 } },
    ]);
    expect(outcome.rejected).toEqual([]);
    expect(outcome.applied).toHaveLength(4);
    expect(design.components.map(c => c.id)).toEqual(['bat', 'load', 'fuse']);
    expect(design.wires.find(w => w.id === 'w2')).toEqual(before.wires[1]);
    expect(new Set(design.wires.map(w => w.id)).size).toBe(3);
    expect(before.components).toHaveLength(2); // the input is not changed
  });

  it('moves, updates and removes parts, taking their wires with them', () => {
    const { design } = applyDesignEdits(base(), [
      { op: 'move_component', id: 'load', x: 600, y: 200 },
      { op: 'update_component', id: 'bat', name: '300Ah Battery', properties: { capacity: 300 } },
      { op: 'update_wire', id: 'w2', gauge: '8 AWG' },
    ]);
    expect(design.components[1]).toMatchObject({ x: 600, y: 200 });
    expect(design.components[0]).toMatchObject({ name: '300Ah Battery', properties: { voltage: 12, capacity: 300 } });
    expect(design.wires[1].gauge).toBe('8 AWG');

    const removed = applyDesignEdits(base(), [{ op: 'remove_component', id: 'load' }]);
    expect(removed.design.wires).toEqual([]);
    expect(removed.outcome.applied[0]).toMatch(/2 wire/);
  });

  it('skips edits naming things that do not exist, and says which', () => {
    const { design, outcome } = applyDesignEdits(base(), [
      { op: 'remove_wire', id: 'nope' },
      { op: 'add_wire', wire: { fromComponentId: 'bat', toComponentId: 'ghost' } },
      { op: 'add_component', component: { id: 'bat', type: 'battery', x: 0, y: 0 } },
      { op: 'teleport', id: 'bat' },
      'junk',
    ]);
    expect(outcome.applied).toEqual([]);
    expect(outcome.rejected).toHaveLength(5);
    expect(design).toEqual(base());
    expect(rejectedEditsFeedback(outcome)).toMatch(/COULD NOT BE APPLIED[\s\S]*no such wire/);
    expect(summarizeEdits(outcome)).toBe('0 edits, 5 skipped');
  });

  it('tells an edit list from a start-over reply', () => {
    expect(isEditReply(parseRepairReply('```json\n{"edits":[],"description":"x"}\n```'))).toBe(true);
    const over = parseRepairReply('{"start_over":true,"reason":"wrong structure","components":[],"wires":[]}');
    expect(isEditReply(over)).toBe(false);
    expect(over.reason).toBe('wrong structure');
    expect(parseRepairReply('not json')).toBeNull();
    expect(summarizeEdits({ kind: 'start-over', applied: [], rejected: [], reason: 'wrong structure' })).toBe('Started over: wrong structure');
  });

  it('asks for edits, offers starting over, and includes the previous design and feedback', () => {
    const text = editRepairRequest('12V van', base(), '\n\nFIX: fuse missing');
    expect(text).toContain('"id":"w1"');
    expect(text).toContain('FIX: fuse missing');
    expect(text).toMatch(/list of EDITS/);
    expect(text).toMatch(/start_over/);
  });
});
