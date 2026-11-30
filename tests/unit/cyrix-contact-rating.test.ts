import {describe,it,expect} from 'vitest';
import {analyzeElectricalDesign, type AnalysisComponent, type AnalysisWire} from '../../shared/electrical-analysis';
import {buildDesignReview} from '../../shared/design-review';
import {candidateDecision} from '../../shared/ai-policy';
const c=(id:string,type:string,properties:Record<string,any>={}):AnalysisComponent=>({id,type,properties});
const w=(id:string,a:string,b:string,at:string,bt:string):AnalysisWire=>({id,fromComponentId:a,toComponentId:b,fromTerminal:at,toTerminal:bt,gauge:'4/0 AWG',length:3});
function circuit(batteries=1,rating=120,state?:string) {
  const components=[c('relay','cyrix-ct',{amps:rating,...(state?{relayState:state}:{})}),c('n','busbar-negative'),c('a','dc-load',{amps:100}),c('b','dc-load',{amps:100}),c('fuse','fuse',{fuseRating:300})];
  const wires=[w('a','relay','a','batt-2-positive','positive'),w('b','relay','b','batt-2-positive','positive'),w('an','a','n','negative','neg-1'),w('bn','b','n','negative','neg-2'),w('control','relay','n','ground','neg-3')];
  for(let i=0;i<batteries;i++) {
    components.push(c(`bat${i}`,'battery',{voltage:12,capacity:100}));
    wires.push(w(`p${i}a`,`bat${i}`,'relay','positive','batt-1-positive'),w(`p${i}b`,`bat${i}`,'relay','positive','batt-1-positive'),w(`n${i}`,`bat${i}`,'n','negative','neg-4'));
  }
  return {components,wires,systemVoltage:12};
}
describe('continuous relay contact rating',()=>{
  it.each(['closed',undefined])('flags aggregate contact demand even when each parallel conductor is below rating (%s)',state=>{
    const input=circuit(1,120,state);
    for(const reverse of [false,true]) {
      const wires=reverse?input.wires.map(w=>({...w,fromComponentId:w.toComponentId,toComponentId:w.fromComponentId,fromTerminal:w.toTerminal,toTerminal:w.fromTerminal})):input.wires;
      const review=buildDesignReview({...input,wires},{valid:true,score:100,issues:[]});
      if (state) for(const id of ['p0a','p0b','a','b'])expect(review.analysis.wires[id].currentA).toBeLessThan(120);
      expect(review.issues.some(i=>i.ruleId==='analysis.equipment-rating' && /200\.2A exceeds its 120A/.test(i.message))).toBe(true);
      expect(candidateDecision({components:input.components,review,requirements:{fixedEquipment:input.components}})).toMatchObject({stop:true,reason:'fixed-equipment-needs-review'});
    }
  });
  it('does not sum individual cable maxima from different battery-availability scenarios',()=>{
    const input=circuit(2,230,'closed');
    const result=analyzeElectricalDesign(input);
    // Each battery can be the sole supply, making every feeder's separate maximum about100A.
    expect(['p0a','p0b','p1a','p1b'].reduce((sum,id)=>sum+result.wires[id].currentA!,0)).toBeGreaterThan(390);
    // Only200A can flow through the contact in any one scenario.
    expect(Object.values(result.wires).flatMap(v=>v.issues).some(m=>/continuous rating/.test(m))).toBe(false);
  });
});

it.each(['alternator','orion-dc-dc'])('keeps a battery-less %s supply explicit for contact-rating review',type=>{
  const components=[c('source',type,type==='alternator'?{amps:200,voltage:12}:{amps:200,inputVoltage:12,outputVoltage:12}),c('relay','cyrix-ct',{amps:120,relayState:'closed'}),c('load','dc-load',{amps:200}),c('n','busbar-negative')];
  const wires=[w('s','source','relay','output-positive','batt-1-positive'),w('load','relay','load','batt-2-positive','positive'),w('ln','load','n','negative','neg-1'),w('sn','source','n','output-negative','neg-2'),w('g','relay','n','ground','neg-3')];
  for (const extra of [[], [c('unrelated','battery',{voltage:12})]]) {
    const review=buildDesignReview({components:[...components,...extra],wires,systemVoltage:12},{valid:true,score:100,issues:[]});
    expect(review.analysis.wires.load.currentA).toBe(200);
    expect(review.analysis.components.relay.status).toBe('unsupported');
    expect(review.issues.some(i=>i.category==='unresolved' && /Cyrix contact current/.test(i.message))).toBe(true);
    expect(candidateDecision({components,review})).toMatchObject({stop:true,reason:'unsupported-calculations'});
  }
});

it('retains proven conductor overloads when an automatic relay has an unresolved open state',()=>{
  const input=circuit(1,230);
  input.wires=input.wires.map(w=>w.id==='a'?{...w,gauge:'18 AWG',length:30}:w);
  const closed=buildDesignReview({...input,components:input.components.map(c=>c.id==='relay'?{...c,properties:{...c.properties,relayState:'closed'}}:c)},{valid:true,score:100,issues:[]});
  const automatic=buildDesignReview(input,{valid:true,score:100,issues:[]});
  const overloads=closed.issues.filter(i=>i.wireId==='a' && i.severity==='error' && /ampacity|voltage drop/.test(i.message));
  expect(overloads).toHaveLength(2);
  expect(automatic.analysis.wires.a.status).not.toBe('known');
  expect(automatic.issues.some(i=>i.wireId==='a' && i.category==='unresolved')).toBe(true);
  for(const issue of overloads) expect(automatic.issues.some(i=>i.wireId==='a' && i.severity==='error' && i.message===issue.message)).toBe(true);
});
