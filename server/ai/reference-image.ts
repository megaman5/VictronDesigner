import { createHash } from "node:crypto";
import { modelSupportsVision } from "./schematic-image";

// A picture the user uploaded for the AI to rebuild as a design: a hand
// drawing, a forum wiring diagram, a photo of a panel. The browser shrinks it
// first, so this limit only stops abuse - a 1600px JPEG is ~300-600KB.
const MAX_REFERENCE_IMAGE_BYTES = 6 * 1024 * 1024;
const DATA_URL = /^data:image\/(png|jpeg|webp|gif);base64,([A-Za-z0-9+/=]+)$/;

export interface ReferenceImage {
  dataUrl: string;
  bytes: number;
  sha256: string;
}

/** Validate an uploaded picture. Returns null when none was sent; throws a 400 when it is unusable. */
export function parseReferenceImage(value: unknown): ReferenceImage | null {
  if (value == null || value === "") return null;
  const match = typeof value === "string" ? DATA_URL.exec(value) : null;
  if (!match) throw Object.assign(new Error("The picture must be a PNG, JPEG, WebP or GIF image."), { status: 400 });
  const bytes = Math.floor(match[2].length * 3 / 4);
  if (bytes > MAX_REFERENCE_IMAGE_BYTES) throw Object.assign(new Error("The picture is too large. Use one under 6 MB."), { status: 400 });
  return { dataUrl: value as string, bytes, sha256: createHash("sha256").update(match[2]).digest("hex") };
}

export function referenceImageUnsupported(model: string): string | null {
  return modelSupportsVision(model) ? null : `The current AI model (${model}) cannot read pictures. Describe the system in words instead.`;
}

export const REFERENCE_IMAGE_INSTRUCTIONS = `The first attached picture is the user's own wiring diagram or photo of the system they want. Rebuild it as a design:
- Include every part shown that has a matching component type (batteries, fuses, switches, chargers, inverters, panels, bus bars, monitors, loads). Use the closest type for parts without an exact match, and skip pictures of engines or decoration that carry no wiring.
- Copy what the picture states: battery voltage and Ah, solar watts, model numbers (e.g. "MPPT 100/50", "Orion-Tr 12/12-30", "MultiPlus 12/3000"), fuse and breaker ratings, and wire gauges written beside each cable. Put ratings in the component names.
- Keep the picture's connections (which part wires to which), and add what a safe system needs that the picture leaves out, such as a missing fuse.
- Lay the parts out in roughly the same arrangement as the picture, following the layout rules.
- Data cables (VE.Direct, VE.Can, RJ45) are not power wires; leave them out unless a component has a data terminal for them.
- If the written request and the picture disagree, the written request wins.`;

/**
 * Put the uploaded picture in front of the model's user turn. It is sent on
 * every round, not just the first: repair rounds rebuild the whole design and
 * would otherwise drift away from the drawing they were asked to copy.
 */
export function withReferenceImage(content: string | Array<Record<string, any>>, image: ReferenceImage | null): string | Array<Record<string, any>> {
  if (!image) return content;
  const parts = typeof content === "string" ? [{ type: "text", text: content }] : content;
  return [
    { type: "image_url", image_url: { url: image.dataUrl } },
    { type: "text", text: REFERENCE_IMAGE_INSTRUCTIONS },
    ...parts,
  ];
}
