import { expect, it, vi } from "vitest";

const rows = vi.hoisted(() => new Map<string, string>());
vi.mock("drizzle-orm", async importOriginal => ({ ...await importOriginal<object>(), eq: (_column: unknown, value: string) => value }));
vi.mock("../../server/db", () => ({ db: {
  select: () => ({ from: () => ({ where: async (key: string) => rows.has(key) ? [{ value: rows.get(key) }] : [] }) }),
  insert: () => ({ values: ({ key, value }: { key: string; value: string }) => ({ onConflictDoUpdate: async () => { rows.set(key, value); } }) }),
} }));
import { appSettingsStorage } from "../../server/app-settings-storage";

it("restarts a comparison only when that task's main model really changes", async () => {
  const trial = [{ model: "gemini-4-helium", percent: 20 }];
  const old = "2026-12-01T00:00:00.000Z";
  const since = async () => (await appSettingsStorage.getModelMix()).since;
  await appSettingsStorage.setAIModel("gemini-4-hydrogen");
  await appSettingsStorage.setModelMix({ design: trial, wire: trial, since: { design: old, wire: old } });

  await appSettingsStorage.setAIModel("gemini-4-hydrogen");
  expect(await since()).toEqual({ design: old, wire: old });

  await appSettingsStorage.setAIWireModel("meta/muse-ember-1.1");
  expect((await since())?.design).toBe(old);
  expect((await since())?.wire).not.toBe(old);

  // AI Wire has its own model now, so the main one no longer affects it.
  await appSettingsStorage.setModelMix({ design: trial, wire: trial, since: { design: old, wire: old } });
  await appSettingsStorage.setAIModel("gemini-4-neon");
  expect((await since())?.design).not.toBe(old);
  expect((await since())?.wire).toBe(old);
});
