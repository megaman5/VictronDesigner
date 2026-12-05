import { expect, it } from 'vitest';
import { aiRequestOutcome } from '../../shared/ai-request-outcome';
import { wirePreflight } from '../../shared/ai-policy';
import { requiredPropertiesFragment } from '../../server/ai/skills/fragments';

it('recognizes retained routing cancellation metadata on historical parse failures', () => {
  for (const abortCause of ['client-disconnected', 'client-cancelled']) {
    expect(aiRequestOutcome({ success: false, errorMessage: 'AI returned invalid or incomplete JSON.', response: { _debug: { aiRouting: { abortCause } } } } as any)).toBe('cancelled');
  }
  expect(aiRequestOutcome({success:false,errorMessage:'Invalid JSON',response:{_debug:{aiRouting:{abortCause:'run-deadline'}}}} as any)).toBe('failed');
  expect(aiRequestOutcome({success:false,errorMessage:'Invalid JSON'})).toBe('failed');
});

it('preflights inconsistent fixed solar ratings without changing hardware', () => {
  const panel={id:'pv',type:'solar-panel',name:'500W panel',properties:{watts:500,voltage:40,isc:10}};
  const before=JSON.stringify(panel);
  expect(wirePreflight([panel])).toEqual(expect.arrayContaining([expect.objectContaining({componentIds:['pv'],field:'isc',message:expect.stringMatching(/500W panel.*Isc.*Properties/)} )]));
  expect(JSON.stringify(panel)).toBe(before);
  expect(wirePreflight([{...panel,properties:{...panel.properties,isc:14.04}}])).toEqual([]);
  expect(wirePreflight([{...panel,properties:{watts:500,voltage:40}}])).toEqual([]);
  expect(wirePreflight([{...panel,properties:{watts:500,voltage:40,voc:30}}])).toEqual(expect.arrayContaining([expect.objectContaining({field:'voc'})]));
});

it('asks for fixed charger AC input specifications before spending on wiring', () => {
  const charger={id:'ch',type:'blue-smart-charger',name:'AGM charger',properties:{amps:30}};
  expect(wirePreflight([charger])).toEqual(expect.arrayContaining([expect.objectContaining({componentIds:['ch'],field:'acInputAmps',message:expect.stringMatching(/AC input.*Properties/)} )]));
  expect(wirePreflight([{...charger,properties:{...charger.properties,acInputAmps:4}}])).toEqual([]);
});

it('tells generated designs where verified charger and Lynx ratings belong', () => {
  const prompt=requiredPropertiesFragment();
  expect(prompt).toContain('acInputAmps');
  expect(prompt).toMatch(/lynx-distributor.*fuseRating/);
  expect(prompt).toContain('not just the component name');
  expect(prompt).toContain('Do not invent manufacturer ratings');
});
