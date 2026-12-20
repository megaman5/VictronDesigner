/** @vitest-environment node */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import express from "express";
import type { Server } from "node:http";

const mocks = vi.hoisted(() => ({ create: vi.fn(), log: vi.fn(), logError: vi.fn(), alert: vi.fn(), validate: vi.fn(), budgetMs: 280_000 }));
vi.mock('../../server/ai/requirements', async importOriginal => {
  const actual = await importOriginal<typeof import('../../server/ai/requirements')>();
  return { ...actual, createAIRunBudget: (res: any, iterations: unknown) => actual.createAIRunBudget(res, iterations, mocks.budgetMs) };
});
vi.mock("../../server/design-validator", () => ({ validateDesign: mocks.validate }));
vi.mock("../../server/ai/failure-alerts", () => ({ notifyAIFailure: mocks.alert }));
vi.mock("../../server/db", () => ({ db: {} }));
vi.mock("../../server/ai/routes", () => ({ registerAIRoutes: vi.fn() }));
vi.mock("../../server/schematic-renderer", () => ({
  renderSchematicToPNG: vi.fn(), getVisualFeedback: vi.fn(),
}));
vi.mock("../../server/observability-storage", () => ({
  observabilityStorage: { logAIRequest: mocks.log, logError: mocks.logError },
}));
vi.mock("../../server/ai/usage-limits", () => ({
  checkQuota: vi.fn().mockResolvedValue({ allowed: true }),
}));
vi.mock("../../server/app-settings-storage", () => ({
  DEFAULT_AI_MODEL: "gemini-3.8-flash", DEFAULT_WIRE_ROUTING_STYLE: "orthogonal",
  WIRE_ROUTING_STYLE_VALUES: ["orthogonal"],
  appSettingsStorage: { getAIModel: vi.fn().mockResolvedValue("gemini-3.8-flash"), getModelMix: vi.fn().mockResolvedValue({ design: [], wire: [] }), getAIWireModel: vi.fn().mockResolvedValue("gemini-3.8-flash") },
}));
vi.mock("../../server/ai/model-client", () => ({
  hasKeyForModel: () => true,
  modelRequestProfile: () => ({}),
  clientForModel: () => ({ chat: { completions: { create: mocks.create } } }),
}));

describe("Requirement-aware AI endpoints", () => {
  let server: Server;
  let baseUrl: string;
  beforeAll(async () => {
    const { registerRoutes } = await import("../../server/routes");
    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      req.isAuthenticated = (() => true) as any;
      req.user = { id: "test-user", email: "test@example.com" } as any;
      next();
    });
    server = await registerRoutes(app);
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
    baseUrl = `http://127.0.0.1:${(server.address() as any).port}`;
  });
  afterAll(async () => {
    vi.unstubAllEnvs();
    if (server) await new Promise<void>(resolve => server.close(() => resolve()));
  });
  beforeEach(() => {
    mocks.budgetMs = 280_000;
    vi.stubEnv("AI_FALLBACK_ENABLED", "false");
    vi.clearAllMocks();
    mocks.create.mockResolvedValue({ choices: [{ message: { content: JSON.stringify({ components: [{ id: "battery-1", type: "battery", name: "House", x: 100, y: 100, properties: { voltage: 12, capacity: 100 } }], wires: [] }) }, finish_reason: "stop" }], usage: { prompt_tokens: 10, completion_tokens: 20 } });
    mocks.log.mockResolvedValue({ id: "failure-log" });
    mocks.logError.mockResolvedValue({ id: "provider-error" });
    mocks.alert.mockResolvedValue(undefined);
    mocks.validate.mockReturnValue({ score: 100, issues: [] });
  });



  it.each(['/api/ai-generate-system','/api/ai-generate-system-iterative','/api/ai-generate-system-stream','/api/ai-wire-components'])('asks for private project contents without a provider call at %s',async endpoint=>{
    const components=[{id:'b',type:'battery',name:'Battery',x:100,y:100,properties:{voltage:12,capacity:100}}];
    const response=await fetch(`${baseUrl}${endpoint}`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({prompt:'kan je in mijn claude project kijken?',components,existingDesign:{components,wires:[]},systemVoltage:12})});
    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({field:'prompt',stopReason:'clarification-required',error:expect.stringMatching(/cannot access.*paste/)});
    expect(mocks.create).not.toHaveBeenCalled();
    expect(mocks.log.mock.calls[0][0]).toMatchObject({iterations:0,response:{stopReason:'clarification-required'}});
  });
  it.each([
    {prompt:'Read my Claude project details pasted below and add a 120W fridge. Battery: 12V 200Ah.'},
    {prompt:'I read my ChatGPT chat and it recommended a 3000VA MultiPlus with 200Ah lithium. Design it.'},
    {prompt:'Read the Gemini conversation summary below: 24V system, 3kVA inverter'},
    {prompt:'Check the claude project notes I pasted: add a 100A fuse'},
    {prompt:"Check the Claude project notes I've pasted below: 12V 200Ah battery, 120W fridge. Add a fuse."},
    {prompt:'Read my Claude project (pasted below): 24V battery, 3kVA inverter. Design it.'},
    {prompt:'Read the ChatGPT conversation in this screenshot',referenceImage:'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='},
  ])('uses supplied project content rather than rejecting it: $prompt',async body=>{
    const response=await fetch(`${baseUrl}/api/ai-generate-system`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
    expect(response.status).toBe(200);await response.json();
    expect(mocks.create).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(mocks.create.mock.calls[0][0].messages)).toContain(body.prompt);
    expect(JSON.stringify(mocks.create.mock.calls[0][0].messages)).toContain('private projects in other services are not accessible');
  });
  it('uses the complete AI Wire proposal without restoring an obsolete cable at another Lynx port',async()=>{
    const components=[{id:'b',name:'Battery',type:'battery',x:100,y:100,properties:{voltage:12,capacity:200}},{id:'hub',name:'Lynx',type:'lynx-class-t-power-in',x:500,y:100,properties:{fuseRating:225}}];
    const positive={id:'p',fromComponentId:'b',fromTerminal:'positive',toComponentId:'hub',toTerminal:'fuse-1',polarity:'positive',gauge:'4/0 AWG',length:1};
    const old={id:'old',fromComponentId:'b',fromTerminal:'negative',toComponentId:'hub',toTerminal:'main-negative',polarity:'negative',gauge:'12 AWG',length:3};
    const replacement={...old,id:'new',toTerminal:'neg-1',gauge:'4/0 AWG'};
    mocks.create.mockResolvedValue({choices:[{message:{content:JSON.stringify({wires:[replacement]})}}]});
    const response=await fetch(`${baseUrl}/api/ai-wire-components`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({components,wires:[positive,old],systemVoltage:12,maxIterations:1})});
    expect(response.status).toBe(200);
    const result=await response.json();expect(result.wires).toHaveLength(2);
    expect(result.wires.some((w:any)=>w.id==='old')).toBe(false);
    expect(result.wires).toContainEqual(expect.objectContaining({id:'new',toTerminal:'neg-1'}));
    expect(result.wires).toContainEqual(expect.objectContaining(positive));
    expect(mocks.create).toHaveBeenCalledTimes(1);
  });
  it('corrects a ground conductor before stopping for fixed missing AC demand',async()=>{
    const components=[{id:'m',type:'multiplus',name:'MultiPlus',x:100,y:100,properties:{voltage:12,powerRating:3000}},{id:'p',type:'ac-panel',name:'AC Panel',x:500,y:100,properties:{}}];
    const wires=['hot','neutral','ground'].map(polarity=>({id:polarity,fromComponentId:'m',fromTerminal:`ac-out-${polarity}`,toComponentId:'p',toTerminal:`main-in-${polarity}`,polarity,gauge:'4 AWG',length:3}));
    mocks.create.mockResolvedValueOnce({choices:[{message:{content:JSON.stringify({wires:wires.map(w=>({...w,gauge:w.polarity==='ground'?'6 AWG':w.gauge}))})}}]})
      .mockResolvedValueOnce({choices:[{message:{content:JSON.stringify({wires})}}]});
    mocks.validate.mockImplementation((_c,ww)=>({score:100,issues:ww.some((w:any)=>w.polarity==='ground'&&w.gauge==='6 AWG')?[{severity:'error',category:'wire-sizing',wireId:'ground',componentIds:['m','p'],message:'Ground wire gauge (6 AWG) should match hot/neutral wire gauge (4 AWG) per NEC/ABYC'}]:[]}));
    const response=await fetch(`${baseUrl}/api/ai-wire-components`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({components,wires:[],systemVoltage:12,skipPreflight:true,maxIterations:6})});
    const result=await response.json();
    expect(response.status).toBe(200);expect(mocks.create).toHaveBeenCalledTimes(2);
    expect(result.components).toEqual(components);
    expect(result.wires.find((w:any)=>w.polarity==='ground').gauge).toBe('4 AWG');
    expect(result.runStatus.outcome).toBe('needs-review');
    expect(result.stopReason).toBe('fixed-equipment-needs-review');
  });
  it.each(['/api/ai-generate-system','/api/ai-generate-system-iterative','/api/ai-generate-system-stream'])('explains a kit/project voltage conflict before calling a provider at %s',async endpoint=>{
    const response=await fetch(`${baseUrl}${endpoint}`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({prompt:'Add a MultiPlus-II 48V/3000VA kit',systemVoltage:12,existingDesign:{components:[{id:'b',type:'battery',properties:{voltage:12,capacity:200}}],wires:[]}})});
    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({field:'systemVoltage',error:expect.stringMatching(/48V.*12V.*settings/)});
    expect(mocks.create).not.toHaveBeenCalled();
  });
  it('returns manual missing-hardware findings without repeated placeholder generation', async () => {
    const response=await fetch(`${baseUrl}/api/ai-generate-system-iterative`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({prompt:'Add an isolation transformer and 2 RCBOs',systemVoltage:12,maxIterations:6})});
    const result=await response.json();
    expect(response.status).toBe(200);
    expect(mocks.create).toHaveBeenCalledTimes(1);
    expect(result.runStatus.outcome).toBe('needs-review');
    expect(result.requirementCheck.issues.map((i:any)=>i.message).join(' ')).toMatch(/Requires 2 RCBO/);
    expect(JSON.stringify(mocks.create.mock.calls[0][0].messages)).toContain('do not invent generic custom placeholders');
  });
  it('returns incomplete requirements despite a perfect quality score', async () => {
    const response = await fetch(`${baseUrl}/api/ai-generate-system`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ prompt: '2 batteries and a solar panel' }) });
    const result = await response.json();
    expect(response.status).toBe(200);
    expect(result.validation.score).toBe(100);
    expect(result.requirementCheck.status).toBe('incomplete');
    expect(result.requirementCheck.issues).toHaveLength(2);
    expect(mocks.log.mock.calls[0][0].response.attemptContext.inputSnapshot.prompt).toBe('2 batteries and a solar panel');
  });
  it('stops identical unmet repairs and never claims the quality threshold was achieved', async () => {
    const response = await fetch(`${baseUrl}/api/ai-generate-system-iterative`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ prompt: '2 batteries', maxIterations: 1000 }) });
    const result = await response.json();
    expect(result.requirementCheck.status).toBe('incomplete');
    expect(result.achievedQualityThreshold).toBe(false);
    expect(result.stopReason).toBe('repeated-candidate');
    expect(mocks.create).toHaveBeenCalledTimes(3);
    expect(JSON.stringify(mocks.create.mock.calls[1][0].messages[1].content)).toContain('Requires 2 battery');
  });
  it.each(['/api/ai-generate-system', '/api/ai-generate-system-stream'])('syncs saved requirements to project voltage at %s', async endpoint => {
    const completion = await mocks.create({});
    mocks.create.mockImplementation(async body => body.stream ? (async function* () { yield {choices:[{delta:{content:completion.choices[0].message.content},finish_reason:'stop'}],usage:completion.usage}; })() : completion);
    const response = await fetch(`${baseUrl}${endpoint}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ prompt: 'battery', systemVoltage: 12, requirements: { dcVoltage: 48 } }) });
    expect(response.status).toBe(200);
    const text = await response.text();
    expect(text).toContain('\"dcVoltage\":12');
    expect(mocks.create).toHaveBeenCalled();
  });
  it('keeps supplied AI Wire equipment unchanged even when the provider returns replacement equipment', async () => {
    const components = [{ id: 'manual-battery', type: 'battery', name: 'My battery', x: 25, y: 75, properties: { voltage: 24, capacity: 300, note: 'manual' } }];
    const response = await fetch(`${baseUrl}/api/ai-wire-components`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ components, systemVoltage: 24, maxIterations: 1 }) });
    const result = await response.json();
    expect(response.status).toBe(200);
    expect(result.components).toEqual(components);
  });
  it('shows AI Wire a fresh canvas image on the initial and correction calls', async () => {
    const components = [
      {id:'b',type:'battery',name:'Battery',x:100,y:100,properties:{voltage:12,capacity:100}},
      {id:'f',type:'fuse',name:'Fuse',x:400,y:100,properties:{fuseRating:30}},
      {id:'l',type:'dc-load',name:'Load',x:700,y:100,properties:{voltage:12,watts:120}},
    ];
    const wires = [
      {id:'p',fromComponentId:'b',toComponentId:'f',fromTerminal:'positive',toTerminal:'in',polarity:'positive',gauge:'10 AWG',length:3},
      {id:'o',fromComponentId:'f',toComponentId:'l',fromTerminal:'out',toTerminal:'positive',polarity:'positive',gauge:'10 AWG',length:3},
      {id:'n',fromComponentId:'l',toComponentId:'b',fromTerminal:'negative',toTerminal:'negative',polarity:'negative',gauge:'10 AWG',length:3},
    ];
    mocks.validate.mockReturnValue({score:50,issues:[{severity:'error',category:'electrical',message:'Missing connection',componentIds:['b']}]});
    mocks.create.mockResolvedValue({choices:[{message:{content:JSON.stringify({wires})},finish_reason:'stop'}],usage:{prompt_tokens:10,completion_tokens:20}});
    const response=await fetch(`${baseUrl}/api/ai-wire-components`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({components,wires:[],systemVoltage:12,maxIterations:2})});
    expect(response.status).toBe(200);
    await response.json();
    expect(mocks.create).toHaveBeenCalledTimes(2);
    const images=mocks.create.mock.calls.map(([body])=>body.messages[1].content.find((part:any)=>part.type==='image_url').image_url.url);
    expect(images.every(url=>url.startsWith('data:image/png;base64,'))).toBe(true);
    expect(images[1]).not.toBe(images[0]);
  });
  it('returns equipment blockers without paying for a model call or changing the canvas', async () => {
    const { AI_REGRESSION_CASES } = await import('../../server/ai/benchmark/regression-cases');
    const components = AI_REGRESSION_CASES.find(c => c.id === 'missing-equipment-eight')!.existingComponents;
    const response = await fetch(`${baseUrl}/api/ai-wire-components`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ components, systemVoltage: 12 }) });
    const result = await response.json();
    expect(result.stopReason).toBe('preflight-blocked');
    expect(result.iterations).toBe(0);
    expect(result.components).toEqual(components);
    expect(result.preflight.some((b: any) => b.suggestedType === 'fuse')).toBe(true);
    expect(result.preflight.some((b: any) => b.suggestedType === 'solar-panel')).toBe(true);
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it.each(['/api/ai-generate-system', '/api/ai-generate-system-iterative', '/api/ai-wire-components', '/api/ai-generate-system-stream'])('sizes the restored physical length before returning %s', async endpoint => {
    const components = [{ id: 'b', type: 'battery', x: 100, y: 100, properties: { voltage: 12, capacity: 100 } },
      { id: 'f', type: 'fuse', x: 400, y: 100, properties: { fuseRating: 30 } },
      { id: 'l', type: 'dc-load', x: 700, y: 100, properties: { watts: 120, voltage: 12 } }];
    const wires = [
      { id: 'main', fromComponentId: 'b', toComponentId: 'f', fromTerminal: 'positive', toTerminal: 'in', polarity: 'positive', length: 50, gauge: '18 AWG' },
      { id: 'feed', fromComponentId: 'f', toComponentId: 'l', fromTerminal: 'out', toTerminal: 'positive', polarity: 'positive', length: 50, gauge: '18 AWG' },
      { id: 'return', fromComponentId: 'l', toComponentId: 'b', fromTerminal: 'negative', toTerminal: 'negative', polarity: 'negative', length: 50, gauge: '18 AWG' },
    ];
    mocks.create.mockImplementation(async body => {
      const content = JSON.stringify({ components, wires: wires.map(w => ({ ...w, length: 1 })) });
      if (body.stream) return (async function* () { yield { choices: [{ delta: { content } }] }; })();
      return { choices: [{ message: { content } }] };
    });
    const response = await fetch(`${baseUrl}${endpoint}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ prompt: 'Keep this system', components, wires, existingDesign: { components, wires }, maxIterations: 1 }) });
    expect(response.status).toBe(200);
    const text = await response.text();
    const result = endpoint.endsWith('-stream') ? JSON.parse(text.match(/event: complete\ndata: ([^\n]+)/)![1]) : JSON.parse(text);
    expect(result.wires[1]).toMatchObject({ length: 50, lengthEstimated: false });
    expect(result.wires[1].gauge).not.toBe('18 AWG');
    expect(result.review.analysis.wires.feed.issues).toEqual([]);
  });

  it.each(['/api/ai-generate-system-iterative', '/api/ai-wire-components'])('keeps the best draft when a later %s response is malformed', async endpoint => {
    const components = [{ id: 'b', type: 'battery', x: 100, y: 100, properties: { voltage: 12 } }, { id: 'f', type: 'fuse', x: 400, y: 100, properties: { fuseRating: 30 } }];
    mocks.validate.mockReturnValue({ score: 50, issues: [{ severity: 'error', category: 'electrical', message: 'Missing connection', componentIds: ['b'] }] });
    mocks.create.mockResolvedValueOnce({ choices: [{ message: { content: JSON.stringify({ components, wires: [] }) } }] })
      .mockResolvedValueOnce({ choices: [{ message: { content: '{"wires":[' } }] });
    const response = await fetch(`${baseUrl}${endpoint}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ prompt: 'battery', components, maxIterations: 3 }) });
    const result = await response.json();
    expect(response.status).toBe(200);
    expect(result.components).toEqual(components);
    expect(result.stopReason).toBe('invalid-provider-output');
    expect(mocks.create).toHaveBeenCalledTimes(2);
  });

  it.each(['Båt ☀️ 漢字', 'bad"\r\nX-Fake: injected'])('exports a report with a safe download header for %s', async name => {
    const response = await fetch(`${baseUrl}/api/export/system-report`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name, components: [], wires: [], systemVoltage: 12 }) });
    expect(response.status).toBe(200);
    expect(response.headers.get('content-disposition')).toContain('attachment;');
    expect(response.headers.get('x-fake')).toBeNull();
    expect(await response.text()).toContain(name);
  });

  it('returns a deadline error when no candidate arrived, without starting backup AI', async () => {
    mocks.budgetMs = 50;
    mocks.create.mockImplementation((_body, { signal }) => new Promise((_resolve, reject) => {
      signal.addEventListener('abort', () => reject(new Error('Aborted')), { once: true });
    }));
    const response = await fetch(`${baseUrl}/api/ai-generate-system-iterative`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ prompt: 'battery' }) });
    expect(response.status).toBe(504);
    expect(await response.json()).toMatchObject({ abortCause: 'run-deadline' });
    expect(mocks.create).toHaveBeenCalledTimes(1);
  });

  it('returns the best candidate when a later repair reaches the deadline', async () => {
    mocks.budgetMs = 50;
    mocks.create.mockResolvedValueOnce({ choices: [{ message: { content: JSON.stringify({ components: [{ id: 'b', type: 'battery', x: 100, y: 100, properties: { voltage: 12 } }], wires: [] }) } }] })
      .mockImplementation((_body, { signal }) => new Promise((_resolve, reject) => {
        signal.addEventListener('abort', () => reject(new Error('Aborted')), { once: true });
      }));
    const response = await fetch(`${baseUrl}/api/ai-generate-system-iterative`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ prompt: '2 batteries', maxIterations: 6 }) });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ stopReason: 'run-deadline', components: [{ id: 'b' }] });
    expect(mocks.create).toHaveBeenCalledTimes(2);
  });

});
