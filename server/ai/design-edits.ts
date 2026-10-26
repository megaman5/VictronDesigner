// Repair passes used to make the model retype the whole design to fix one
// cable. In 130 logged repair passes (Aug-Oct 2026) errors went up in 27 -
// parts that were right got broken while being copied out again - and a pass
// took ~43s median. Now a repair pass answers with a short list of edits that
// the server applies to the best design so far; anything not edited stays
// exactly as it was. When the design is too far gone for edits the model can
// still start over by sending a complete new design instead.

export type RepairMode = "edits" | "rewrite";

/** Production repair mode. "rewrite" restores the old whole-design passes. */
// Benchmarked 2026-10-26 (core-designs, Argon, 2 repeats, up to 4 passes):
// edits mean 94.3 vs 92.9, cost $0.68 vs $1.00, p95 81s vs 142s; rewrite
// passes dropped alternator-charging from 71 to 38 and 62 to 4.
export const AI_REPAIR_MODE: RepairMode = "edits";

interface Design { components: any[]; wires: any[] }

export interface EditOutcome {
  /** "edits" when an edit list was applied, "start-over" when a complete design came back. */
  kind: "edits" | "start-over";
  applied: string[];
  rejected: string[];
  reason?: string;
}

export const EDIT_REPAIR_INSTRUCTIONS = `Reply with a list of EDITS to the design above, not the whole design. Every part and wire you do not edit stays exactly as it is - same id, position, properties and length. Reply with JSON only:
{"edits": [ ... ], "description": "one line saying what you changed"}

Edit operations (use the ids from the design above; wires are named by their "id"):
- {"op": "add_component", "component": {"id", "type", "name", "x", "y", "properties"}}
- {"op": "remove_component", "id": "..."}  (its wires are removed too)
- {"op": "move_component", "id": "...", "x": 0, "y": 0}
- {"op": "update_component", "id": "...", "name": "...", "properties": {...}}  (properties are merged; only list what changes)
- {"op": "add_wire", "wire": {"fromComponentId", "fromTerminal", "toComponentId", "toTerminal", "polarity", "gauge", "length"}}
- {"op": "remove_wire", "id": "..."}
- {"op": "update_wire", "id": "...", "fromComponentId"?, "fromTerminal"?, "toComponentId"?, "toTerminal"?, "polarity"?, "gauge"?, "length"?}

Make only the edits the request and any listed problems need. To put a part in the middle of an existing wire (e.g. a fuse), remove that wire and add two new ones.

START OVER only if the design is too broken to fix with edits (wrong overall structure, or most of the wiring is wrong): then reply instead with {"start_over": true, "reason": "why", "components": [...], "wires": [...], "description": "..."} - a complete new design in the usual format.`;

/**
 * The user turn for an edit-mode pass: a repair pass ("Previous best design")
 * or the first pass of a change to a design already on the canvas.
 */
export function editRepairRequest(request: string, previous: Design, feedback: string, heading = "Previous best design"): string {
  return `${request}\n\n${heading}:\n${JSON.stringify({ components: previous.components, wires: previous.wires })}${feedback}\n\n${EDIT_REPAIR_INSTRUCTIONS}`;
}

export const CANVAS_DESIGN_HEADING = "Current design on the user's canvas (change it as the request asks; keep every id, position, property and wire length the request does not touch)";

/** First pass of a change to an existing design, when repairs rewrite whole designs. */
export function canvasRewriteRequest(request: string, canvas: Design): string {
  return `${request}\n\n${CANVAS_DESIGN_HEADING}:\n${JSON.stringify({ components: canvas.components, wires: canvas.wires })}\n\nReturn the COMPLETE updated design, including every unchanged part and wire.`;
}

/** True when a parsed reply is an edit list rather than a complete design. */
export function isEditReply(parsed: any): boolean {
  return Boolean(parsed && typeof parsed === "object" && Array.isArray(parsed.edits) && !parsed.start_over);
}

/** Pull the JSON object out of a reply (bare, or in a ```json fence). */
export function parseRepairReply(content: string): any {
  const fenced = content.match(/```(?:json)?\s*([\s\S]*?)```/);
  const text = fenced?.[1] ?? content;
  const start = text.indexOf("{"), end = text.lastIndexOf("}");
  try { return JSON.parse(start >= 0 && end >= start ? text.slice(start, end + 1) : text); }
  catch { return null; }
}

const WIRE_FIELDS = ["fromComponentId", "fromTerminal", "toComponentId", "toTerminal", "polarity", "gauge", "length"] as const;
const finite = (v: unknown) => typeof v === "number" && Number.isFinite(v);

/**
 * Apply an edit list to a copy of `base`. Edits that name something that does
 * not exist, or are malformed, are skipped and reported so the next pass can
 * be told exactly which ones failed.
 */
export function applyDesignEdits(base: Design, edits: unknown[]): { design: Design; outcome: EditOutcome } {
  const components = base.components.map(c => ({ ...c, properties: { ...(c.properties ?? {}) } }));
  let wires = base.wires.map(w => ({ ...w }));
  const applied: string[] = [], rejected: string[] = [];
  const byId = (id: unknown) => components.find(c => c.id === id);
  const label = (id: unknown) => byId(id)?.name ?? String(id);
  let newWire = 0;

  for (const raw of edits) {
    const e = raw as any;
    const op = e?.op;
    const reject = (why: string) => rejected.push(`${op ?? "unknown op"}${e?.id ? ` ${e.id}` : ""}: ${why}`);
    if (!e || typeof e !== "object") { rejected.push(`not an edit: ${JSON.stringify(raw)?.slice(0, 80)}`); continue; }

    switch (op) {
      case "add_component": {
        const c = e.component;
        if (!c || typeof c.id !== "string" || typeof c.type !== "string" || !finite(c.x) || !finite(c.y)) { reject("needs a component with id, type, x and y"); break; }
        if (byId(c.id)) { reject(`id "${c.id}" is already used`); break; }
        components.push({ ...c, name: c.name ?? c.type, properties: { ...(c.properties ?? {}) } });
        applied.push(`added ${c.name ?? c.type}`);
        break;
      }
      case "remove_component": {
        const c = byId(e.id);
        if (!c) { reject("no such component"); break; }
        components.splice(components.indexOf(c), 1);
        const before = wires.length;
        wires = wires.filter(w => w.fromComponentId !== c.id && w.toComponentId !== c.id);
        applied.push(`removed ${c.name}${before > wires.length ? ` and its ${before - wires.length} wire(s)` : ""}`);
        break;
      }
      case "move_component": {
        const c = byId(e.id);
        if (!c) { reject("no such component"); break; }
        if (!finite(e.x) || !finite(e.y)) { reject("needs numeric x and y"); break; }
        c.x = e.x; c.y = e.y;
        applied.push(`moved ${c.name}`);
        break;
      }
      case "update_component": {
        const c = byId(e.id);
        if (!c) { reject("no such component"); break; }
        if (typeof e.name === "string") c.name = e.name;
        if (e.properties && typeof e.properties === "object") Object.assign(c.properties, e.properties);
        if (finite(e.x) && finite(e.y)) { c.x = e.x; c.y = e.y; }
        applied.push(`updated ${c.name}`);
        break;
      }
      case "add_wire": {
        const w = e.wire;
        if (!w || !byId(w.fromComponentId) || !byId(w.toComponentId)) { reject(`wire ends must be existing components (got ${w?.fromComponentId} -> ${w?.toComponentId})`); break; }
        let id = typeof w.id === "string" && !wires.some(x => x.id === w.id) ? w.id : "";
        while (!id || wires.some(x => x.id === id)) id = `wire-edit-${++newWire}`;
        wires.push({ ...w, id });
        applied.push(`added wire ${label(w.fromComponentId)} -> ${label(w.toComponentId)}`);
        break;
      }
      case "remove_wire": {
        const i = wires.findIndex(w => w.id === e.id);
        if (i < 0) { reject("no such wire"); break; }
        const [w] = wires.splice(i, 1);
        applied.push(`removed wire ${label(w.fromComponentId)} -> ${label(w.toComponentId)}`);
        break;
      }
      case "update_wire": {
        const w = wires.find(x => x.id === e.id);
        if (!w) { reject("no such wire"); break; }
        if ((e.fromComponentId && !byId(e.fromComponentId)) || (e.toComponentId && !byId(e.toComponentId))) { reject("wire ends must be existing components"); break; }
        for (const f of WIRE_FIELDS) if (e[f] !== undefined) w[f] = e[f];
        applied.push(`changed wire ${label(w.fromComponentId)} -> ${label(w.toComponentId)}`);
        break;
      }
      default:
        reject("unknown operation");
    }
  }
  return { design: { components, wires }, outcome: { kind: "edits", applied, rejected } };
}

/** Repair feedback line telling the next pass which edits were skipped. */
export function rejectedEditsFeedback(outcome: EditOutcome | undefined): string {
  if (!outcome?.rejected.length) return "";
  return `\n\nTHESE EDITS FROM YOUR LAST REPLY COULD NOT BE APPLIED:\n${outcome.rejected.join("\n")}`;
}

/** One line for the progress window and logs. */
export function summarizeEdits(outcome: EditOutcome): string {
  if (outcome.kind === "start-over") return `Started over${outcome.reason ? `: ${outcome.reason}` : ""}`;
  const n = outcome.applied.length;
  return `${n} edit${n === 1 ? "" : "s"}${outcome.rejected.length ? `, ${outcome.rejected.length} skipped` : ""}`;
}
