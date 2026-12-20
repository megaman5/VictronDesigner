import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const create = vi.hoisted(() => vi.fn());
vi.mock("../../server/ai/model-client", async importOriginal => ({
  ...await importOriginal<typeof import("../../server/ai/model-client")>(),
  clientForModel: () => ({ chat: { completions: { create } } }),
}));
import { parseStoredMix, pickModel, summarizeTrials, validateMix, type TrialRow } from "../../server/ai/model-mix";
import { AISession, AI_FALLBACK_MODEL } from "../../server/ai/fallback";
import { lookupPrice } from "../../server/ai/pricing";

const main = "gemini-4-hydrogen";
const list = [{ model: "gemini-4-helium", percent: 20 }, { model: "qwen/qwen4-35b-a3b", percent: 10 }];

beforeEach(() => {
  vi.stubEnv("GEMINI_API_KEY", "test"); vi.stubEnv("OPENROUTER_API_KEY", "test"); vi.stubEnv("OPENAI_API_KEY", "");
  create.mockReset();
});
afterEach(() => { vi.unstubAllEnvs(); vi.useRealTimers(); });

describe("pickModel", () => {
  it("gives each model its share and the main model the rest", () => {
    const at = (roll: number) => pickModel(list, main, false, () => roll);
    expect(at(0)).toEqual({ model: "gemini-4-helium", arm: "trial" });
    expect(at(0.199)).toEqual({ model: "gemini-4-helium", arm: "trial" });
    expect(at(0.2)).toEqual({ model: "qwen/qwen4-35b-a3b", arm: "trial" });
    expect(at(0.3)).toEqual({ model: main, arm: "main" });
  });
  it("never marks requests as part of a trial when no trial model can run", () => {
    expect(pickModel([], main)).toEqual({ model: main });
    expect(pickModel([{ model: main, percent: 50 }], main, false, () => 0)).toEqual({ model: main });
    vi.stubEnv("OPENROUTER_API_KEY", "");
    expect(pickModel([list[1]], main, false, () => 0)).toEqual({ model: main });
  });
});

describe("validateMix", () => {
  const error = (design: unknown) => (validateMix({ design, wire: [] }) as { error?: string }).error;
  it("accepts a good mix and refuses ones that could cost or break something", () => {
    expect(validateMix({ design: list, wire: [] })).toEqual({ mix: { design: list, wire: [] } });
    expect(error([{ model: "made-up/model", percent: 10 }])).toMatch(/no price/);
    expect(error([{ model: "gpt-5.4", percent: 10 }])).toMatch(/No API key/);
    expect(error([{ model: "gemini-4-helium", percent: 81 }])).toMatch(/at most 80%/);
    expect(error([list[0], list[0]])).toMatch(/twice/);
    expect(error([{ model: "gemini-4-helium", percent: 0 }])).toMatch(/at least 1%/);
  });
  it("treats an unreadable stored mix as off", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(parseStoredMix("{broken")).toEqual({ design: [], wire: [] });
    expect(parseStoredMix(null)).toEqual({ design: [], wire: [] });
  });
});

describe("a trial model that refuses the request", () => {
  const body = { model: "x", messages: [] } as any;
  const refuse = () => create.mockRejectedValueOnce(Object.assign(new Error("unsupported parameter"), { status: 400 }));
  it("is replaced by the backup, and the log keeps who was assigned", async () => {
    refuse();
    create.mockResolvedValueOnce({ model: AI_FALLBACK_MODEL, choices: [{ message: { content: "{}" } }] });
    const session = new AISession("qwen/qwen4-35b-a3b");
    session.mixArm = "trial";
    await session.create(body);
    expect(session.metadata.aiRouting).toMatchObject({ primaryModel: "qwen/qwen4-35b-a3b", mixArm: "trial", usedFallback: true });
  });
  it("still reports a 400 from the main model", async () => {
    refuse();
    await expect(new AISession(main).create(body)).rejects.toThrow("unsupported parameter");
    expect(create).toHaveBeenCalledTimes(1);
  });
});

describe("summarizeTrials", () => {
  const row = (patch: Partial<TrialRow> = {}): TrialRow => ({
    action: "iterate-design", userId: "a", success: true, errorMessage: null, qualityScore: 90, durationMs: 10_000, costUsd: 0.1,
    stopReason: "quality-threshold", abortCause: null, runStatus: { requestCompleted: true, outcome: "checked-draft", electricalCheck: "passed", requirementsCheck: "complete" },
    aiRouting: { primaryModel: main, mixArm: "main" }, ...patch,
  });
  it("credits the assigned model and does not let the backup pass for it", () => {
    const helium = { primaryModel: "gemini-4-helium", mixArm: "trial" as const };
    const result = summarizeTrials([
      row(), row({ userId: "b", durationMs: 30_000, costUsd: null, success: false, runStatus: { requestCompleted: true, outcome: "needs-review" }, qualityScore: 50 }),
      row({ success: false, abortCause: "client-disconnected" }),
      row({ aiRouting: { ...helium, usedFallback: true }, qualityScore: 100 }),
      row({ aiRouting: helium, success: false, errorMessage: "bad JSON", qualityScore: null, runStatus: null }),
      row({ action: "wire-components" }),
    ]);
    expect(result).toHaveLength(3);
    expect(result.find(r => r.task === "design" && r.model === main)).toMatchObject({
      requests: 2, users: 2, passed: 1, needsReview: 1, cancelled: 1, averageScore: 70, medianSeconds: 10, p95Seconds: 30, averageCostUsd: 0.1, unknownCost: 1,
    });
    expect(result.find(r => r.model === "gemini-4-helium")).toMatchObject({ requests: 2, passed: 0, failed: 1, neededBackup: 1, averageScore: null });
    expect(result.find(r => r.task === "wire")).toMatchObject({ model: main, requests: 1, passed: 1 });
  });
});

it("doubles the backup model's price on January 1, 2027", () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-31T23:59:59Z"));
  expect(lookupPrice("gemini-3.8-flash")).toMatchObject({ inputPerMTok: 0.75, outputPerMTok: 3.75 });
  vi.setSystemTime(new Date("2027-01-01T00:00:00Z"));
  expect(lookupPrice("gemini-3.8-flash")).toMatchObject({ inputPerMTok: 1.5, outputPerMTok: 7.5 });
});
