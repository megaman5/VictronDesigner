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
