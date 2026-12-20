import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const create = vi.hoisted(() => vi.fn());
vi.mock("../../server/ai/model-client", async importOriginal => ({
  ...await importOriginal<typeof import("../../server/ai/model-client")>(),
  clientForModel: () => ({ chat: { completions: { create } } }),
}));
import { parseStoredMix, pickModel, summarizeTrials, validateMix, withStartDates, type TrialRow } from "../../server/ai/model-mix";
import { AISession, AI_FALLBACK_MIN_MS, AI_FALLBACK_MODEL } from "../../server/ai/fallback";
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
    const at = (roll: number) => pickModel(list, main, () => roll);
    expect(at(0)).toEqual({ model: "gemini-4-helium", arm: "trial" });
    expect(at(0.199)).toEqual({ model: "gemini-4-helium", arm: "trial" });
    expect(at(0.2)).toEqual({ model: "qwen/qwen4-35b-a3b", arm: "trial" });
    expect(at(0.3)).toEqual({ model: main, arm: "main" });
  });
  it("never marks requests as part of a trial when no trial model can run", () => {
    expect(pickModel([], main)).toEqual({ model: main });
    expect(pickModel([{ model: main, percent: 50 }], main, () => 0)).toEqual({ model: main });
    vi.stubEnv("OPENROUTER_API_KEY", "");
    expect(pickModel([list[1]], main, () => 0)).toEqual({ model: main });
  });
});

describe("validateMix", () => {
  const error = (design: unknown) => (validateMix({ design, wire: [] }) as { error?: string }).error;
  it("accepts a good mix and refuses ones that could cost or break something", () => {
    expect(validateMix({ design: list, wire: [] })).toEqual({ mix: { design: list, wire: [] } });
    expect(error([{ model: "made-up/model", percent: 10 }])).toMatch(/no price/);
    expect(error([{ model: "gpt-5.4", percent: 10 }])).toMatch(/No API key/);
    expect(error([{ model: "claude-sonnet-5", percent: 10 }])).toMatch(/needs its vendor/);
    expect(error([{ model: "kimi-k3", percent: 10 }])).toMatch(/needs its vendor/);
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

it("cuts off a trial model that thinks until time runs out, so the backup still fits", async () => {
  vi.useFakeTimers();
  const answer = { model: AI_FALLBACK_MODEL, choices: [{ delta: { content: "{}" } }] };
  create.mockImplementationOnce(async (_body: unknown, { signal }: { signal: AbortSignal }) => (async function* () {
    while (!signal.aborted) {
      await new Promise(resolve => setTimeout(resolve, 5_000));
      yield { choices: [{ delta: {} }] };
    }
    // Like the real SDK, an aborted stream just ends.
  })());
  create.mockResolvedValueOnce((async function* () { yield answer; })());
  const session = new AISession("qwen/qwen4-35b-a3b");
  session.mixArm = "trial";
  session.deadline = Date.now() + 280_000;
  const chunks: unknown[] = [];
  const done = (async () => { for await (const chunk of await session.create({ model: "x", messages: [], stream: true })) chunks.push(chunk); })();
  await vi.advanceTimersByTimeAsync(280_000 - AI_FALLBACK_MIN_MS + 5_000);
  await done;
  expect(chunks.at(-1)).toEqual(answer);
  expect(session.metadata.aiRouting.primaryFailure).toMatch(/still working when time ran out/);
});

it("lets a trial model with a draft use the whole run, as the main model can", async () => {
  vi.useFakeTimers();
  create.mockResolvedValueOnce((async function* () {
    for (let i = 0; i < 50; i++) { await new Promise(resolve => setTimeout(resolve, 5_000)); yield { choices: [{ delta: { content: "x" } }] }; }
  })());
  const session = new AISession("qwen/qwen4-35b-a3b");
  session.mixArm = "trial";
  session.hasDraft = true;
  session.deadline = Date.now() + 280_000;
  const done = (async () => { for await (const _ of await session.create({ model: "x", messages: [], stream: true })); })();
  await vi.advanceTimersByTimeAsync(250_000);
  await done;
  expect(session.usedFallback).toBe(false);
});

describe("withStartDates", () => {
  const now = new Date("2026-12-20T12:00:00Z");
  it("restarts only the task that changed, and keeps the date when a mix is turned off", () => {
    const old = { design: list, wire: list, since: { design: "2026-12-01", wire: "2026-12-01" } };
    expect(withStartDates({ design: [list[0]], wire: list }, old, [], now).since).toEqual({ design: now.toISOString(), wire: "2026-12-01" });
    expect(withStartDates(old, old, ["wire"], now).since).toEqual({ design: "2026-12-01", wire: now.toISOString() });
    expect(withStartDates({ design: [], wire: [] }, old, [], now).since).toEqual(old.since);
  });
});

describe("summarizeTrials", () => {
  const row = (patch: Partial<TrialRow> = {}): TrialRow => ({
    createdAt: new Date("2026-12-20"), action: "iterate-design", userId: "a", success: true, errorMessage: null, qualityScore: 90, durationMs: 10_000, costUsd: 0.1,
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
  it("ignores requests from before the current mix", () => {
    const startedBefore = row({ createdAt: new Date("2026-12-15T00:00:05Z"), durationMs: 10_000 });
    const rows = [row({ createdAt: new Date("2026-12-10") }), startedBefore, row(), row({ action: "wire-components", createdAt: new Date("2026-12-10") })];
    expect(summarizeTrials(rows, { design: "2026-12-15T00:00:00Z" }).map(r => [r.task, r.requests])).toEqual([["design", 1], ["wire", 1]]);
  });
});

it("doubles the backup model's price on January 1, 2027", () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-31T23:59:59Z"));
  expect(lookupPrice("gemini-3.8-flash")).toMatchObject({ inputPerMTok: 0.75, outputPerMTok: 3.75 });
  vi.setSystemTime(new Date("2027-01-01T00:00:00Z"));
  expect(lookupPrice("gemini-3.8-flash")).toMatchObject({ inputPerMTok: 1.5, outputPerMTok: 7.5 });
});
