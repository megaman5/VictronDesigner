import {expect,it} from 'vitest';
import {extractDesignRequirements,checkDesignRequirements,requestedDCVoltage} from '../../shared/design-requirements';
import {createRequirementContext,annotateCandidate,preserveRepairEquipment} from '../../server/ai/requirements';
import {wirePreflight,candidateDecision,classifyAIIssue} from '../../shared/ai-policy';
import {analyzeElectricalDesign} from '../../shared/electrical-analysis';
const part=(id:string,type:string,properties:any={})=>({id,type,name:id,x:100,y:100,properties});
const kit='Victron MultiPlus-II 48V/3000VA/35A-32/230V Inverter Charger\nGX Touch 50 Wall Mount\nGX Touch 50\nCerbo GX MK2\n6x 405W Monocrystalline Solar PV Modules';
it('infers a new kit main voltage, keeps exact inverter VA and excludes the display mount',()=>{
 const ctx=createRequirementContext({prompt:kit,systemVoltage:12});
 expect(ctx.inputSnapshot.systemVoltage).toBe(48);
 expect(ctx.requirements.equipment.filter(e=>e.type==='gx-touch')).toHaveLength(1);
 expect(ctx.requirements.equipment.find(e=>e.type==='multiplus')).toMatchObject({exactProperties:{voltage:48,powerRating:3000}});
 expect(ctx.requirements.aggregates).toContainEqual(expect.objectContaining({minimum:2430}));
 const wrong=[part('inv','multiplus',{voltage:12,powerRating:2400})];
 expect(checkDesignRequirements(ctx.requirements,wrong,[],48).issues).toContainEqual(expect.objectContaining({componentIds:['inv']}));
});
it('reports an existing project conflict before AI and never silently relabels its batteries',()=>{
 const body={prompt:kit,systemVoltage:12,existingDesign:{components:[part('b','battery',{voltage:12})],wires:[]}};
 expect(()=>createRequirementContext(body)).toThrow(/48V.*12V|12V.*48V/);
 expect(body.systemVoltage).toBe(12);expect(body.existingDesign.components[0].properties.voltage).toBe(12);
});
it('permits a generated incorrect rating to be corrected to the explicit kit contract',()=>{
 const ctx=createRequirementContext({prompt:kit,systemVoltage:48});
 const best=annotateCandidate({components:[part('inv','multiplus',{voltage:12,powerRating:2400})],wires:[],validation:{score:0,issues:[]}},ctx);
 const proposed={components:[part('inv','multiplus',{voltage:48,powerRating:3000})],wires:[]};
 preserveRepairEquipment(proposed,best);
 expect(proposed.components[0].properties).toMatchObject({voltage:48,powerRating:3000});
 const fixed={components:[part('inv','multiplus',{voltage:48,powerRating:3000})],wires:[]};
 preserveRepairEquipment(fixed,best,best.components);expect(fixed.components[0].properties.voltage).toBe(12);
});
it('never treats auxiliary voltages, excluded models or conflicting model voltages as a main kit voltage',()=>{
 expect(requestedDCVoltage('Add a 12V starter battery charged by an Orion')).toBeUndefined();
 expect(requestedDCVoltage('without MultiPlus-II 48V/3000VA')).toBeUndefined();
 expect(requestedDCVoltage('MultiPlus-II 12V/3000VA and MultiPlus-II 48V/3000VA')).toBeUndefined();
 expect(requestedDCVoltage('24V system with MultiPlus-II 48V/3000VA')).toBe(24);
 expect(extractDesignRequirements('without GX Touch 50 Wall Mount or 6x 405W solar PV modules',48).aggregates).toEqual([]);
});
it('retains genuine rating and fuse requirements rather than inventing specifications',()=>{
 const r=extractDesignRequirements(kit,48);
 const equipment=r.equipment.filter(e=>e.type==='multiplus');
 for (const properties of [{voltage:48,powerRating:2400},{voltage:96,powerRating:3000},{voltage:48,powerRating:5000}]) {
  expect(checkDesignRequirements({...r,equipment},[part('inv','multiplus',properties)],[],48).complete).toBe(false);
 }
 expect(equipment[0].exactProperties).not.toHaveProperty('fuseRating');
});
it('preflights absent AC demand on a fixed distribution canvas without blocking rated inverter-only drafts',()=>{
 const components=[part('inv','multiplus',{voltage:24,powerRating:3000}),part('ac','ac-panel')];
 const ctx=createRequirementContext({components,systemVoltage:24});
 expect(wirePreflight(components,ctx.requirements)).toContainEqual(expect.objectContaining({field:'watts',componentIds:['ac']}));
 expect(candidateDecision({components,requirements:ctx.requirements,review:{issues:[]}})).toMatchObject({stop:true,reason:'fixed-equipment-needs-review'});
 expect(wirePreflight(components.slice(0,1),ctx.requirements)).toEqual([]);
 expect(wirePreflight([...components,part('load','ac-load',{watts:500,acVoltage:230})],ctx.requirements)).toEqual([]);
});
it('requires an appropriate converter ratio instead of accepting any Orion',()=>{
 const base=[part('inv','multiplus',{voltage:24,powerRating:3000})];
 const r=extractDesignRequirements('',12);
 expect(wirePreflight([...base,part('orion','orion-dc-dc',{inputVoltage:24,outputVoltage:12})],r)).toContainEqual(expect.objectContaining({field:'voltage'}));
 expect(wirePreflight([...base,part('orion','orion-dc-dc',{inputVoltage:12,outputVoltage:24})],r)).toEqual([]);
 expect(wirePreflight([...base,{...part('orion','orion-dc-dc'),name:'Orion 12/24-30'}],r)).toEqual([]);
});
it('distinguishes absent load specifications from an existing load that needs wiring',()=>{
 const inv=part('inv','multiplus',{voltage:12,powerRating:3000}),ac=part('ac','ac-panel');
 const wires=[{id:'ac-out',fromComponentId:'inv',fromTerminal:'ac-out-hot',toComponentId:'ac',toTerminal:'main-in-hot',gauge:'10 AWG',length:3}];
 const missing=analyzeElectricalDesign({components:[inv,ac],wires,systemVoltage:12}).components.inv;
 expect(missing.status).not.toBe('known');
 expect(classifyAIIssue({category:'unresolved',message:missing.reason})).toBe('missing-specification');
 const unwired=analyzeElectricalDesign({components:[inv,ac,part('load','ac-load',{watts:500,acVoltage:230})],wires,systemVoltage:12}).components.inv;
 expect(classifyAIIssue({category:'unresolved',message:unwired.reason})).toBe('repairable-wiring');
});

it('repairs only a newly generated single kit battery, retaining its energy and supplied hardware',()=>{
 const generated=part('battery','battery',{voltage:12,capacity:400});
 const ctx=createRequirementContext({prompt:kit,systemVoltage:48});
 const best=annotateCandidate({components:[generated],wires:[],validation:{score:0,issues:[]}},ctx);
 const proposal=()=>({components:[part('battery','battery',{voltage:48,capacity:100})],wires:[]});
 const corrected=proposal();preserveRepairEquipment(corrected,best,[],false,ctx);
 expect(corrected.components[0].properties).toEqual({voltage:48,capacity:100});
 const manual=createRequirementContext({prompt:kit,systemVoltage:48,existingDesign:{components:[generated],wires:[]}});
 const retained=proposal();preserveRepairEquipment(retained,best,[],false,manual);
 expect(retained.components[0].properties).toEqual({voltage:12,capacity:400});
 const weaker=proposal();weaker.components[0].properties.capacity=50;preserveRepairEquipment(weaker,best,[],false,ctx);
 expect(weaker.components[0].properties.capacity*weaker.components[0].properties.voltage).toBeGreaterThanOrEqual(4800);
});

it('requires only the replacement inverter and lets the project setting clear an upgrade conflict',()=>{
 const sameVoltage='Replace the MultiPlus-II 48V/5000VA with a MultiPlus-II 48V/3000VA';
 const r=extractDesignRequirements(sameVoltage,48);
 expect(r.equipment.filter(e=>e.exactProperties).map(e=>e.exactProperties)).toEqual([{voltage:48,powerRating:3000}]);
 expect(checkDesignRequirements(r,[part('inv','multiplus',{voltage:48,powerRating:3000})],[],48).complete).toBe(true);
 const prompt='Upgrade to 48V: replace my MultiPlus 12/3000/120 with a MultiPlus-II 48/5000/70';
 const existingDesign={components:[part('inv','multiplus',{voltage:12,powerRating:3000})],wires:[]};
 expect(()=>createRequirementContext({prompt,systemVoltage:12,existingDesign})).toThrow(/48V.*12V/);
 expect(createRequirementContext({prompt,systemVoltage:48,existingDesign}).requirements.equipment.filter(e=>e.exactProperties).map(e=>e.exactProperties)).toEqual([{voltage:48,powerRating:5000}]);
 expect(createRequirementContext({prompt,systemVoltage:12}).inputSnapshot.systemVoltage).toBe(48);
});

it('does not trade away a requested Ah minimum when correcting a generated kit battery',()=>{
 const ctx=createRequirementContext({prompt:kit+'\n400Ah battery bank',systemVoltage:48});
 const best=annotateCandidate({components:[part('b','battery',{voltage:12,capacity:400})],wires:[],validation:{score:0,issues:[]}},ctx);
 const proposal={components:[part('b','battery',{voltage:48,capacity:100})],wires:[]};
 preserveRepairEquipment(proposal,best,[],false,ctx);
 expect(proposal.components[0].properties).toEqual({voltage:12,capacity:400});
});

it.each([
 'Change my MultiPlus-II 12V/3000VA to a MultiPlus-II 48V/5000VA',
 'Upgrade from a MultiPlus-II 12V/3000VA to a MultiPlus-II 48V/5000VA',
])('excludes the source inverter in a change or upgrade request: %s',prompt=>{
 const existingDesign={components:[part('old','multiplus',{voltage:12,powerRating:3000})],wires:[]};
 const ctx=createRequirementContext({prompt,systemVoltage:48,existingDesign});
 expect(ctx.requirements.equipment.filter(e=>e.exactProperties).map(e=>e.exactProperties)).toEqual([{voltage:48,powerRating:5000}]);
 expect(checkDesignRequirements(ctx.requirements,[part('new','multiplus',{voltage:48,powerRating:5000})],[],48).complete).toBe(true);
});
