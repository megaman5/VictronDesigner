import {describe,it,expect} from 'vitest';
import {createRequirementContext,preserveInitialCustomEquipment,preserveRepairEquipment} from '../../server/ai/requirements';
import {extractDesignRequirements} from '../../shared/design-requirements';
import {wirePreflight,candidateDecision} from '../../shared/ai-policy';
import {buildDesignReview} from '../../shared/design-review';
const c=(id:string,type:string,properties:any={})=>({id,type,name:id,x:100,y:100,properties});
const w=(id:string,a:string,at:string,b:string,bt:string)=>({id,fromComponentId:a,fromTerminal:at,toComponentId:b,toTerminal:bt,polarity:'positive',gauge:'4 AWG',length:6});
describe('December 10 health fixes',()=>{
 it('keeps an unrelated Orion and its connections during a targeted rating edit',()=>{
  const parts=[c('old','orion-dc-dc',{amps:50}),c('other','orion-dc-dc',{amps:70}),c('bus','lynx-distributor')];
  const wires=[w('other-wire','other','output-positive','bus','fuse-2')];
  const context=createRequirementContext({prompt:'Change the Orion 50 amp DC to DC charger to 70 amp',systemVoltage:12,existingDesign:{components:parts,wires}});
  const candidate={components:[{...parts[0],properties:{amps:70}},parts[2]],wires:[]};
  preserveInitialCustomEquipment(candidate,context);
  expect(candidate.components.find(c=>c.id==='old')?.properties.amps).toBe(70);
  expect(candidate.components.find(c=>c.id==='other')).toEqual(expect.objectContaining({id:'other',type:'orion-dc-dc',properties:{amps:70}}));
  expect(candidate.wires).toEqual(wires);
 });
 it('honors explicit removal during a combined charger edit',()=>{
  const parts=[c('old','orion-dc-dc',{amps:50}),c('other','orion-dc-dc',{amps:70})];
  const context=createRequirementContext({prompt:'Change the Orion 50 amp DC to DC charger to 70 amp and remove the other charger',existingDesign:{components:parts,wires:[]}});
  const candidate={components:[{...parts[0],properties:{amps:70}}],wires:[]};
  preserveInitialCustomEquipment(candidate,context);
  expect(candidate.components).toHaveLength(1);
 });
 it.each(['Do not remove anything else','and remove the old switch'])('preserves the unrelated Orion when the prompt also says %s',tail=>{
  const parts=[c('target','orion-dc-dc',{amps:50}),c('other','orion-dc-dc',{amps:70}),c('sw','switch')];
  const context=createRequirementContext({prompt:`Change the Orion 50 amp DC to DC charger to 70 amp. ${tail}`,existingDesign:{components:parts,wires:[]}});
  const candidate={components:[{...parts[0],properties:{amps:70}}],wires:[]};preserveInitialCustomEquipment(candidate,context);
  expect(candidate.components.some(c=>c.id==='other')).toBe(true);
  expect(candidate.components.some(c=>c.id==='sw')).toBe(tail.startsWith('Do not'));
 });
 it('allows protection directly on the edited Orion branch to be replaced',()=>{
  const parts=[c('target','orion-dc-dc',{amps:50}),c('other','orion-dc-dc',{amps:70}),c('old-fuse','fuse',{fuseRating:60}),c('bus','busbar-positive')];
  const wires=[w('a','target','output-positive','old-fuse','out'),w('b','old-fuse','in','bus','pos-1')];
  const context=createRequirementContext({prompt:'Change the Orion 50 amp DC to DC charger to 70 amp',existingDesign:{components:parts,wires}});
  const candidate={components:[{...parts[0],properties:{amps:70}},parts[1],parts[3],c('new-fuse','fuse',{fuseRating:100})],wires:[]};preserveInitialCustomEquipment(candidate,context);
  expect(candidate.components.some(c=>c.id==='old-fuse')).toBe(false);
 });
 it('preserves intentional parallel cables when no new endpoints replace them',()=>{
  const components=[c('b','battery'),c('hub','lynx-power-in')];
  const a=w('a','b','positive','hub','pos-1'),b={...a,id:'b'};
  const candidate={components,wires:[a]};preserveRepairEquipment(candidate,{components,wires:[a,b],validation:{issues:[]}},components);
  expect(candidate.wires.map(w=>w.id)).toEqual(['a','b']);
 });
 it('reports a Blue Smart output with no fuse between it and the battery',()=>{
  const components=[c('b','battery'),c('hub','busbar-positive'),c('charger','blue-smart-charger',{voltage:12,amps:30,acInputAmps:5})];
  const review=buildDesignReview({components,wires:[w('branch','charger','dc-positive','hub','pos-1'),w('batt','b','positive','hub','pos-2')],systemVoltage:12},{valid:true,score:100,issues:[]});
  expect(review.issues).toContainEqual(expect.objectContaining({ruleId:'protection.charger-branch',wireId:'branch',severity:'error',suggestion:expect.stringContaining('40A')}));
 });
 it('honors an explicit switch replacement alongside the Orion rating edit',()=>{
  const parts=[c('target','orion-dc-dc',{amps:50}),c('other','orion-dc-dc',{amps:70}),c('old-switch','switch')];
  const context=createRequirementContext({prompt:'Change the Orion 50 amp to 70 amp. Replace the old switch with a DC breaker.',existingDesign:{components:parts,wires:[]}});
  const candidate={components:[{...parts[0],properties:{amps:70}},c('new-breaker','dc-breaker')],wires:[]};preserveInitialCustomEquipment(candidate,context);
  expect(candidate.components.some(c=>c.id==='old-switch')).toBe(false);
  expect(candidate.components.some(c=>c.id==='other')).toBe(true);
 });
 it.each(['Remove the Orion 30 amp','Remove the old switch and keep the other Orion'])('exempts only the actual removal target: %s',action=>{
  const parts=[c('target','orion-dc-dc',{amps:50}),c('small','orion-dc-dc',{amps:30}),c('large','orion-dc-dc',{amps:70}),c('old-switch','switch')];
  const context=createRequirementContext({prompt:`Change the Orion 50 amp to 70 amp. ${action}`,existingDesign:{components:parts,wires:[]}});
  const candidate={components:[{...parts[0],properties:{amps:70}}],wires:[]};preserveInitialCustomEquipment(candidate,context);
  expect(candidate.components.some(c=>c.id==='large')).toBe(true);
  expect(candidate.components.some(c=>c.id==='small')).toBe(!action.includes('30 amp'));
 });
 it.each(['Remove the switch and the fuse','Remove the switch, the fuse, and keep the other Orion','Remove the switch and replace the fuse with a DC breaker'])('honors every explicit target in %s',action=>{
  const parts=[c('target','orion-dc-dc',{amps:50}),c('other','orion-dc-dc',{amps:70}),c('sw','switch'),c('old-fuse','fuse',{fuseRating:60}),c('bus','busbar-positive')];
  const wires=[w('fuse-wire','old-fuse','in','bus','pos-1')];
  const context=createRequirementContext({prompt:`Change the Orion 50 amp to 70 amp. ${action}`,existingDesign:{components:parts,wires}});
  const candidate={components:[{...parts[0],properties:{amps:70}},parts[4],c('new-breaker','dc-breaker')],wires:[]};preserveInitialCustomEquipment(candidate,context);
  expect(candidate.components.some(c=>c.id==='sw'||c.id==='old-fuse')).toBe(false);
  expect(candidate.components.some(c=>c.id==='other')).toBe(true);
  expect(candidate.wires.some(w=>w.id==='fuse-wire')).toBe(false);
 });
 it('keeps a negated second removal in a coordinated request',()=>{
  const parts=[c('target','orion-dc-dc',{amps:50}),c('f','fuse'),c('sw','switch')];
  const context=createRequirementContext({prompt:'Change the Orion 50 amp to 70 amp. Remove the switch and do not remove the fuse',existingDesign:{components:parts,wires:[]}});
  const candidate={components:[{...parts[0],properties:{amps:70}}],wires:[]};preserveInitialCustomEquipment(candidate,context);
  expect(candidate.components.some(c=>c.id==='f')).toBe(true);
  expect(candidate.components.some(c=>c.id==='sw')).toBe(false);
 });
 it.each(['AC load box','AC load center','AC distribution panel'])('treats %s as distribution, not invented appliance demand',name=>{
  const r=extractDesignRequirements(`Add an ${name}`,12);
  expect(r.equipment.map(e=>e.type)).toEqual(['ac-panel']);
 });
 it('keeps actual AC loads as appliance requirements',()=>{
  expect(extractDesignRequirements('Add an AC load box and 2 AC loads',12).equipment.map(e=>[e.type,e.quantity])).toEqual([['ac-panel',1],['ac-load',2]]);
 });
 it('repairs a saved load-box checklist before a later AI Wire request',()=>{
  const requirements=extractDesignRequirements('Add an AC load box',12);requirements.equipment=[{id:'old-parser',type:'ac-load',quantity:1,origin:'explicit',minimumProperties:{}}];
  const context=createRequirementContext({components:[c('panel','ac-panel')],requirements,systemVoltage:12});
  expect(context.requirements.equipment.map(e=>e.type)).toEqual(['ac-panel']);
 });
 it('preflights GX Touch without its required Cerbo',()=>{
  expect(wirePreflight([c('touch','gx-touch')])).toContainEqual(expect.objectContaining({kind:'missing-equipment',suggestedType:'cerbo'}));
  expect(wirePreflight([c('touch','gx-touch'),c('cerbo','cerbo')])).toEqual([]);
 });
 it('deduplicates identical review warnings without merging distinct affected wires',()=>{
  const issue={severity:'warning',category:'electrical',message:'No disconnect switches found in design'} as const;
  const review=buildDesignReview({components:[],wires:[],systemVoltage:12},{valid:true,score:0,issues:[issue,{...issue},{...issue,wireId:'a'},{...issue,wireId:'b'}]});
  expect(review.issues).toHaveLength(3);expect(review.score).toBe(91);
 });
 it('does not certify charger branches on unfused Power In from operating current alone',()=>{
  const components=[c('b','battery',{voltage:12,capacity:200}),c('hub','lynx-power-in'),c('m','mppt',{maxCurrent:100}),c('f','fuse',{fuseRating:400})];
  const wires=[w('branch','m','batt-positive','hub','pos-1'),w('batt','b','positive','f','in'),w('main','f','out','hub','pos-2')];
  const review=buildDesignReview({components,wires,systemVoltage:12},{valid:true,score:100,issues:[]});
  expect(review.issues).toContainEqual(expect.objectContaining({ruleId:'protection.charger-branch',wireId:'branch',message:expect.stringContaining('smallest fuse between them is 400A')}));
  // A new design can add the fuse; AI Wire cannot, so it stops and says so.
  expect(candidateDecision({components,wires,review})).toMatchObject({stop:false});
  expect(candidateDecision({components,wires,review:{issues:review.issues.filter(i=>i.ruleId==='protection.charger-branch')},requirements:{fixedEquipment:components}})).toMatchObject({stop:true,reason:'fixed-equipment-needs-review'});
 });
 it('does not classify a Lynx fused branch as an unfused busbar connection',()=>{
  const components=[c('b','battery',{voltage:12,capacity:200}),c('hub','lynx-distributor',{fuseRating:125}),c('m','mppt',{maxCurrent:100})];
  const review=buildDesignReview({components,wires:[w('branch','m','batt-positive','hub','fuse-1')],systemVoltage:12},{valid:true,score:100,issues:[]});
  expect(review.issues.some(i=>i.ruleId==='protection.charger-branch')).toBe(false);
 });
});
