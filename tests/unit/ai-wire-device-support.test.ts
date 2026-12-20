import { describe, it, expect } from 'vitest';
import { analyzeElectricalDesign, type AnalysisComponent, type AnalysisWire } from '../../shared/electrical-analysis';
import { buildDesignReview } from '../../shared/design-review';
import { dcVoltageIssues } from '../../shared/dc-voltage-domains';
import { candidateDecision, classifyAIIssue } from '../../shared/ai-policy';
import { aiRequestOutcome } from '../../shared/ai-request-outcome';
const c = (id:string,type:string,properties:Record<string,any>={}):AnalysisComponent => ({id,type,properties});
const w = (id:string,a:string,b:string,at:string,bt:string):AnalysisWire => ({id,fromComponentId:a,toComponentId:b,fromTerminal:at,toTerminal:bt,gauge:'2 AWG',length:3});
const analyze=(components:AnalysisComponent[],wires:AnalysisWire[])=>analyzeElectricalDesign({components,wires,systemVoltage:12});
function fetCircuit() {
  const components=[c('a','battery',{voltage:12}),c('b','battery',{voltage:12}),c('n','busbar-negative'),c('alt','alternator',{amps:100,voltage:12}),c('fet','argofet',{amps:100}),c('load','dc-load',{amps:10})];
  const wires=[w('input','alt','fet','output-positive','input-positive'),w('a','fet','a','out-1-positive','positive'),w('b','fet','b','out-2-positive','positive'),w('an','a','n','negative','neg-1'),w('bn','b','n','negative','neg-2'),w('alt-n','alt','n','output-negative','neg-3'),w('load','b','load','positive','positive'),w('load-n','load','n','negative','neg-4')];
  return {components,wires};
}
function relayCircuit(state?:string) {
  const {components,wires}=fetCircuit();
  return {components:[...components.filter(c=>!['alt','fet'].includes(c.id)),c('relay','cyrix-ct',{amps:120,...(state?{relayState:state}:{})})],wires:[...wires.filter(w=>!['input','a','b','alt-n'].includes(w.id)),w('r1','a','relay','positive','batt-1-positive'),w('r2','relay','b','batt-2-positive','positive'),w('control','relay','n','ground','neg-3')]};
}
describe('AI Wire supported hardware regressions',()=>{
  it('includes GX Touch power in Cerbo supply, leaving HDMI and USB as data cables',()=>{
    const components=[c('b','battery'),c('cerbo','cerbo'),c('touch','gx-touch')];
    const wires=[w('supply','b','cerbo','positive','power-positive'),w('return','b','cerbo','negative','power-negative'),w('hdmi','cerbo','touch','hdmi','hdmi'),w('usb','cerbo','touch','usb','usb')];
    const review=buildDesignReview({components,wires,systemVoltage:12},{valid:true,score:100,issues:[]});
    expect(review.analysis.components.touch.status).toBe('known');
    expect(review.analysis.wires.supply.currentA).toBeCloseTo(.4);
    expect(review.analysis.wires.return.currentA).toBeCloseTo(.4);
    expect(review.issues.filter(i=>i.category==='unresolved')).toEqual([]);
    const broken=buildDesignReview({components,wires:wires.filter(w=>w.id!=='usb'),systemVoltage:12},{valid:true,score:100,issues:[]});
    expect(broken.issues.some(i=>i.severity==='error' && /USB/i.test(i.message))).toBe(true);
  });
  it.each([false,true])('sizes each isolated FET output for full source current and its negative returns (reversed=%s)',reverse=>{
    const {components,wires}=fetCircuit();
    const r=analyze(components,reverse?wires.map(w=>({...w,fromComponentId:w.toComponentId,toComponentId:w.fromComponentId,fromTerminal:w.toTerminal,toTerminal:w.fromTerminal})):wires);
    for(const id of ['input','a','b','an','bn','alt-n']) {expect(r.wires[id].status).toBe('known');expect(r.wires[id].currentA).toBeCloseTo(100);}
    for(const id of ['load','load-n']) expect(r.wires[id].currentA).toBe(10);
    // A load on output 2 does not draw from output 1 through the splitter.
    components.find(c=>c.id==='alt')!.properties!.amps=2;
    const low=analyze(components,wires);
    expect(low.wires.a.currentA).toBeCloseTo(2);
    expect(low.wires.bn.currentA).toBeCloseTo(10);
  });
  it('keeps large allocation combinations explicit instead of expanding an unbounded solver search',()=>{
    const components:AnalysisComponent[]=[c('n','busbar-negative')];const wires:AnalysisWire[]=[];
    for(let i=0;i<4;i++) {
      components.push(c(`s${i}`,'alternator',{amps:10,voltage:12}),c(`f${i}`,'argofet',{amps:100}));
      wires.push(w(`in${i}`,`s${i}`,`f${i}`,'output-positive','input-positive'),w(`sn${i}`,`s${i}`,'n','output-negative','neg-1'));
      for(let j=1;j<=3;j++) {
        components.push(c(`b${i}${j}`,'battery',{voltage:12}));
        wires.push(w(`p${i}${j}`,`f${i}`,`b${i}${j}`,`out-${j}-positive`,'positive'),w(`n${i}${j}`,`b${i}${j}`,'n','negative','neg-2'));
      }
    }
    // A separate bank must retain its own charging case when the FET search is capped.
    components.push(c('x1','battery',{voltage:12,capacity:100}),c('x2','battery',{voltage:12,capacity:100}),c('xp','busbar-positive'),c('xn','busbar-negative'),c('mppt','mppt',{maxCurrent:50}),c('small','dc-load',{amps:5}));
    wires.push(w('x1p','x1','xp','positive','pos-1'),w('x2p','x2','xp','positive','pos-2'),w('x1n','x1','xn','negative','neg-1'),w('x2n','x2','xn','negative','neg-2'),w('mp','mppt','xp','batt-positive','pos-3'),w('mn','mppt','xn','batt-negative','neg-3'),w('small-p','xp','small','pos-4','positive'),w('small-n','small','xn','negative','neg-4'));
    const r=analyze(components,wires);
    for(const id of ['x1p','x1n']) {expect(r.wires[id].status).toBe('known');expect(r.wires[id].currentA).toBeCloseTo(50);}
    expect(r.wires.n01.status).not.toBe('known');expect(r.wires.n01.reason).toContain('32 isolated charging allocations');
  });
  it('keeps converter-fed FETs explicitly uncalculated, including shared MPPT charging',()=>{
    const {components,wires}=fetCircuit();
    const converter=components.find(c=>c.id==='alt')!;
    converter.type='orion-dc-dc';converter.properties={inputVoltage:12,outputVoltage:12,amps:30};
    components.push(c('starter','battery',{voltage:12}));
    wires.push(w('input-p','starter','alt','positive','input-positive'),w('input-n','alt','n','input-negative','neg-5'),w('starter-n','starter','n','negative','neg-6'));
    for(const solar of [false,true]) {
      const parts=solar?[...components,c('mppt','mppt',{maxCurrent:50})]:components;
      const edges=solar?[...wires,w('mppt-p','mppt','starter','batt-positive','positive'),w('mppt-n','mppt','n','batt-negative','neg-6')]:wires;
      const r=analyze(parts,edges);
      expect(r.components.fet.status).toBe('unsupported');expect(r.components.fet.reason).toContain('fed by a DC-DC converter cannot be calculated yet');
      expect(r.wires['starter-n'].status).not.toBe('known');
      expect(r.wires.input.status).not.toBe('known');
    }
  });
  it('rejects FET reverse feeding, unknown source/rating and different voltage banks',()=>{
    const {components,wires}=fetCircuit();
    const reverse=analyze(components,[...wires,w('reverse','a','fet','positive','input-positive')]);
    expect(reverse.components.fet.status).toBe('unsupported');
    expect(reverse.wires.input.status).not.toBe('known');
    expect(analyze(components,wires.filter(w=>w.id!=='input')).components.fet.status).not.toBe('known');
    components.find(c=>c.id==='fet')!.properties!.amps=50;
    expect(analyze(components,wires).wires.input.issues.join()).toContain('exceeds its 50A');
    components.find(c=>c.id==='b')!.properties!.voltage=24;
    expect(dcVoltageIssues(components as any,wires as any).some(i=>/voltage mismatch/i.test(i.message))).toBe(true);
  });
  it('keeps Cyrix open and closed paths separate and sizes control ground for electronics',()=>{
    const open=relayCircuit('open'), closed=relayCircuit('closed'),auto=relayCircuit();
    const o=analyze(open.components,open.wires),cl=analyze(closed.components,closed.wires),a=analyze(auto.components,auto.wires);
    expect(o.wires.r2.currentA).toBeLessThanOrEqual(.004);
    expect(o.wires.control.currentA).toBe(.004);
    expect(cl.wires.r2.currentA).toBeGreaterThanOrEqual(9.99);
    expect(a.wires.r1.currentA).toBeGreaterThanOrEqual(cl.wires.r1.currentA!);
    expect(a.wires.control.currentA).toBe(.22);
    expect(a.wires.control.scenario).not.toBe('normal-ground');
    expect(a.assumptions.join()).toContain('both open and closed');
    auto.components.find(c=>c.id==='relay')!.properties!.amps=5;
    expect(analyze(auto.components,auto.wires).wires.r2.issues.join()).toContain('exceeds its 5A');
  });
  it.each([undefined,5])('stops fixed-equipment rating retries for a Cyrix with amps=%s',amps=>{
    const {components,wires}=relayCircuit('closed');
    components.find(c=>c.id==='relay')!.properties={relayState:'closed',...(amps?{amps}:{})};
    components.push(c('fuse','fuse',{fuseRating:30}));
    const review=buildDesignReview({components,wires,systemVoltage:12},{valid:true,score:100,issues:[]});
    const ratings=review.issues.filter(i=>i.ruleId==='analysis.equipment-rating');
    expect(ratings.length).toBeGreaterThan(0);
    for(const issue of ratings) {expect(issue.componentIds).toContain('relay');expect(classifyAIIssue(issue)).toBe('missing-specification');}
    expect(candidateDecision({components,review,requirements:{fixedEquipment:components}})).toMatchObject({stop:true,reason:'fixed-equipment-needs-review'});
  });
  it('rejects unequal voltage banks across an automatic Cyrix',()=>{
    const {components,wires}=relayCircuit();components.find(c=>c.id==='b')!.properties!.voltage=24;
    expect(dcVoltageIssues(components as any,wires as any).some(i=>/voltage mismatch/i.test(i.message))).toBe(true);
  });
  it('does not retry unsupported terminal models but still repairs incorrect terminal ids',()=>{
    expect(classifyAIIssue({category:'unresolved',ruleId:'analysis.unsupported',message:'Missing, incompatible or unsupported terminals.'})).toBe('unsupported-analysis');
    expect(classifyAIIssue({category:'unresolved',message:'Missing or incompatible terminals.'})).toBe('repairable-wiring');
    const input={components:[c('b','battery'),c('custom','custom')],wires:[w('w','b','custom','positive','positive')],systemVoltage:12};
    const review=buildDesignReview(input,{valid:true,score:100,issues:[]});
    expect(candidateDecision({review}).stop).toBe(true);
    const badTerminal=analyze([c('b','battery'),c('load','dc-load',{amps:5})],[w('w','b','load','positive','invalid')]).wires.w;
    expect(classifyAIIssue({category:'unresolved',message:badTerminal.reason})).toBe('repairable-wiring');
  });
  it('returns the first fixed-canvas draft when missing equipment cannot be added by AI Wire',()=>{
    const components=[c('b','battery'),c('load','dc-load',{amps:10})];
    const candidate={components,requirements:{fixedEquipment:components},review:{issues:[{severity:'error',category:'electrical',message:'Unfused battery'}]}};
    expect(candidateDecision(candidate)).toMatchObject({stop:true,reason:'fixed-equipment-needs-review'});
    components.push(c('f','fuse',{fuseRating:30}));
    expect(candidateDecision(candidate).stop).toBe(false);
  });
});
describe('AI request outcome presentation',()=>{
  it('distinguishes completed needs-review drafts from provider failures and checked drafts',()=>{
    const log={success:false,response:{runStatus:{requestCompleted:true,outcome:'needs-review',electricalCheck:'failed'}}};
    expect(aiRequestOutcome(log)).toBe('needs-review');
    expect(aiRequestOutcome({...log,errorMessage:'HTTP 500'})).toBe('failed');
    expect(aiRequestOutcome({...log,response:{...log.response,abortCause:'timeout'}})).toBe('failed');
    expect(aiRequestOutcome({success:true})).toBe('checked-draft');
    expect(aiRequestOutcome({success:false})).toBe('failed');
    expect(aiRequestOutcome({...log,response:{stopReason:'preflight-blocked'},errorMessage:'Add fuse'})).toBe('blocked');
    expect(aiRequestOutcome({...log,response:{abortCause:'client-cancelled'},errorMessage:'Abort'})).toBe('cancelled');
    for(const stopReason of ['client-disconnected','client-cancelled']) expect(aiRequestOutcome({...log,response:{stopReason,runStatus:{requestCompleted:false,outcome:'needs-review'}}})).toBe('cancelled');
  });
});

 it.each([
  ['inverter',{dcInputAmps:200},'dc-positive','dc-negative'],
  ['cerbo',{watts:12},'power-positive','power-negative'],
  ['dc-load',{amps:200},'positive','negative'],
 ] as const)('rejects an upstream %s consumer on a FET source network',(type,properties,positive,negative)=>{
  const {components,wires}=fetCircuit();
  components.push(c('upstream','busbar-positive'),c('consumer',type,properties));
  wires.splice(wires.findIndex(w=>w.id==='input'),1,
    w('source','alt','upstream','output-positive','pos-1'),
    w('input','upstream','fet','pos-2','input-positive'));
  wires.push(w('consumer-p','upstream','consumer','pos-3',positive),w('consumer-n','consumer','n',negative,'neg-5'));
  const result=analyze(components,wires);
  expect(result.components.fet.status).toBe('unsupported');
  expect(result.wires.input.status).not.toBe('known');
  expect(result.wires['consumer-p'].status==='known' && result.wires['consumer-p'].currentA===100).toBe(false);
 });
