import { z } from "zod";
import { aiRequestOutcome } from "../../shared/ai-request-outcome";
import { hasKeyForModel } from "./model-client";
import { isPriced } from "./pricing";

/**
 * Shares real requests between the main model and a few trial models, so they
 * can be compared on real work instead of only on the benchmark's few designs.
 *
 * Each trial model gets a percentage of one task's requests; the main model
 * gets the rest. Who gets what is random, and only requests made while a mix is
 * on are compared, so every model faces the same kind of work.
 */
export type MixTask = "design" | "wire";
export type MixArm = "main" | "trial";
export interface MixEntry { model: string; percent: number }
export type ModelMix = Record<MixTask, MixEntry[]> & {
  /** When each task's mix last changed (ISO); only later requests are compared. */
  since?: Partial<Record<MixTask, string>>;
};

/** The main model always keeps at least this share, as the yardstick. */
const MAIN_MIN_PERCENT = 20;

const entries = z.array(z.object({
  model: z.string().trim().min(1, "Enter a model name"),
  percent: z.number().int("Use whole percentages").min(1, "Each share must be at least 1%"),
}));
const mixSchema = z.object({ design: entries, wire: entries });
const storedMixSchema = mixSchema.extend({
  since: z.object({ design: z.string().optional(), wire: z.string().optional() }).optional(),
});

export function parseStoredMix(value: string | null): ModelMix {
  if (value) {
    try {
      return storedMixSchema.parse(JSON.parse(value));
    } catch (error) {
      console.error("[model-mix] Ignoring an unreadable ai_model_mix setting:", error);
    }
  }
  return { design: [], wire: [] };
}

export function validateMix(input: unknown): { mix: ModelMix } | { error: string } {
  const parsed = mixSchema.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  for (const list of [parsed.data.design, parsed.data.wire]) {
    const models = list.map(entry => entry.model);
    const repeated = models.find((model, index) => models.indexOf(model) !== index);
    if (repeated) return { error: `${repeated} is listed twice` };
    if (list.reduce((sum, entry) => sum + entry.percent, 0) > 100 - MAIN_MIN_PERCENT) {
      return { error: `Trial models can share at most ${100 - MAIN_MIN_PERCENT}%; the main model keeps the rest` };
    }
    for (const model of models) {
      // Spending caps count an unpriced request as unknown, so it would be free
      // to the user's allowance but not to us.
      if (!isPriced(model)) return { error: `${model} has no price yet. Add it to server/ai/pricing.ts first` };
      // Any other bare name would be sent to OpenAI, which does not serve it.
      if (!model.includes("/") && !/^(gpt-|o1|o3|gemini-)/.test(model)) {
        return { error: `${model} needs its vendor in front, like vendor/${model}` };
      }
      if (!hasKeyForModel(model)) return { error: `No API key is set up for ${model}` };
    }
  }
  return { mix: parsed.data };
}

/**
 * Restarts a task's comparison when its mix or main model changes: a model
 * added later would otherwise be judged against weeks of requests it never had
 * a chance at.
 * Turning a mix off keeps the date, so its results stay readable.
 */
export function withStartDates(next: ModelMix, previous: ModelMix, mainChanged: MixTask[] = [], now = new Date()): ModelMix {
  const since = { ...previous.since };
  for (const task of ["design", "wire"] as const) {
    const changed = mainChanged.includes(task) || JSON.stringify(next[task]) !== JSON.stringify(previous[task]);
    if (next[task].length && changed) since[task] = now.toISOString();
  }
  return { design: next.design, wire: next.wire, since };
}

export function pickModel(
  list: MixEntry[], main: string, random: () => number = Math.random,
): { model: string; arm?: MixArm } {
  const usable = list.filter(entry => entry.model !== main && isPriced(entry.model) && hasKeyForModel(entry.model));
  if (!usable.length) return { model: main };
  let roll = random() * 100;
  for (const entry of usable) {
    if (roll < entry.percent) return { model: entry.model, arm: "trial" };
    roll -= entry.percent;
  }
  return { model: main, arm: "main" };
}

export interface TrialRow {
  createdAt: Date;
  action: string;
  userId: string | null;
  success: boolean;
  errorMessage: string | null;
  qualityScore: number | null;
  durationMs: number;
  costUsd: number | null;
  stopReason: string | null;
  abortCause: string | null;
  runStatus: unknown;
  aiRouting: { primaryModel: string; mixArm: MixArm; usedFallback?: boolean; abortCause?: string };
}

export interface TrialSummary {
  task: MixTask;
  model: string;
  /** Finished requests: cancelled and blocked ones are left out. */
  requests: number;
  users: number;
  passed: number;
  needsReview: number;
  failed: number;
  /** The assigned model gave up and the backup answered; never counted as passed. */
  neededBackup: number;
  cancelled: number;
  averageScore: number | null;
  medianSeconds: number | null;
  p95Seconds: number | null;
  averageCostUsd: number | null;
  /** Requests whose cost could not be worked out; left out of the average. */
  unknownCost: number;
}

const average = (values: number[]) => values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null;
function percentile(values: number[], p: number): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.max(0, Math.ceil(sorted.length * p) - 1)];
}

/** Credits each request to the model it was assigned, whoever ended up answering. */
export function summarizeTrials(rows: TrialRow[], since: ModelMix["since"] = {}): TrialSummary[] {
  const groups = new Map<string, TrialRow[]>();
  for (const row of rows) {
    const task: MixTask = row.action === "wire-components" ? "wire" : "design";
    const start = since[task];
    // Rows are dated when the request ends; what counts is when it began.
    if (start && row.createdAt.getTime() - row.durationMs < Date.parse(start)) continue;
    const key = `${task}|${row.aiRouting.primaryModel}`;
    groups.set(key, [...(groups.get(key) ?? []), row]);
  }
  const outcome = (row: TrialRow) => aiRequestOutcome({
    success: row.success, errorMessage: row.errorMessage ?? undefined,
    response: {
      stopReason: row.stopReason ?? undefined, abortCause: row.abortCause ?? undefined,
      runStatus: row.runStatus ?? undefined, _debug: { aiRouting: row.aiRouting },
    },
  });
  return Array.from(groups, ([key, group]) => {
    const split = key.indexOf("|");
    const finished = group.filter(row => !["cancelled", "blocked"].includes(outcome(row)));
    const own = finished.filter(row => !row.aiRouting.usedFallback);
    const count = (name: string) => own.filter(row => outcome(row) === name).length;
    const seconds = finished.map(row => row.durationMs / 1000);
    const costs = finished.flatMap(row => row.costUsd === null ? [] : [row.costUsd]);
    return {
      task: key.slice(0, split) as MixTask, model: key.slice(split + 1),
      requests: finished.length, users: new Set(finished.map(row => row.userId)).size,
      passed: count("checked-draft"), needsReview: count("needs-review"), failed: count("failed"),
      neededBackup: finished.length - own.length,
      cancelled: group.filter(row => outcome(row) === "cancelled").length,
      averageScore: average(own.flatMap(row => row.qualityScore === null ? [] : [row.qualityScore])),
      medianSeconds: percentile(seconds, 0.5), p95Seconds: percentile(seconds, 0.95),
      averageCostUsd: average(costs), unknownCost: finished.length - costs.length,
    };
  }).sort((a, b) => a.task.localeCompare(b.task) || b.requests - a.requests);
}
