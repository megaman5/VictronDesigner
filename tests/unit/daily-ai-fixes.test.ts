import { describe, it, expect } from 'vitest';
import { extractDesignRequirements, checkDesignRequirements, designRequirementsSchema } from '../../shared/design-requirements';
import { createRequirementContext, annotateCandidate, preserveRepairEquipment, preserveInitialCustomEquipment, candidateSucceeded } from '../../server/ai/requirements';
import { dcVoltageIssues } from '../../shared/dc-voltage-domains';
import { dataConnectionIssues, dataConnectionError } from '../../shared/data-connections';
import { buildDesignReview } from '../../shared/design-review';
import { DesignValidator } from '../../server/design-validator';
import { normalizeAIDesign } from '../../server/ai-design-normalizer';
import { formatWireGauge } from '../../shared/wire-calculator';
import { analyzeElectricalDesign } from '../../shared/electrical-analysis';
import { candidateDecision } from '../../shared/ai-policy';
const c = (id: string, type: string, properties: any = {}) => ({id,type,name:id,x:200,y:200,properties});
const w = (id:string, a:string, at:string, b:string, bt:string, polarity='positive') => ({id,fromComponentId:a,fromTerminal:at,toComponentId:b,toTerminal:bt,polarity,gauge:'10 AWG',length:3});

describe('daily health-check regressions', () => {
  it('extracts main voltage without mistaking auxiliary loads or model numbers for it', () => {
    expect(createRequirementContext({prompt:'48V LiFePO4 battery bank with a 12V pump',systemVoltage:12}).inputSnapshot.systemVoltage).toBe(48);
    expect(createRequirementContext({prompt:'24V pump from a 48/24 converter',systemVoltage:48}).inputSnapshot.systemVoltage).toBe(48);
    expect(extractDesignRequirements('100/50 MPPT and 2012 inverter',12).equipment.map(e=>e.quantity)).toEqual([1,1]);
    expect(extractDesignRequirements('battery; exclude all wires, solar panels and inverter',12)).toMatchObject({mode:'layout',equipment:[{type:'battery'}]});
  });
  it('does not require load duties that the prompt excludes', () => {
    for(const exclusion of ['without a','no','exclude a','not a']) {
      expect(extractDesignRequirements(`24V battery ${exclusion} 300A thruster`,24).equipment.some(e=>e.name==='thruster')).toBe(false);
    }
    expect(extractDesignRequirements('24V battery without inverter but with a 300A thruster',24).equipment).toContainEqual(expect.objectContaining({name:'thruster',minimumProperties:{amps:300}}));
  });
  it('requires separate Cerbo input pairs for distinct tank senders', () => {
    const cerbo=c('cerbo','cerbo'),otherCerbo=c('other-cerbo','cerbo'),a=c('sender-a','tank-sender'),b=c('sender-b','tank-sender');
    const pair=(sender:string,gx:string,input:number)=>[w(`${sender}-s`,sender,'signal',gx,`tank-${input}`),w(`${sender}-r`,sender,'return',gx,`tank-return-${input}`)];
    const components=[cerbo,otherCerbo,a,b];
    const shared=dataConnectionIssues(components,[...pair(a.id,cerbo.id,1),...pair(b.id,cerbo.id,1)]);
    expect(shared).toContainEqual(expect.objectContaining({severity:'error',componentIds:expect.arrayContaining([a.id,b.id,cerbo.id]),message:expect.stringMatching(/multiple.*senders/i)}));
    expect(dataConnectionIssues(components,[...pair(a.id,cerbo.id,1),...pair(b.id,cerbo.id,2)])).toEqual([]);
    expect(dataConnectionIssues(components,[...pair(a.id,cerbo.id,1),...pair(b.id,otherCerbo.id,1)])).toEqual([]);
    expect(dataConnectionIssues([cerbo,a],[...pair(a.id,cerbo.id,1),...pair(a.id,cerbo.id,1)])).toEqual([]);
  });
  it('refuses a relabeled battery bank and preserves a requested motor duty', () => {
    const requirements = extractDesignRequirements('48V battery bank with 300A thruster',12);
    const result = checkDesignRequirements(requirements,[c('battery','battery',{voltage:12,capacity:100}),c('thruster','dc-load',{voltage:48,amps:30})],[],48);
    expect(result.issues.map(i=>i.ruleId)).toContain('requirement.bank-voltage');
    expect(result.issues.some(i=>i.message.includes('thruster'))).toBe(true);
  });
  it('keeps converter sides separate and traces voltage through passive hardware', () => {
    const components=[c('house','battery',{voltage:48}),c('converter','orion-dc-dc',{inputVoltage:48,outputVoltage:24}),c('fuse','fuse'),c('bus','busbar-positive'),c('pump','dc-load',{voltage:24,watts:240})];
    const wires=[w('in','house','positive','converter','input-positive'),w('out','converter','output-positive','fuse','in'),w('f','fuse','out','bus','pos-1'),w('load','bus','pos-2','pump','positive')];
    expect(dcVoltageIssues(components,wires)).toEqual([]);
    expect(dcVoltageIssues(components.map(x=>x.id==='pump'?{...x,properties:{voltage:12}}:x),wires)).toHaveLength(1);
  });
  it('counts series strings once, and excludes auxiliary voltage banks', () => {
    const requirements=designRequirementsSchema.parse({dcVoltage:24,aggregates:[{id:'capacity',type:'battery',property:'capacity',minimum:200}]});
    const components=[c('a','battery',{voltage:12,capacity:200}),c('b','battery',{voltage:12,capacity:200}),c('aux','battery',{voltage:12,capacity:50})];
    const wires=[w('series','a','positive','b','negative')];
    expect(checkDesignRequirements(requirements,components,wires,24).complete).toBe(true);
    requirements.aggregates![0].minimum=300;
    expect(checkDesignRequirements(requirements,components,wires,24).complete).toBe(false);
  });
  it('preserves affected load ratings and custom connections during automatic repair', () => {
    const load=c('motor','dc-load',{voltage:24,watts:8000,amps:400});
    const custom=c('regulator','custom',{voltage:24});
    const original=w('custom-wire','regulator','out-positive','motor','positive');
    const candidate:any={components:[{...load,properties:{voltage:12,watts:80}}],wires:[]};
    preserveRepairEquipment(candidate,{components:[load,custom],wires:[original],review:{issues:[{severity:'error',category:'electrical',message:'wiring',componentIds:['motor','regulator']}]}});
    expect(candidate.components.find((x:any)=>x.id==='motor').properties).toEqual(load.properties);
    expect(candidate.components).toContainEqual(custom);
    expect(candidate.wires).toContainEqual(original);
  });
  it('uses the largest declared motor duty and preserves actual metric labels', () => {
    const components=[c('b','battery',{voltage:24}),c('motor','dc-load',{voltage:24,watts:240,amps:20,peakAmps:100})];
    const wires=[w('p','b','positive','motor','positive'),w('n','b','negative','motor','negative','negative')];
    expect(analyzeElectricalDesign({components,wires,systemVoltage:24}).components.motor.currentA).toBe(100);
    expect(formatWireGauge('6 mm²','metric')).toBe('6 mm²');
    expect(formatWireGauge('10 AWG','metric')).toBe('5.26 mm²');
  });
  it('reports runtime as information without asking the AI to reduce peak duty', () => {
    const result=new DesignValidator([c('b','battery',{voltage:24,capacity:100}),c('motor','dc-load',{voltage:24,watts:8000})],[],24).validate();
    expect(result.issues.filter(i=>/hours at declared/.test(i.message))).toMatchObject([{severity:'info'}]);
    expect(result.issues.some(i=>/exceed usable battery/.test(i.message))).toBe(false);
  });
  it('does not treat unsupported current estimates or inconsistent scores as verified', () => {
    const review=buildDesignReview({components:[],wires:[],systemVoltage:12},{score:100,valid:false,issues:[{severity:'error',category:'wire-sizing',message:'Wire insufficient for 998A',wireId:'unknown'}]});
    expect(review.issues[0]).toMatchObject({severity:'warning',category:'unresolved'});
    expect(review.score).toBeLessThan(100);
    expect(candidateSucceeded({runStatus:{outcome:'checked-draft'}},'run-deadline')).toBe(false);
  });
  it('does not let drawing overlap block otherwise checked electrical results', () => {
    const context=createRequirementContext({prompt:'battery',systemVoltage:24});
    const candidate=annotateCandidate({components:[c('b','battery',{voltage:24})],wires:[],validation:{score:100,issues:[{severity:'error',category:'layout',message:'Overlapping components'}]}},context);
    expect(candidate.runStatus).toMatchObject({layoutCheck:'passed',outcome:'checked-draft'});
    expect(candidateSucceeded(candidate)).toBe(true);
  });
  it('marks layout-only drafts as electrically unchecked and removes generated wiring', () => {
    const context=createRequirementContext({prompt:'Layout-only battery without wiring',systemVoltage:24});
    const result=annotateCandidate({components:[c('b','battery',{voltage:24})],wires:[w('wire','a','positive','b','positive')],validation:{score:0,valid:false,issues:[{severity:'error',category:'electrical',message:'missing wires'}]}},context);
    expect(result.runStatus.electricalCheck).toBe('not-checked');
    expect(result.wires).toEqual([]);
    expect(result.review.issues).toEqual([]);
  });
  it('requires explicit monitoring links and leaves remote control approval for review', () => {
    const requirements=extractDesignRequirements('Cerbo GX monitoring MultiPlus and SmartShunt, with remote on/off control',24);
    const result=checkDesignRequirements(requirements,[c('cerbo','cerbo'),c('inv','multiplus'),c('sh','smartshunt')],[],24);
    expect(result.issues.map(i=>i.ruleId)).toContain('interface.inverter-monitoring');
    expect(result.complete).toBe(false);
    expect(result.uncheckedConstraints?.join(' ')).toContain('manufacturer-specific');
  });
  it('requires real display and sensor circuits instead of names or properties', () => {
    const cerbo=c('cerbo','cerbo'),touch=c('touch','gx-touch'),tank=c('tank','tank-sender',{sensorType:'resistive'});
    expect(dataConnectionError(tank,'signal',cerbo,'power-positive')).toContain('power');
    expect(dataConnectionIssues([cerbo,touch,tank],[])).toHaveLength(4);
    const wires=[w('h','touch','hdmi','cerbo','hdmi','ground'),w('u','touch','usb','cerbo','usb','ground'),w('s','tank','signal','cerbo','tank-1','ground'),w('r','tank','return','cerbo','tank-return-1','ground')];
    expect(dataConnectionIssues([cerbo,touch,tank],wires)).toEqual([]);
    wires[3].toTerminal='tank-return-2';
    expect(dataConnectionIssues([cerbo,touch,tank],wires)).toHaveLength(1);
  });
  it('identifies actual bypass wires and does not count the Lynx bus as fused', () => {
    const components=[c('b','battery',{voltage:12}),c('f','fuse',{fuseRating:100}),c('bus','busbar-positive')];
    const wires=[w('in','b','positive','f','in'),w('out','f','out','bus','pos-1'),w('bypass','b','positive','bus','pos-2')];
    const result=new DesignValidator(components,wires,12).validate();
    expect(result.issues.find(i=>i.message.includes('is bypassed'))?.wireIds).toContain('bypass');
    expect(result.issues.some(i=>i.message.includes('Unfused battery'))).toBe(true);
    const lynx=new DesignValidator([components[0],c('lynx','lynx-distributor')],[w('unfused','b','positive','lynx','main-positive')],12).validate();
    expect(lynx.issues.some(i=>i.message.includes('Unfused battery'))).toBe(true);
  });
  it('keeps unknown custom terminals and metric cable sizing', () => {
    const components=[c('b','battery',{voltage:12}),c('load','dc-load',{voltage:12,watts:120}),c('custom','custom')];
    const original=w('custom','custom','manufacturer-terminal','load','positive');
    const result=normalizeAIDesign(components,[w('p','b','positive','load','positive'),w('n','b','negative','load','negative','negative'),original],12,{existingWires:[],wireUnits:'metric'});
    expect(result.wires.find(x=>x.id==='custom')?.fromTerminal).toBe('manufacturer-terminal');
    const supported=normalizeAIDesign(components.slice(0,2),[w('p','b','positive','load','positive'),w('n','b','negative','load','negative','negative')],12,{existingWires:[],wireUnits:'metric'});
    expect(supported.wires.every(x=>x.gauge?.includes('mm²'))).toBe(true);
  });
  it('stops attempts to change fixed equipment ratings', () => {
    expect(candidateDecision({requirements:{fixedEquipment:[{id:'load'}]},review:{issues:[{severity:'error',category:'electrical',message:'Fuse undersized',componentIds:['load']}]}})).toMatchObject({stop:true,reason:'fixed-equipment-needs-review'});
  });
  it('uses peak duty on converter-fed cables and detects Quattro voltage mismatches', () => {
    const components=[c('converter','orion-dc-dc',{inputVoltage:48,outputVoltage:24,amps:120}),c('motor','dc-load',{voltage:24,watts:240,peakAmps:100})];
    const wires=[w('out','converter','output-positive','motor','positive'),w('return','motor','negative','converter','output-negative','negative')];
    const analysis=analyzeElectricalDesign({components,wires,systemVoltage:48});
    expect(analysis.wires.out.currentA).toBe(100);
    expect(analysis.wires.out.issues.length).toBeGreaterThan(0);
    expect(dcVoltageIssues([c('b','battery',{voltage:48}),c('q','quattro',{voltage:12})],[w('p','b','positive','q','dc-positive')])).toHaveLength(1);
  });
  it('repairs generated fuse ratings and increases capacity without reducing duty or changing fixed equipment', () => {
    const components=[c('f','fuse',{fuseRating:50}),c('b','battery',{voltage:24,capacity:100})];
    const best={components,review:{issues:[{severity:'error',category:'electrical',message:'Fuse undersized',componentIds:['f']} ]},requirementCheck:{issues:[{componentIds:['b']}]}};
    const candidate:any={components:[c('f','fuse',{fuseRating:150}),c('b','battery',{voltage:12,capacity:200})]};
    preserveRepairEquipment(candidate,best);
    expect(candidate.components[0].properties.fuseRating).toBe(150);
    expect(candidate.components[1].properties).toMatchObject({voltage:24,capacity:200});
    preserveRepairEquipment(candidate,best,[components[0]]);
    expect(candidate.components[0].properties.fuseRating).toBe(50);
  });
  it('keeps project voltage on edits and ignores starter/charger voltages on new requests', () => {
    expect(createRequirementContext({prompt:'Add a 12V starter battery charged by an Orion',systemVoltage:24,existingDesign:{components:[],wires:[]}}).inputSnapshot.systemVoltage).toBe(24);
    expect(createRequirementContext({prompt:'12V battery charger on my 24V system',systemVoltage:12}).inputSnapshot.systemVoltage).toBe(24);
    expect(createRequirementContext({prompt:'Add a 12V starter battery charged by an Orion',systemVoltage:24}).inputSnapshot.systemVoltage).toBe(24);
  });
  it('lets AI Wire follow a saved layout draft and keeps existing wired edits electrical', () => {
    const components=[c('b','battery',{voltage:24}),c('load','dc-load',{voltage:24,watts:240})];
    const wires=[w('p','b','positive','load','positive')];
    for (const body of [{components,wires},{existingDesign:{components,wires}}]) {
      const context=createRequirementContext({...body,systemVoltage:24,requirements:{dcVoltage:24,mode:'layout'}});
      const result=annotateCandidate({components,wires:[...wires],validation:{score:100,issues:[]}},context);
      expect(result.wires).toHaveLength(1);
      expect(result.requirements.mode).toBe('electrical');
    }
    expect(extractDesignRequirements('Move the inverter closer, no wiring changes',24).mode).toBe('electrical');
  });
  it('allows compatible BMV and custom data ports without unknown-gauge warnings', () => {
    const cerbo=c('cerbo','cerbo'),bmv=c('bmv','bmv'),custom=c('custom','custom',{terminals:[{id:'ve-direct',type:'data',x:8,y:20,label:'VE.Direct',orientation:'left',color:'gray'}]});
    expect(dataConnectionError(bmv,'data',cerbo,'ve-direct')).toBeUndefined();
    expect(dataConnectionError(custom,'ve-direct',cerbo,'ve-direct')).toBeUndefined();
    expect(dataConnectionError(c('custom-other','custom',{terminals:[{id:'terminal-1',type:'data'}]}),'terminal-1',cerbo,'ve-direct')).toBeUndefined();
    const cable={...w('data','bmv','data','cerbo','ve-direct','ground'),gauge:'Data cable'};
    const result=new DesignValidator([bmv,cerbo],[cable],24).validate();
    expect(result.issues.some(i=>i.message.includes('unknown gauge'))).toBe(false);
  });
  it('retries wiring-dependent fixed-component voltage errors and accepts equivalent load ratings', () => {
    expect(candidateDecision({requirements:{fixedEquipment:[{id:'load'}]},review:{issues:[{severity:'error',category:'electrical',message:'DC voltage mismatch on a connected circuit',componentIds:['load']}]}}).stop).toBe(false);
    const requirements=extractDesignRequirements('300A thruster',12);
    expect(checkDesignRequirements(requirements,[c('thruster','dc-load',{watts:3600,voltage:12})],[],12).complete).toBe(true);
    expect(checkDesignRequirements(requirements,[c('thruster','dc-load',{watts:360,voltage:12})],[],12).issues[0].componentIds).toEqual(['thruster']);
  });
  it('preserves custom equipment on the first edit, but permits explicit removal', () => {
    const custom=c('regulator','custom'),load=c('load','dc-load',{watts:120,voltage:12}),wire=w('custom-wire','regulator','out-positive','load','positive');
    const context=createRequirementContext({prompt:'Fix the system wiring',systemVoltage:12,existingDesign:{components:[custom,load],wires:[wire]}});
    const candidate={components:[load],wires:[]};
    preserveInitialCustomEquipment(candidate,context);
    expect(candidate.components).toContainEqual(custom);
    expect(candidate.wires).toContainEqual(wire);
    const removal=createRequirementContext({prompt:'Remove regulator',systemVoltage:12,existingDesign:{components:[custom,load],wires:[wire]}});
    const removed={components:[load],wires:[]};
    preserveInitialCustomEquipment(removed,removal);
    expect(removed.components).toEqual([load]);
    expect(removed.wires).toEqual([]);
  });
  it('permits requested custom placement, rewiring and disconnects while preserving hardware', () => {
    const custom={...c('regulator','custom',{voltage:24}),x:100},load=c('load','dc-load'),bus=c('bus','busbar-positive');
    const wire=w('old','regulator','out-positive','load','positive');
    const run=(prompt:string,candidate:any)=>{preserveInitialCustomEquipment(candidate,createRequirementContext({prompt,systemVoltage:24,existingDesign:{components:[custom,load,bus],wires:[wire]}}));return candidate;};
    const moved=run('Move regulator next to bus and connect its output to bus instead of load',{components:[{...custom,x:400,properties:{voltage:12}},load,bus],wires:[w('new','regulator','out-positive','bus','pos-1')]});
    expect(moved.components[0]).toMatchObject({x:400,properties:{voltage:24}});
    expect(moved.wires.map((w:any)=>w.id)).toEqual(['new']);
    for(const prompt of ['Remove the wire between regulator and load','Disconnect the wire from regulator to load']) {
      expect(run(prompt,{components:[custom,load],wires:[]}).wires).toEqual([]);
    }
  });
  it('retains custom orientation and all omitted fan-out edges without restoring replaced feeds', () => {
    const custom=c('regulator','custom',{voltage:24,rotation:0,mirrorX:false,mirrorY:false});
    const load=c('load','dc-load'),second=c('second','dc-load'),bus=c('bus','busbar-positive');
    const old=w('old','regulator','out-positive','load','positive'),other=w('other','regulator','out-positive','second','positive');
    const run=(candidate:any)=>{preserveInitialCustomEquipment(candidate,createRequirementContext({prompt:'Move the load off the regulator and rotate the regulator',systemVoltage:24,existingDesign:{components:[custom,load,second,bus],wires:[old,other]}}));return candidate;};
    const rotated=run({components:[{...custom,properties:{voltage:12,rotation:90,mirrorX:true,mirrorY:true}},load,second,bus],wires:[]});
    expect(rotated.components[0].properties).toMatchObject({voltage:24,rotation:90,mirrorX:true,mirrorY:true});
    expect(rotated.wires.map((w:any)=>w.id)).toEqual(['old','other']);
    const retained=run({components:[custom,load,second,bus],wires:[old]});
    expect(retained.wires.map((w:any)=>w.id)).toEqual(['old','other']);
    const rewired=run({components:[custom,load,second,bus],wires:[w('new','bus','pos-1','load','positive')]});
    expect(rewired.wires.map((w:any)=>w.id)).toEqual(['new','other']);
  });
  it('restores a custom feed when a new MPPT shares the battery or bus terminal', () => {
    for (const [type,terminal] of [['battery','positive'],['busbar-positive','pos-1'],['lynx-distributor','main-positive'],['lynx-power-in','main-positive']]) {
      const hub=c('hub',type),custom=c('regulator','custom'),mppt=c('mppt','mppt');
      const feed=w('feed','hub',terminal,'regulator','in-positive'),added=w('added','mppt','batt-positive','hub',terminal);
      const candidate={components:[hub,custom,mppt],wires:[added]};
      preserveInitialCustomEquipment(candidate,createRequirementContext({prompt:'Add an MPPT',systemVoltage:24,existingDesign:{components:[hub,custom],wires:[feed]}}));
      expect(candidate.wires.map(w=>w.id)).toEqual(['added','feed']);
    }
  });
  it('does not restore replaced feeds on battery protection or inline Lynx devices', () => {
    for(const [type,terminal] of [['battery-protect','input-positive'],['battery-balancer','positive'],['lynx-shunt','main-positive'],['lynx-smart-bms','main-positive']]) {
      const device=c('device',type),custom=c('regulator','custom'),battery=c('battery','battery');
      const old=w('old','regulator','out-positive','device',terminal),replacement=w('replacement','battery','positive','device',terminal);
      const candidate={components:[device,custom,battery],wires:[replacement]};
      preserveInitialCustomEquipment(candidate,createRequirementContext({prompt:'Feed the device directly from the battery',systemVoltage:24,existingDesign:{components:[device,custom,battery],wires:[old]}}));
      expect(candidate.wires.map(w=>w.id)).toEqual(['replacement']);
    }
  });
  it('rejects data connections to legacy power and ground terminals', () => {
    expect(dataConnectionError(c('cerbo','cerbo'),'ve-direct',c('argo','argofet'),'input-positive')).toMatch(/power/);
    expect(dataConnectionError(c('cerbo','cerbo'),'ve-direct',c('cyrix','cyrix-ct'),'ground')).toMatch(/ground/);
  });
  it('requires continuous duty rather than accepting a momentary peak', () => {
    const requirements=extractDesignRequirements('30A thruster',12);
    expect(checkDesignRequirements(requirements,[c('thruster','dc-load',{amps:5,peakAmps:30,voltage:12})],[],12).complete).toBe(false);
    expect(extractDesignRequirements('Move parts, no wiring change',24).mode).toBe('electrical');
  });
  it('keeps the AI explanation as context while status reports incomplete checks', () => {
    const context=createRequirementContext({prompt:'2 batteries',systemVoltage:12});
    const candidate=annotateCandidate({components:[c('b','battery',{voltage:12})],wires:[],description:'The second battery needs placement.',validation:{score:100,issues:[]}},context);
    expect(candidate.description).toBe('The second battery needs placement.');
    expect(candidate.runStatus.outcome).toBe('needs-review');
  });

});
