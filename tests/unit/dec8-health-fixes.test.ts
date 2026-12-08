import { describe, expect, it } from 'vitest';
import {validateDesign} from '../../server/design-validator';
import {candidateDecision} from '../../shared/ai-policy';
import {createRequirementContext} from '../../server/ai/requirements';
import {aiRequestOutcome} from '../../shared/ai-request-outcome';
const c=(id:string,type:string,properties:any={})=>({id,type,name:id,x:100,y:100,properties});
describe('December 8 production regressions',()=>{
 it('does not turn unresolved battery demand into a 30A fuse recommendation',()=>{
  const parts=[c('b','battery',{voltage:24,capacity:330}),c('p','lynx-power-in',{voltage:24}),c('q','quattro',{voltage:24,powerRating:8000})];
  const wires=[{id:'bp',fromComponentId:'b',fromTerminal:'positive',toComponentId:'p',toTerminal:'pos-1',polarity:'positive',gauge:'4/0 AWG',length:5}];
  const result=validateDesign(parts as any,wires as any,24);
  const issue=result.issues.find(i=>i.message.includes('Unfused battery'))!;
  expect(issue).toBeDefined();expect(issue.suggestion).not.toMatch(/\b\d+A\b|suits this circuit/);
 });
 it('repairs an AC ground gauge before stopping for missing fixed AC load specifications',()=>{
  const parts=[c('m','multiplus',{voltage:12,powerRating:3000}),c('p','ac-panel')];
  const requirements=createRequirementContext({components:parts,systemVoltage:12}).requirements;
  const issue={severity:'error',category:'wire-sizing',wireId:'ground',message:'Ground wire gauge (6 AWG) should match hot/neutral wire gauge (4 AWG) per NEC/ABYC',componentIds:['m','p']};
  expect(candidateDecision({components:parts,requirements,review:{issues:[issue]}})).toMatchObject({stop:false,reason:'repairable-issues'});
  expect(candidateDecision({components:parts,requirements,review:{issues:[]}})).toMatchObject({stop:true,reason:'fixed-equipment-needs-review'});
 });
 it.each(['kan je in mijn claude project kijken?','Can you look at my Claude project?','Open my ChatGPT project','Could you access my Gemini project?','Can you access my Claude project, but do not change anything?','kan je niet in mijn claude project kijken?'])(
  'clarifies unavailable external project access before changing the design: %s',prompt=>{
   const body={prompt,existingDesign:{components:[c('b','battery',{voltage:12})],wires:[]}};
   const original=JSON.stringify(body);
   expect(()=>createRequirementContext(body)).toThrow(/cannot access.*paste|cannot open.*paste/i);
   expect(JSON.stringify(body)).toBe(original);
  });
 it.each(["Don't open my Claude project; move the inverter to the right","I don't want you to open my claude project, just add a fuse",'Read my Claude project details pasted below and add a 120W fridge. Battery: 12V 200Ah.','I read my ChatGPT chat and it recommended a 3000VA MultiPlus with 200Ah lithium. Design it.','Read the Gemini conversation summary below: 24V system, 3kVA inverter','Check the claude project notes I pasted: add a 100A fuse',"Check the Claude project notes I've pasted below: 12V 200Ah battery, 120W fridge. Add a fuse.",'Read my Claude project (pasted below): 24V battery, 3kVA inverter. Design it.',"Read my Gemini project notes we’ve provided below: 12V battery",'Read my ChatGPT project details I have copied below: 12V battery','Move the inverter to the right','Review the wiring on this canvas','Design a solar system for my Claude project documentation','Use the pasted Claude project details below to add a 120W fridge'])('keeps ordinary local design requests working: %s',prompt=>{
  expect(()=>createRequirementContext({prompt,systemVoltage:12})).not.toThrow();
 });
 it('accepts an attached project screenshot while still validating the image',()=>{
  const prompt='Read the ChatGPT conversation in this screenshot';
  expect(createRequirementContext({prompt,referenceImage:'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='}).referenceImage).not.toBeNull();
  expect(()=>createRequirementContext({prompt,referenceImage:'invalid'})).toThrow(/picture must be/);
 });
 it('classifies clarification without provider calls as blocked rather than a provider failure',()=>{
  expect(aiRequestOutcome({success:false,errorMessage:'Please paste the design',response:{stopReason:'clarification-required'}})).toBe('blocked');
 });
});
