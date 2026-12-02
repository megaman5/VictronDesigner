import {it,expect} from 'vitest';
import {extractDesignRequirements,designRequirementsSchema,checkDesignRequirements} from '../../shared/design-requirements';
import {candidateDecision,wirePreflight} from '../../shared/ai-policy';
const c=(id:string,type:string,properties:Record<string,any>={})=>({id,type,name:id,x:200,y:200,properties});
it('treats numbered equipment-table rows as ordinals while retaining model and duty values',()=>{
 const prompt='1 MultiPlus-II 24/3000/70-50\n2 24 V + busbar, 600 A\n3 24 V - busbar, 600 A\n4 SmartShunt 500 A\n5 Battery switch 300 A\n6 Cerbo GX';
 const r=extractDesignRequirements(prompt,24);
 expect(r.equipment.length).toBeGreaterThan(2);
 expect(r.equipment.every(e=>e.quantity===1)).toBe(true);
 expect(r.constraints).toEqual([prompt]);
});
it('keeps real quantities and permits quantities after explicit list markers',()=>{
 for(const prompt of ['2 batteries and 3 solar panels','1 inverter\n2 batteries\n3 solar panels','1. 2 batteries\n2) 3 solar panels']){
  const r=extractDesignRequirements(prompt,12);
  expect(r.equipment.find(e=>e.type==='battery')?.quantity).toBe(2);
  expect(r.equipment.find(e=>e.type==='solar-panel')?.quantity).toBe(3);
 }
 expect(extractDesignRequirements('100/50 MPPT and 2012 inverter',12).equipment.map(e=>e.quantity)).toEqual([1,1]);
});
it('stops fixed-canvas solar-capacity retries but leaves the unmet requirement visible',()=>{
 const components=[c('pv','solar-panel',{watts:200})];
 const requirements=designRequirementsSchema.parse({dcVoltage:12,aggregates:[{id:'solar',type:'solar-panel',property:'watts',minimum:400}],fixedEquipment:components});
 const requirementCheck=checkDesignRequirements(requirements,components as any,[],12);
 expect(requirementCheck.complete).toBe(false);
 expect(wirePreflight(components,requirements).some(b=>b.kind==='missing-specification')).toBe(true);
 expect(candidateDecision({components,requirements,requirementCheck,review:{issues:[]}})).toMatchObject({stop:true,reason:'fixed-equipment-needs-review'});
 expect(candidateDecision({components,requirements:{...requirements,fixedEquipment:[]},requirementCheck,review:{issues:[]}}).stop).toBe(false);
});
it('stops a Wire anyway candidate with missing MPPT specifications despite repairable wires',()=>{
 const components=[c('b','battery'),c('f','fuse'),c('pv','solar-panel',{watts:300}),c('mppt','mppt',{amps:30})];
 const requirements=designRequirementsSchema.parse({dcVoltage:12,fixedEquipment:components});
 expect(candidateDecision({components,requirements,review:{issues:[{severity:'error',category:'electrical',message:'Unfused battery cable!'}]}})).toMatchObject({stop:true,reason:'fixed-equipment-needs-review'});
});
it('keeps Lynx fused-port protection available for wiring repair',()=>{
 const components=[c('b','battery'),c('lynx','lynx-distributor')];
 expect(wirePreflight(components)).toEqual([]);
 const requirements=designRequirementsSchema.parse({dcVoltage:12,fixedEquipment:components});
 expect(candidateDecision({components,requirements,review:{issues:[{severity:'error',category:'electrical',message:'Unfused battery cable!',componentIds:['b']}]}}).stop).toBe(false);
});
it('does not stop wiring-dependent bank capacity or connection repairs on a fixed canvas',()=>{
 const components=[c('b1','battery',{voltage:12,capacity:100}),c('b2','battery',{voltage:12,capacity:100}),c('f','fuse')];
 const requirements=designRequirementsSchema.parse({dcVoltage:12,aggregates:[{id:'capacity',type:'battery',property:'capacity',minimum:200}],fixedEquipment:components});
 expect(wirePreflight(components,requirements)).toEqual([]);
 expect(candidateDecision({components,requirements,requirementCheck:{issues:[{ruleId:'capacity',message:'Connect the bank'}]},review:{issues:[]}}).stop).toBe(false);
});
it('stops unmet fixed load-duty requirements even when sufficient parts exist',()=>{
 const components=[c('load','dc-load',{amps:5,voltage:12})];
 const requirements=designRequirementsSchema.parse({dcVoltage:12,fixedEquipment:components,equipment:[{id:'duty',type:'dc-load',quantity:1,minimumProperties:{amps:30}}]});
 expect(candidateDecision({components,requirements,review:{issues:[]}})).toMatchObject({stop:true,reason:'fixed-equipment-needs-review'});
});

it.each([
 ['  1 inverter\n  2 batteries\n  3 solar panels',['inverter','battery','solar-panel']],
 ['1 battery\n2 MPPT controllers\n3 AC panels',['battery','mppt','ac-panel']],
])('preserves indented and plural quantity rows: %s',(prompt,types)=>{
 const r=extractDesignRequirements(prompt,12);
 for(let i=0;i<types.length;i++)expect(r.equipment.find(e=>e.type===types[i])?.quantity).toBe(i+1);
});
