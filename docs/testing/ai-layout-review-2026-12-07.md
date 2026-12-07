# AI layout and electrical review — December 7, 2026

Drawing placement no longer emits review warnings/errors or lowers the electrical quality score. Electrical errors, missing specifications and unsupported calculations remain visible. Drawing metrics are informational. Historical logs are unchanged.

Fit brings the current drawing into the viewport without changing its equipment or wiring. Canvas scroll extents now follow zoom, including at 200%. The existing Recover control remains available for components saved at negative coordinates.

AI Wire now receives a fresh diagram image on its initial and correction calls, as the design iteration flow already does. Images include the full drawing beyond the former 2560×1440 crop limit. Drawings spanning over 3000px add up to four occupied-region detail crops keyed on component centres. These are schematic illustrations rather than pixel-identical screenshots of the canvas. Physical cable lengths still require installation measurements. Five images per call is the upper bound; images increase model input usage. Text-only models and image-render failures retain the text fallback.

A fuse bypass gets a correction pass even when unrelated fixed specifications still need attention. Fixed breaker ratings cannot be changed automatically; generated breakers remain repairable. Existing correction-loop repetition and iteration limits remain in force.

Explicitly requested isolation transformers and RCBOs require separate custom equipment; a passing mention in an AC breaker's label does not fulfill either request. Stale supplied checklists cannot omit these prompt requirements or lower their explicit quantities. A component ID can fulfill only one of the two hardware roles; repeated references to the same role can reuse its equipment. Missing manual hardware does not trigger paid placeholder-generation retries. Manufacturer-specific transformer isolation/earthing and RCBO residual-current behavior remain manual checks even after the hardware is present. No unsupported protection behavior is certified and no ratings are invented.

## Proof

- Original focused regressions: 7 failed, 1 passed before the changes; now pass. Added a direct legacy-validator placement regression afterwards.
- 121 tests in six affected unit/integration files pass before council fixes; the 80-test council-fix selection also passes, including a real Express AI Wire route with mocked provider calls. Both initial and correction calls contain PNG images; the correction image reflects the generated wiring.
- Final full suite: 849 passed, 5 skipped, no failures. TypeScript and isolated production build pass. The unrelated local pricing change is excluded from the build and release.
- Six read-only production replays: the layout-only score of 0 becomes 100; the bypass remains an error and is eligible for correction; removing its specific shortcut clears that bypass without modifying any hardware; the fixed 80A/50A breakers remain blocked for hardware review. Three designs formerly accepted with no isolation transformer now have incomplete transformer/RCBO requirements and a needs-review outcome.
- Chromium at 1600×1100, with mocked authentication and no model calls: Fit shows components at (100,100) and (4800,2800) at 18%, with no unscaled scroll whitespace; at 200% both scroll axes reach the far component. Normal zoom-out stops at 25%; Fit can go lower. No browser errors.

[Fit screenshot](ai-layout-review-2026-12-07/fit.png) · [200% scroll screenshot](ai-layout-review-2026-12-07/zoom-scroll.png) · [Browser recording](ai-layout-review-2026-12-07/browser-proof.webm)

## Council ledger

One read-only round: GPT Sol 8/10, CHANGES; Claude Opus 7/10, CHANGES. A third provider was unavailable. Small findings were fixed locally and regression-tested without starting additional delegates.

- S1: one combined label could fulfill two hardware roles. Fixed with per-component role assignment, including preference for directly named devices.
- S2: explicit manual-device quantities were lost. Fixed numeric quantities and stale-checklist quantity floors.
- C1: unsupported equipment could trigger repeated placeholder-generation calls. Fixed: those unmet requirements stay visible but do not justify retries; the prompt forbids generic custom placeholders. Express-route regression verifies one provider call and a needs-review outcome.
- C2: normal zoom-out jumped from 25% to 1%. Fixed the button floor; browser verified its disabled state at 25%.
- C3: non-electrical manual requirements altered electrical outcome counts. Fixed the electrical status count while retaining the manual findings and needs-review outcome.
- C4: image usage and edge crops. Raised the detail threshold to 3000px and keyed regions on component centres. Full overview always remains present; detail crops are explicitly labelled.
- C5: live dragging outside saved extents can be clipped by the scroll sizer. Deferred as a minor drag-preview follow-up; this change covers Fit and scrolling of saved diagram bounds, and does not add edge auto-scroll.
