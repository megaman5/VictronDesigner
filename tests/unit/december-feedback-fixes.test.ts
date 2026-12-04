import {it,expect} from 'vitest';
import {extractDesignRequirements,checkDesignRequirements,designRequirementsSchema} from '../../shared/design-requirements';
import {createRequirementContext,preserveInitialCustomEquipment,preserveRepairEquipment} from '../../server/ai/requirements';
import {candidateDecision,wirePreflight} from '../../shared/ai-policy';
import {getComponentTerminals} from '../../client/src/lib/terminal-config';
import {isLynxBusbarLink} from '../../shared/lynx-connections';
import {validateDesign} from '../../server/design-validator';
import {buildDesignReview} from '../../shared/design-review';
import {generateShoppingList,generateWireLabels} from '../../server/export-utils';
const c=(id:string,type:string,properties:any={},x=200,y=200)=>({id,type,name:id,x,y,properties});
const w=(id:string,a:string,at:string,b:string,bt:string)=>({id,fromComponentId:a,fromTerminal:at,toComponentId:b,toTerminal:bt,polarity:'positive',gauge:'4/0 AWG',length:3});
it('counts branded panel wattage without rejecting grouped arrays',()=>{
 const r=extractDesignRequirements('I have 24 each Jinko solar tiger Neo 580W panels and 6 each Pylontech UF5000',48);
 expect(r.aggregates).toContainEqual(expect.objectContaining({minimum:13920}));
 const parts=[c('a','solar-panel',{watts:4640}),c('b','solar-panel',{watts:4640}),c('c','solar-panel',{watts:4640})];
 expect(checkDesignRequirements(r,parts as any,[],48).issues.filter(i=>i.ruleId==='aggregate.counted-solar-power')).toHaveLength(0);
 parts[0].properties.watts=3480;
 expect(checkDesignRequirements(r,parts as any,[],48).complete).toBe(false);
 expect(extractDesignRequirements('without 24 each Jinko 580W panels',48).aggregates).toEqual([]);
});
it('preserves existing PV power during controller-only edits, but permits explicit array changes',()=>{
 const existingDesign={components:[c('pv','solar-panel',{watts:13920})],wires:[]};
 const ctx=createRequirementContext({systemVoltage:48,existingDesign,prompt:'Replace the MPPT controllers with 150/70 MPPTs'});
 const issues=checkDesignRequirements(ctx.requirements,[c('pv','solar-panel',{watts:10440})] as any,[],48).issues;
 expect(issues.some(i=>i.ruleId==='aggregate.preserved-solar-power')).toBe(true);
 const reduced=createRequirementContext({systemVoltage:48,existingDesign,prompt:'Replace MPPT and reduce solar panels to 18'});
 expect(reduced.requirements.aggregates).not.toContainEqual(expect.objectContaining({id:'aggregate.preserved-solar-power'}));
});
it('stops incompatible project/inverter fixed equipment, retaining series wiring repairs',()=>{
 const components=[c('b1','battery',{voltage:12}),c('b2','battery',{voltage:12}),c('f','fuse'),c('inv','multiplus',{voltage:24,powerRating:3000})];
 const requirements=designRequirementsSchema.parse({dcVoltage:12,fixedEquipment:components});
 expect(candidateDecision({components,requirements,review:{issues:[{severity:'error',category:'electrical',message:'Unfused battery cable!'}]}})).toMatchObject({stop:true,reason:'fixed-equipment-needs-review'});
 expect(wirePreflight(components,{...requirements,dcVoltage:24})).toEqual([]);
 expect(wirePreflight([...components,c('orion','orion-dc-dc',{inputVoltage:12,outputVoltage:24})],requirements)).toEqual([]);
});
it('retains unaffected placement and moves only newly generated parts out of collisions',()=>{
 const existing=c('f','fuse',{},100,100);
 const context=createRequirementContext({systemVoltage:12,existingDesign:{components:[existing],wires:[]},prompt:'add one MPPT'});
 const candidate={components:[{...existing,x:400,y:400},c('m','mppt',{},100,100)],wires:[]};
 preserveInitialCustomEquipment(candidate,context);
 expect(candidate.components[0]).toMatchObject({x:100,y:100});
 expect(candidate.components[1].y).toBeGreaterThan(100);
 const move=createRequirementContext({systemVoltage:12,existingDesign:{components:[existing],wires:[]},prompt:'Move fuse to the right'});
 const requested={components:[{...existing,x:600}],wires:[]};preserveInitialCustomEquipment(requested,move);expect(requested.components[0].x).toBe(600);
});
it('models two Class-T fused ports and never treats the main bus as battery protection',()=>{
 const module=c('ct','lynx-class-t-power-in',{voltage:12,fuseRating:225});
 expect(getComponentTerminals(module.type).filter(t=>t.id.startsWith('fuse-')).map(t=>t.id)).toEqual(['fuse-1','fuse-2']);
 const parts=[c('b','battery',{voltage:12,capacity:200}),module];
 const good=validateDesign(parts as any,[w('p','b','positive','ct','fuse-1')] as any,12);
 expect(good.issues.some(i=>/Unfused battery cable/.test(i.message))).toBe(false);
 const bad=validateDesign(parts as any,[w('p','b','positive','ct','main-positive')] as any,12);
 expect(bad.issues.some(i=>/Unfused battery cable/.test(i.message))).toBe(true);
 const review=buildDesignReview({components:parts,wires:[w('p','b','positive','ct','fuse-1')],systemVoltage:12},good);
 expect(review.issues.some(i=>i.ruleId==='lynx.fuse-manual-review')).toBe(true);
});
it('separates bolted module busbars from fused-port cables and their shopping list',()=>{
 const parts=[c('ct','lynx-class-t-power-in',{fuseRating:225}),c('d','lynx-distributor'),c('b','battery',{voltage:12})];
 const link=w('bus','ct','bus-out-positive','d','main-positive');
 const cable=w('battery','b','positive','ct','fuse-1');
 expect(isLynxBusbarLink(link,parts)).toBe(true);expect(isLynxBusbarLink(cable,parts)).toBe(false);
 const schematic={components:parts,wires:[link,cable],systemVoltage:12} as any;
 const list=generateShoppingList(schematic);expect(list.filter(i=>i.item==='Class-T fuse')[0]?.quantity).toBe(1);
 expect(generateWireLabels(schematic).join('\n')).not.toContain('ct → d');
});

it('repairs inherited overlaps in editable drafts without moving a fixed canvas',()=>{
 const parts=[c('a','fuse',{},100,100),c('b','shore-power',{},100,100)];
 const context=createRequirementContext({systemVoltage:12,prompt:'add an MPPT',existingDesign:{components:parts,wires:[]}});
 const candidate={components:structuredClone(parts),wires:[]};preserveInitialCustomEquipment(candidate,context);
 expect(candidate.components[1].y).toBeGreaterThan(100);
 const fixed=createRequirementContext({systemVoltage:12,components:parts});
 const canvas={components:structuredClone(parts),wires:[]};preserveInitialCustomEquipment(canvas,fixed);expect(canvas.components).toEqual(parts);
});

it('associates branded panel counts with panels rather than earlier battery quantities',()=>{
 for (const prompt of ['6 batteries and 24 each Jinko solar tiger Neo 580W panels','6 batteries, 24 each Jinko solar tiger Neo 580W panels']) {
  expect(extractDesignRequirements(prompt,48).aggregates).toContainEqual(expect.objectContaining({id:'aggregate.counted-solar-power',minimum:13920}));
 }
});
it('resolves collisions after repair restoration without moving preserved equipment or mutating best',()=>{
 const a=c('a','fuse',{},100,100),b=c('b','shore-power',{},500,100);
 const context=createRequirementContext({systemVoltage:12,prompt:'Move the parts',existingDesign:{components:[a,b],wires:[]}});
 const best={components:[a,b],wires:[],review:{issues:[{severity:'error',category:'electrical',message:'Repair B',componentIds:['b']}]}};
 const candidate={components:[{...a,x:500},{...b,x:100}],wires:[]};
 preserveInitialCustomEquipment(candidate,context);preserveRepairEquipment(candidate,best);
 expect(candidate.components.find(c=>c.id==='a')).toMatchObject({x:100,y:100});
 expect(candidate.components.find(c=>c.id==='b')?.y).toBeGreaterThan(100);
 expect(best.components).toEqual([a,b]);expect(b.y).toBe(100);
});
it('places restored custom hardware before resolving newly added collisions',()=>{
 const original=c('custom','custom',{width:100,height:100,terminals:[]},100,100);
 const ctx=createRequirementContext({systemVoltage:12,prompt:'Add a fuse',existingDesign:{components:[original],wires:[]}});
 const candidate={components:[c('f','fuse',{},100,100)],wires:[]};
 preserveInitialCustomEquipment(candidate,ctx);
 expect(candidate.components.find(c=>c.id==='custom')).toMatchObject({x:100,y:100});
 expect(candidate.components.find(c=>c.id==='f')?.y).toBeGreaterThan(100);
});
it('preserves custom feeds when a branch is added to the shared Class-T main bus',()=>{
 const parts=[c('custom','custom',{},100,100),c('ct','lynx-class-t-power-in',{},500,100),c('battery','battery',{},800,100)];
 const old=w('old','custom','out-positive','ct','main-positive');
 const added=w('new','battery','positive','ct','main-positive');
 const ctx=createRequirementContext({systemVoltage:12,prompt:'Add a battery connection',existingDesign:{components:parts,wires:[old]}});
 const candidate={components:structuredClone(parts),wires:[added]};preserveInitialCustomEquipment(candidate,ctx);
 expect(candidate.wires.map(w=>w.id)).toEqual(['new','old']);
});
it.each([
 'Replace my 100/50 MPPT with a 400W panel',
 'Use 2 MPPT controllers with a single 580W panel',
 'Use 2 each MPPT controllers with a single 580W panel',
])('does not use another device count or model suffix as a panel quantity: %s',prompt=>{
 expect(extractDesignRequirements(prompt,12).aggregates).not.toContainEqual(expect.objectContaining({id:'aggregate.counted-solar-power'}));
});
it('retains directly counted panel wattage without a brand clause',()=>{
 expect(extractDesignRequirements('Use 24 580W panels',48).aggregates).toContainEqual(expect.objectContaining({id:'aggregate.counted-solar-power',minimum:13920}));
});
