import OpenAI from "openai";

/**
 * Picks the vendor that actually serves a configured model id.
 *
 * The production endpoints talk to the OpenAI SDK directly rather than going
 * through server/ai/providers (they need streaming, which that abstraction
 * does not expose). That left the admin "AI model" setting able to name any
 * model while every request went to OpenAI, so choosing another vendor's
 * model failed at request time with a 404 instead of at configuration time.
 *
 * OpenRouter's API is OpenAI-compatible down to streaming and
 * response_format, so routing a vendor-prefixed id there keeps every existing
 * call site unchanged.
 */

/** True for ids like "google/gemini-3.1-pro-preview" - OpenRouter's form. */
export function isOpenRouterModel(model: string): boolean {
  return model.includes("/");
}

/** A bare "gemini-*" id, served by Google directly rather than a reseller. */
export function isGeminiModel(model: string): boolean {
  return !isOpenRouterModel(model) && model.startsWith("gemini-");
}

export function clientForModel(model: string): OpenAI {
  if (isGeminiModel(model)) {
    // Google exposes an OpenAI-compatible surface, verified to handle both
    // response_format json_object and streaming, so the call sites are
    // unchanged. Preferred over the same model via OpenRouter because it
    // bills our own Google key rather than a reseller balance.
    return new OpenAI({
      apiKey: process.env.GEMINI_API_KEY,
      baseURL: "https://generativelanguage.googleapis.com/v1beta/openai/",
    });
  }
  if (isOpenRouterModel(model)) {
    return new OpenAI({
      apiKey: process.env.OPENROUTER_API_KEY,
      baseURL: "https://openrouter.ai/api/v1",
      defaultHeaders: {
        // OpenRouter uses these for attribution on its dashboards.
        "HTTP-Referer": "https://victrondesigner.com",
        "X-Title": "VictronDesigner",
      },
    });
  }
  return new OpenAI({ apiKey: process.env.OPENAI_API_KEY });
}

export interface ModelRequestProfile {
  reasoningEffort?: "low" | "medium" | "high";
}

/**
 * Per-model request settings for the primary model. Some models think until
 * they run out of output budget: meta/muse-ember-1.1 at its default effort
 * spent 26k-32k of a 32k budget reasoning and returned no design or a cut-off
 * one (finish_reason "length") on 3 of 5 core designs. At "medium" it finished
 * 5/5 in ~20s (benchmarked 2026-12-18). Models not listed keep their defaults.
 */
const MODEL_REQUEST_PROFILES: Record<string, ModelRequestProfile> = {
  "meta/muse-ember-1.1": { reasoningEffort: "medium" },
  // Benchmarked 2026-12-20, 4 passes x2: low scored 81 in ~22s at ~$0.06 a
  // design; the default scored 80-84 in ~60s at ~$0.13.
  "gemini-4-hydrogen": { reasoningEffort: "low" },
  // At its default effort Helium ran out of output on split-240v. Benchmarked
  // 2026-12-20, 4 passes x2: low scored 82 (10/10 finished, ~19s, ~$0.06 each),
  // medium 83 (~32s, ~$0.09).
  "gemini-4-helium": { reasoningEffort: "low" },
  "gemini-helium": { reasoningEffort: "low" },
  // Same test: at their defaults Qwen ran out of output on 5 of 10 designs and
  // Sonnet scored 73 in ~104s. At medium: Qwen 84 in ~29s, Sonnet 81 in ~54s.
  "qwen/qwen4-35b-a3b": { reasoningEffort: "medium" },
  "anthropic/claude-sonnet-5.5": { reasoningEffort: "medium" },
};

export function modelRequestProfile(model: string): ModelRequestProfile {
  return MODEL_REQUEST_PROFILES[model] ?? {};
}

/** The key a given model needs, so a "no key" guard checks the right one. */
export function hasKeyForModel(model: string): boolean {
  if (isGeminiModel(model)) return Boolean(process.env.GEMINI_API_KEY);
  if (isOpenRouterModel(model)) return Boolean(process.env.OPENROUTER_API_KEY);
  return Boolean(process.env.OPENAI_API_KEY);
}
