import { describe, expect, it } from 'vitest';
import {validateDesign} from '../../server/design-validator';
import { buildDesignReview } from '../../shared/design-review';
import { candidateDecision } from '../../shared/ai-policy';
import { checkDesignRequirements, extractDesignRequirements } from '../../shared/design-requirements';
import { createRequirementContext, annotateCandidate } from '../../server/ai/requirements';
import { buildIterationUserMessage, renderSchematicPng } from '../../server/ai/schematic-image';

const component = (id: string, type: string, properties = {}) => ({id,type,name:id,x:100,y:100,properties});
describe('December 7 layout and safety regressions', () => {
  it('does not inherit layout penalties or warnings in electrical review', () => {
    const result = buildDesignReview({components:[],wires:[],systemVoltage:12}, {valid:false,score:0,issues:[{severity:'error',category:'layout',message:'Components overlap'}]});
    expect(result).toMatchObject({score:100,valid:true,issues:[]});
  });
  it('does not emit layout warnings or change legacy electrical scoring when parts move', () => {
    const parts=[component('a','battery',{voltage:12}),component('b','battery',{voltage:12})];
    const crowded=validateDesign(parts as any,[],12);
    const spread=validateDesign(parts.map((c,i)=>({...c,x:2000*i+100,y:1500*i+100})) as any,[],12);
    expect(crowded.issues.some(i=>i.category==='layout')).toBe(false);
    expect(crowded.score).toBe(spread.score);
    expect(crowded.issues).toEqual(spread.issues);
  });
  it('keeps real electrical errors after removing layout penalties', () => {
    const result = buildDesignReview({components:[],wires:[],systemVoltage:12}, {valid:false,score:0,issues:[{severity:'error',category:'electrical',message:'Fuse bypassed'}]});
    expect(result.valid).toBe(false); expect(result.score).toBeLessThan(100);
  });
  it('renders identical equipment beyond the old canvas boundary without clipping', () => {
    const a = component('b','battery');
    const near=renderSchematicPng([a] as any,[]), far=renderSchematicPng([{...a,x:8000,y:5000}] as any,[]);
    expect(far.width).toBe(near.width); expect(far.height).toBe(near.height);
    expect(far.png.equals(near.png)).toBe(true);
  });
  it('includes a full overview and bounded readable crops for a sprawling design', () => {
    const msg=buildIterationUserMessage('Improve layout',{components:[component('a','battery'),{...component('b','battery'),x:8000,y:5000}],wires:[]},'gpt-5.5') as any[];
    expect(msg.filter(p=>p.type==='image_url').length).toBeGreaterThan(1);
    expect(msg.filter(p=>p.type==='image_url').length).toBeLessThanOrEqual(5);
  });
  it('allows correcting a fuse bypass before stopping for unrelated fixed missing specs', () => {
    const components=[component('f','fuse',{fuseRating:100}),component('m','mppt')];
    const requirements={...extractDesignRequirements('',12),fixedEquipment:components};
    const issue={severity:'error',category:'electrical',message:'"Fuse" is bypassed: current flows around it and it cannot protect the wire.',componentIds:['f']};
    expect(candidateDecision({components,requirements,review:{score:0,issues:[issue]}})).toMatchObject({stop:false,reason:'repairable-issues'});
    expect(candidateDecision({components,requirements,review:{score:100,issues:[]}})).toMatchObject({stop:true,reason:'fixed-equipment-needs-review'});
  });
  it('stops resizing fixed DC breakers but permits generated breaker repairs', () => {
    const c=component('b','dc-breaker',{amps:10});
    const issues=[{severity:'error',category:'electrical',message:'DC breaker "b" (10A) is undersized: 20A exceeds rating',componentIds:['b']}];
    expect(candidateDecision({components:[c],requirements:{fixedEquipment:[c]},review:{issues}}).stop).toBe(true);
    expect(candidateDecision({components:[c],review:{issues}}).stop).toBe(false);
  });
  it('requires actual custom transformer and RCBO hardware, not a breaker label', () => {
    const req=extractDesignRequirements('Shore power to a 4500W isolation transformer then an RCBO and an AC distribution panel',12);
    const check=checkDesignRequirements(req,[{...component('b','ac-breaker'),name:'RCBO (Post-Isolation Transformer)'},component('p','ac-panel')] as any,[],12);
    expect(check.issues.map(i=>i.message).join(' ')).toMatch(/isolation transformer/);
    expect(check.issues.map(i=>i.message).join(' ')).toMatch(/RCBO/);
    const full=checkDesignRequirements(req,[{...component('t','custom'),name:'Isolation Transformer'},{...component('r','custom'),name:'RCBO'},component('p','ac-panel')] as any,[],12);
    expect(full.issues).toEqual([]); expect(full.status).toBe('needs-review');
  });
  it('does not reuse one custom component for transformer and RCBO requirements', () => {
    const req=extractDesignRequirements('An isolation transformer and RCBO',12);
    const combined={...component('combo','custom'),name:'RCBO (Post-Isolation Transformer)'};
    const result=checkDesignRequirements(req,[combined] as any,[],12);
    expect(result.issues.some(i=>i.message.includes('found 0'))).toBe(true);
    // The dedicated transformer is matched first even when the combined label
    // appears earlier in the array.
    expect(checkDesignRequirements(req,[combined,{...component('t','custom'),name:'Isolation Transformer'}] as any,[],12).issues).toEqual([]);
  });
  it('allows repeated references to the same manual hardware role', () => {
    const req=extractDesignRequirements('An isolation transformer followed by an RCBO. Connect the isolation transformer output.',12);
    const parts=[{...component('t','custom'),name:'Isolation Transformer'},{...component('r','custom'),name:'RCBO'}];
    expect(checkDesignRequirements(req,parts as any,[],12).issues).toEqual([]);
  });
  it('requires the explicitly requested number of manual devices', () => {
    const req=extractDesignRequirements('An isolation transformer and 2 RCBOs',12);
    const parts=[{...component('t','custom'),name:'Isolation Transformer'},{...component('r','custom'),name:'RCBO'}];
    expect(checkDesignRequirements(req,parts as any,[],12).issues.map(i=>i.message)).toContain('Requires 2 RCBO; found 1 meeting the requested specifications.');
    const context=createRequirementContext({prompt:'An isolation transformer and 2 RCBOs',requirements:extractDesignRequirements('An isolation transformer and RCBO',12)});
    expect(context.requirements.equipment.find(e=>e.name==='RCBO')?.quantity).toBe(2);
  });
  it('stops for missing unsupported hardware without paying for placeholder repairs', () => {
    const requirements=extractDesignRequirements('An isolation transformer and RCBO',12);
    const requirementCheck=checkDesignRequirements(requirements,[],[],12);
    const review=buildDesignReview({components:[],wires:[],systemVoltage:12,requirements},{valid:true,score:100,issues:[]});
    expect(candidateDecision({components:[],requirements,requirementCheck,review})).toMatchObject({stop:true,reason:'unsupported-calculations'});
  });
  it('keeps non-electrical manual requirements out of electrical outcome counts', () => {
    const context=createRequirementContext({prompt:'Add mounting',systemVoltage:12});
    const candidate=annotateCandidate({components:[],wires:[],validation:{score:100,issues:[]}},context);
    expect(candidate.runStatus).toMatchObject({electricalCheck:'passed',requirementsCheck:'needs-review',outcome:'needs-review'});
    expect(candidate.review.issues.some((i:any)=>i.ruleId==='requirement.manual-review')).toBe(true);
  });
  it('honors exclusions and closes stale checklist omissions for explicitly requested hardware', () => {
    expect(extractDesignRequirements('No isolation transformer or RCBO',12).equipment).toEqual([]);
    const context=createRequirementContext({prompt:'Add an isolation transformer and RCBO',requirements:extractDesignRequirements('',12)});
    expect(context.requirements.equipment.map(e=>e.name)).toEqual(expect.arrayContaining(['isolation transformer','RCBO']));
  });
});
