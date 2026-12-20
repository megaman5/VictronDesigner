/** @vitest-environment node */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import express from "express";
import type { Server } from "node:http";
import { APIUserAbortError } from "openai";

const mocks = vi.hoisted(() => ({ create: vi.fn(), log: vi.fn(), logError: vi.fn(), alert: vi.fn(), validate: vi.fn() }));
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

describe("Production AI endpoints during a billing outage", () => {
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
    vi.stubEnv("AI_FALLBACK_ENABLED", "false");
    vi.clearAllMocks();
    mocks.create.mockRejectedValue(Object.assign(new Error("402 status code (no body)"), { status: 402 }));
    mocks.log.mockResolvedValue({ id: "failure-log" });
    mocks.logError.mockResolvedValue({ id: "provider-error" });
    mocks.alert.mockResolvedValue(undefined);
    mocks.validate.mockReturnValue({ score: 100, issues: [] });
  });

  it.each([
    ["/api/ai-generate-system-stream", { prompt: "Design a simple solar system", maxIterations: 6 }],
    ["/api/ai-generate-system", { prompt: "Design a simple solar system" }],
    ["/api/ai-generate-system-iterative", { prompt: "Design a simple solar system", maxIterations: 6 }],
    ["/api/ai-wire-components", { components: [{ id: "battery-1", type: "battery", x: 0, y: 0, properties: { voltage: 12 } }, { id: "fuse-1", type: "fuse", x: 400, y: 0, properties: { fuseRating: 100 } }], maxIterations: 6 }],
  ])("%s preserves the cause, logs the failure, and stops retrying", async (endpoint, body) => {
    const response = await fetch(`${baseUrl}${endpoint}`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
    });
    const text = await response.text();
    expect(text).toContain("prepaid credits");
    expect(mocks.create).toHaveBeenCalledTimes(1);
    expect(mocks.log).toHaveBeenCalledTimes(1);
    expect(mocks.log).toHaveBeenCalledWith(expect.objectContaining({
      success: false, model: "gemini-3.8-flash", errorMessage: expect.stringContaining("HTTP 402"),
    }));
  });

  const backupModel = "gemini-3.8-flash";
  const design = { components: [{ id: "battery-1", type: "battery", x: 100, y: 100, properties: { voltage: 12, capacity: 100 } }, { id: "fuse-1", type: "fuse", x: 450, y: 100, properties: { fuseRating: 100 } }], wires: [] };
  const endpoints = [
    ["/api/ai-generate-system", { prompt: "Test system", maxIterations: 1 }],
    ["/api/ai-generate-system-iterative", { prompt: "Test system", maxIterations: 1 }],
    ["/api/ai-generate-system-stream", { prompt: "Test system", maxIterations: 1 }],
    ["/api/ai-wire-components", { components: design.components, maxIterations: 1 }],
  ] as const;
  function enableFallback() {
    vi.stubEnv("AI_FALLBACK_ENABLED", "true");
    mocks.create.mockImplementation(async body => {
      if (body.reasoning_effort !== "low") throw Object.assign(new Error("Credits depleted"), { status: 402 });
      const content = JSON.stringify(design);
      if (body.stream) return (async function* () {
        yield { choices: [{ delta: { content } }] };
        yield { choices: [], usage: { prompt_tokens: 20, completion_tokens: 10 } };
      })();
      return { choices: [{ message: { content } }], usage: { prompt_tokens: 20, completion_tokens: 10 } };
    });
  }
  async function post(endpoint: string, body: unknown) {
    const response = await fetch(`${baseUrl}${endpoint}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ requirements: { dcVoltage: 12 }, ...(body as object) }) });
    return { response, text: await response.text() };
  }
  it.each(endpoints)("%s recovers the outage, records the original failure, and identifies the backup", async (endpoint, body) => {
    enableFallback();
    const { response, text } = await post(endpoint, body);
    expect(response.status).toBe(200); expect(text).toContain('"usedFallback":true');
    expect(text).toContain(backupModel); expect(mocks.create).toHaveBeenCalledTimes(2);
    expect(mocks.alert).toHaveBeenCalledWith(expect.objectContaining({ model: "gemini-3.8-flash", errorMessage: expect.stringContaining("HTTP 402") }));
    expect(mocks.logError).toHaveBeenCalledOnce();
    expect(mocks.log).toHaveBeenCalledWith(expect.objectContaining({
      success: true, provider: "gemini", model: backupModel,
      aiRouting: expect.objectContaining({ primaryModel: "gemini-3.8-flash", usedFallback: true }),
      modelUsage: [{ model: backupModel, inputTokens: 20, outputTokens: 10 }],
    }));
  });
  it.each(endpoints)("%s rejects erroneous backup designs even with a high score", async (endpoint, body) => {
    enableFallback(); mocks.validate.mockReturnValue({ score: 95, issues: [{ severity: "error", category: "component", message: "Battery disconnected" }] });
    const { text } = await post(endpoint, body);
    expect(text).toContain("backup AI could not produce a design that passes validation");
    expect(text).not.toContain('"usedFallback":true');
    expect(mocks.log).toHaveBeenCalledWith(expect.objectContaining({ success: false, model: backupModel }));
  });
  it("restarts an interrupted stream in the same iteration without retaining partial JSON", async () => {
    enableFallback();
    mocks.create.mockImplementationOnce(async () => (async function* () {
      yield { choices: [{ delta: { content: '{"broken":' } }] };
      throw Object.assign(new Error("Connection lost"), { status: 503 });
    })());
    const { text } = await post("/api/ai-generate-system-stream", { prompt: "Test system", maxIterations: 1 });
    expect(text).toContain("event: ai-fallback"); expect(text).toContain("event: complete");
    expect(text).toContain('"finalIteration":1'); expect(text).not.toContain('"broken"');
    expect(mocks.create).toHaveBeenCalledTimes(2);
  });
  it("shows the AI the design already on the canvas when asked to change it", async () => {
    mocks.create.mockImplementation(async () => (async function* () {
      yield { choices: [{ delta: { content: JSON.stringify(design) } }] };
    })());
    await post("/api/ai-generate-system-stream", { prompt: "Add a SmartShunt", existingDesign: design, maxIterations: 1 });
    const first = mocks.create.mock.calls[0][0].messages[1].content;
    const text = typeof first === "string" ? first : first.find((part: any) => part.type === "text").text;
    expect(text).toContain("Add a SmartShunt");
    expect(text).toContain("Current design on the user's canvas");
    expect(text).toContain('"id":"fuse-1"');
  });
  it("recovers the streaming endpoint after an SDK provider timeout", async () => {
    enableFallback();
    mocks.create.mockRejectedValueOnce(Object.assign(new APIUserAbortError({
      message: "AI provider sent no response data for 3 minutes.",
    }), { abortCause: "provider-timeout" }));
    const { text } = await post("/api/ai-generate-system-stream", { prompt: "Test system", maxIterations: 1 });
    expect(text).toContain("event: ai-fallback");
    expect(text).toContain("event: complete");
    expect(text).toContain('"usedFallback":true');
    expect(mocks.create).toHaveBeenCalledTimes(2);
    expect(mocks.log).toHaveBeenCalledWith(expect.objectContaining({
      success: true, model: backupModel,
      aiRouting: expect.objectContaining({ primaryFailure: "AI provider sent no response data for 3 minutes." }),
    }));
  });
  it("stops streaming retries immediately when both providers fail", async () => {
    vi.stubEnv("AI_FALLBACK_ENABLED", "true");
    mocks.create.mockImplementation(async body => { const backup = body.reasoning_effort === "low"; throw Object.assign(new Error(backup ? "Backup rate limited" : "Credits depleted"), { status: backup ? 429 : 402 }); });
    const { text } = await post("/api/ai-generate-system-stream", { prompt: "Test system", maxIterations: 6 });
    expect(text).toContain("Primary AI failed:"); expect(text).toContain("Backup rate limited");
    expect(mocks.create).toHaveBeenCalledTimes(2); expect(mocks.log).toHaveBeenCalledOnce();
  });

  it.each(["/api/ai-generate-system-iterative", "/api/ai-generate-system-stream", "/api/ai-wire-components"])(
    "%s keeps the primary's earlier draft when a later pass and the backup both fail", async endpoint => {
      // 2026-10-20: Gemini drew a flawed design on pass 1, pass 2 stalled, and the
      // user got only "backup AI could not produce a design" - the draft was lost.
      vi.stubEnv("AI_FALLBACK_ENABLED", "true");
      const wire = { fromComponentId: "battery-1", toComponentId: "fuse-1", fromTerminal: "positive", toTerminal: "in", polarity: "positive", gauge: "4/0 AWG", length: 1 };
      const content = JSON.stringify({ ...design, wires: [wire] });
      let primaryCalls = 0;
      mocks.create.mockImplementation(async body => {
        if (body.reasoning_effort === "low") throw Object.assign(new Error("Backup rate limited"), { status: 429 });
        if (++primaryCalls > 1) throw Object.assign(new Error("Provider unavailable"), { status: 503 });
        if (body.stream) return (async function* () { yield { choices: [{ delta: { content } }] }; })();
        return { choices: [{ message: { content } }] };
      });
      mocks.validate.mockReturnValue({ score: 40, issues: [{ severity: "error", category: "electrical", message: "Fuse undersized" }] });
      const { response, text } = await post(endpoint, { prompt: "Test system", components: design.components, maxIterations: 3 });
      expect(response.status).toBe(200);
      expect(text).not.toContain("backup AI could not produce");
      expect(text).toContain("battery-1");
      expect(mocks.log).toHaveBeenCalledWith(expect.objectContaining({ success: false }));
    });

  it.each(endpoints)("%s hands a trial model's cut-off reply to the backup", async (endpoint, body) => {
    const { appSettingsStorage } = await import("../../server/app-settings-storage");
    const trial = [{ model: "gemini-4-helium", percent: 80 }];
    vi.mocked(appSettingsStorage.getModelMix).mockResolvedValueOnce({ design: trial, wire: trial });
    const roll = vi.spyOn(Math, "random").mockReturnValueOnce(0);
    enableFallback();
    const cutOff = '{"components":[{"id":"batt';
    const usage = { prompt_tokens: 7, completion_tokens: 3 };
    mocks.create.mockImplementationOnce(async request => request.stream
      ? (async function* () { yield { choices: [{ delta: { content: cutOff } }] }; yield { choices: [], usage }; })()
      : { choices: [{ message: { content: cutOff }, finish_reason: "length" }], usage });
    const { response, text } = await post(endpoint, body);
    roll.mockRestore();
    expect(response.status).toBe(200);
    expect(text).toContain('"usedFallback":true');
    expect(mocks.create.mock.calls.map(call => call[0].model)).toEqual(["gemini-4-helium", backupModel]);
    expect(mocks.log).toHaveBeenCalledWith(expect.objectContaining({
      success: true, model: backupModel,
      aiRouting: expect.objectContaining({ primaryModel: "gemini-4-helium", mixArm: "trial", usedFallback: true }),
      modelUsage: [{ model: "gemini-4-helium", inputTokens: 7, outputTokens: 3 }, { model: backupModel, inputTokens: 20, outputTokens: 10 }],
    }));
  });

  it("AI Wire uses its own model setting; full designs keep the main one", async () => {
    const { appSettingsStorage } = await import("../../server/app-settings-storage");
    vi.mocked(appSettingsStorage.getAIWireModel).mockResolvedValueOnce("meta/muse-ember-1.1");
    mocks.create.mockResolvedValue({ choices: [{ message: { content: JSON.stringify({ wires: [] }) } }] });
    await post("/api/ai-wire-components", { components: design.components, maxIterations: 1 });
    expect(mocks.create.mock.calls[0][0].model).toBe("meta/muse-ember-1.1");
    mocks.create.mockClear();
    mocks.create.mockResolvedValue({ choices: [{ message: { content: JSON.stringify(design) } }] });
    await post("/api/ai-generate-system", { prompt: "Test system" });
    expect(mocks.create.mock.calls[0][0].model).toBe("gemini-3.8-flash");
  });

  it("sends the previous wiring and validator feedback on the next correction pass", async () => {
    const wire = { id: "previous-wire", fromComponentId: "battery-1", toComponentId: "fuse-1", fromTerminal: "positive", toTerminal: "in", polarity: "positive", gauge: "4/0 AWG", length: 1 };
    mocks.create.mockResolvedValue({ choices: [{ message: { content: JSON.stringify({ wires: [wire] }) } }] });
    mocks.validate.mockReturnValue({ score: 50, issues: [{ severity: "error", category: "component", message: "Required protection is missing", suggestion: "Connect the available fuse" }] });
    await post("/api/ai-wire-components", { components: design.components, maxIterations: 2 });
    expect(mocks.create).toHaveBeenCalledTimes(2);
    const correction = JSON.stringify(mocks.create.mock.calls[1][0].messages[1].content);
    expect(correction).toContain("previous-wire");
    expect(correction).toContain("Required protection is missing");
    expect(correction).toContain("Connect the available fuse");
  });

  it("stops identical unsuccessful corrections after two retries and explains why", async () => {
    mocks.create.mockResolvedValue({ choices: [{ message: { content: JSON.stringify({ wires: [] }) } }] });
    mocks.validate.mockReturnValue({ score: 0, issues: [{ severity: "error", category: "component", message: "Missing protection" }] });
    const { text } = await post("/api/ai-wire-components", { components: design.components, maxIterations: 6 });
    expect(mocks.create).toHaveBeenCalledTimes(3);
    expect(JSON.parse(text).recommendations[0]).toContain("same result");
    expect(JSON.parse(text).qualityScore).toBe(85);
    expect(JSON.parse(text).runStatus.outcome).toBe("needs-review");
  });

  it("stops after two corrections that change candidates but do not improve electrical outcomes", async () => {
    let attempt = 0;
    mocks.create.mockImplementation(async () => ({ choices: [{ message: { content: JSON.stringify({ wires: [{ fromComponentId: "battery-1", toComponentId: "fuse-1", fromTerminal: "positive", toTerminal: "in", polarity: "positive", gauge: "4/0 AWG", length: ++attempt }] }) } }] }));
    mocks.validate.mockReturnValue({ score: 50, issues: [{ severity: "error", category: "component", message: "Missing protection" }] });
    await post("/api/ai-wire-components", { components: design.components, maxIterations: 4 });
    expect(mocks.create).toHaveBeenCalledTimes(3);
  });

  it.each(["/api/ai-generate-system-iterative", "/api/ai-generate-system-stream"])(
    "%s sends the best design, correction feedback and PNG together", async endpoint => {
      let attempt = 0;
      mocks.create.mockImplementation(async body => {
        const content = JSON.stringify({ components: [{ ...design.components[0], id: `candidate-${++attempt}` }], wires: [] });
        if (body.stream) return (async function* () {
          yield { choices: [{ delta: { content } }] };
        })();
        return { choices: [{ message: { content } }] };
      });
      mocks.validate.mockImplementation(components => {
        const id = components[0].id;
        return { score: id === "candidate-1" ? 50 : id === "candidate-2" ? 10 : 100,
          issues: id === "candidate-3" ? [] : [{ severity: "error", category: "component",
            message: `Required protection for ${id} is missing`, suggestion: "Connect a battery fuse" }] };
      });
      const { response, text } = await post(endpoint, { prompt: "Keep my 400Ah battery bank", maxIterations: 3 });
      expect(response.status).toBe(200);
      if (endpoint.endsWith("-stream")) expect(text).toContain("event: complete");
      expect(mocks.create).toHaveBeenCalledTimes(3);
      expect(mocks.create.mock.calls[0][0].messages[1].content).toContain("Keep my 400Ah battery bank");
      expect(mocks.create.mock.calls[0][0].messages[1].content).toContain("REVIEWED REQUIREMENTS");
      for (const call of mocks.create.mock.calls.slice(1)) {
        const content = call[0].messages[1].content;
        expect(content).toEqual(expect.arrayContaining([
          expect.objectContaining({ type: "image_url", image_url: { url: expect.stringMatching(/^data:image\/png;base64,/) } }),
        ]));
        const feedback = content.find((part: any) => part.type === "text").text;
        expect(feedback).toContain("Keep my 400Ah battery bank");
        expect(feedback).toContain('"id":"candidate-1"');
        expect(feedback).toContain("Required protection for candidate-1 is missing");
        expect(feedback).toContain("Connect a battery fuse");
        expect(feedback).not.toContain("candidate-2");
      }
    }
  );

});
