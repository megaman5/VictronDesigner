import { db } from "./db";
import { appSettings } from "@shared/schema";
import { eq } from "drizzle-orm";
import { parseStoredMix, withStartDates, type ModelMix } from "./ai/model-mix";

// Fallback when the ai_model setting is absent (a fresh database). Kept in
// step with the configured default so a new deployment does not quietly run
// the model the benchmarks rejected - gpt-5.4 scored 65.6 with a 58% pass
// rate against gemini-3.8-flash's 92.0 / 100%. gemini-4-argon took over on
// 2026-10-24: on core-designs it finished 9/10 full designs (flash 7/10) in
// ~101s median (flash ~158s) at ~$0.05 each (flash ~$0.07). Google retired
// Argon on 2026-12-15 (silently redirected to gemini-4-carbon), so
// gemini-4-hydrogen took over on 2026-12-17: on core-designs it scored 81
// with 5/5 finished (carbon 70, astra 74, neon 2/5 within 180s), and on
// ai-regressions 85 at ~11s per case. flash stays the backup model, so a
// primary failure falls to a different model.
export const DEFAULT_AI_MODEL = "gemini-4-hydrogen";
export const DEFAULT_WIRE_ROUTING_STYLE = "orthogonal";
export const WIRE_ROUTING_STYLE_VALUES = ["orthogonal", "rounded", "curved", "straight"];

class AppSettingsStorage {
  async get(key: string): Promise<string | null> {
    const [result] = await db.select()
      .from(appSettings)
      .where(eq(appSettings.key, key));

    return result?.value || null;
  }

  async set(key: string, value: string): Promise<void> {
    await db.insert(appSettings)
      .values({ key, value, updatedAt: new Date() })
      .onConflictDoUpdate({
        target: appSettings.key,
        set: { value, updatedAt: new Date() },
      });
  }

  async getAIModel(): Promise<string> {
    return await this.get("ai_model") || DEFAULT_AI_MODEL;
  }

  async setAIModel(model: string): Promise<void> {
    await this.changeMainModel("ai_model", model);
  }

  // AI Wire (wiring parts already on the canvas) can use its own model. A
  // cheap fast model can match the main one there while being weaker at whole
  // designs: on Dec 18 meta/muse-ember-1.1 tied gemini-4-hydrogen on
  // ai-regressions (91.2 vs 91.0) at ~1/3 the time and ~1/35th the cost, but
  // scored 68 vs ~82 on core-designs. Unset (or saved empty) follows ai_model.
  async getAIWireModelSetting(): Promise<string | null> {
    return await this.get("ai_wire_model");
  }

  async getAIWireModel(): Promise<string> {
    return await this.getAIWireModelSetting() || await this.getAIModel();
  }

  async setAIWireModel(model: string): Promise<void> {
    await this.changeMainModel("ai_wire_model", model);
  }

  /** Saves a main model and restarts the comparison of each task it changes. */
  private async changeMainModel(key: "ai_model" | "ai_wire_model", model: string): Promise<void> {
    const mains = () => Promise.all([this.getAIModel(), this.getAIWireModel()]);
    const before = await mains();
    await this.set(key, model);
    const after = await mains();
    const changed = (["design", "wire"] as const).filter((_, index) => before[index] !== after[index]);
    const mix = await this.getModelMix();
    if (changed.some(task => mix[task].length)) await this.setModelMix(withStartDates(mix, mix, changed));
  }

  // Trial models that share real requests with the main ones (server/ai/model-mix.ts).
  async getModelMix(): Promise<ModelMix> {
    return parseStoredMix(await this.get("ai_model_mix"));
  }

  async setModelMix(mix: ModelMix): Promise<void> {
    await this.set("ai_model_mix", JSON.stringify(mix));
  }

  // Per-user disclaimer acceptance (stores the accepted version string).
  async getUserDisclaimer(userId: string): Promise<string | null> {
    return await this.get(`disclaimer:${userId}`);
  }

  async setUserDisclaimer(userId: string, version: string): Promise<void> {
    await this.set(`disclaimer:${userId}`, version);
  }

  // Whether the (beta) wire routing style selector is shown in the designer.
  async getWireRoutingSelectorEnabled(): Promise<boolean> {
    const value = await this.get("wire_routing_selector_enabled");
    // Default ON so the feature is available out of the box.
    return value === null ? true : value === "true";
  }

  async setWireRoutingSelectorEnabled(enabled: boolean): Promise<void> {
    await this.set("wire_routing_selector_enabled", enabled ? "true" : "false");
  }

  // The default wire routing style for new sessions (per-user choice is stored
  // client-side and overrides this default).
  async getDefaultWireRoutingStyle(): Promise<string> {
    const value = await this.get("default_wire_routing_style");
    return value && WIRE_ROUTING_STYLE_VALUES.includes(value) ? value : DEFAULT_WIRE_ROUTING_STYLE;
  }

  async setDefaultWireRoutingStyle(style: string): Promise<void> {
    await this.set("default_wire_routing_style", style);
  }
}

export const appSettingsStorage = new AppSettingsStorage();
