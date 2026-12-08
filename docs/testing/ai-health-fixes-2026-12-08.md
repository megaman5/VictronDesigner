# AI health fixes — December 8, 2026

## Scope

- Remove numerical fuse suggestions from the unfused-battery warning. An unresolved branch estimate previously became zero amps and selected the catalogue minimum (30A), even on a design with an 8000VA Quattro. The unfused-cable error remains. Required fuse type, rating and cable coordination need equipment-specific verification.
- Permit the existing validator's explicit AC ground-gauge mismatch to receive a correction pass before stopping for unrelated fixed specifications. The existing fuse-bypass exception remains. Hardware ratings are preserved; missing AC demand, multiple inverter sources and unsupported calculations still prevent a checked result. Existing iteration/repetition limits remain.
- Direct requests to open or inspect private Claude, ChatGPT or Gemini projects receive a 422 clarification before model use or design processing. The guard covers the production Dutch question and common English access requests; it is deliberately not a general natural-language intent classifier. Ordinary local design instructions, explicitly pasted details, reference screenshots and first-person accounts of reading a project remain supported. The model is told to use only supplied prompt/image/canvas content. The UI displays the actionable response without replacing the canvas.
- Record these clarifications as blocked, with zero iterations, rather than as provider failures. Existing failure-alert classification suppresses email delivery.

No logs or feedback are edited or deleted. The unrelated local pricing change is excluded from the release.

## Proof

- Before changes: seven focused regressions failed and four controls passed.
- After changes: 64 tests across the affected unit/integration selections passed, including 14 new unit cases. Four real Express endpoint tests with mocked providers verify 422, zero provider calls and zero logged iterations. Another verifies a ground correction, unchanged equipment and the remaining fixed-equipment stop. The email test verifies clarification suppression.
- Three read-only production replays: both battery protection errors remain without the numerical hint; all three ground mismatch errors clear while fixed equipment and the manual stop remain; the ambiguous access request is rejected before processing its existing design.
- Chromium at 1600×1100 with mocked auth/AI response: protection warning is visible without a 30A recommendation; the real error-response UI displays the clarification, preserves both components and their positions, and produces no browser errors or paid provider calls. Backend guard behavior is independently covered by the Express endpoint tests.
- Final full suite: 885 passed, 5 skipped, no failures. After council fixes: 86 tests across five affected selections pass, including pasted details, screenshots and negated-access controls. TypeScript passes. Isolated production build excludes the unrelated pricing edit.

[Protection screenshot](ai-health-fixes-2026-12-08/protection.png) · [Clarification screenshot](ai-health-fixes-2026-12-08/clarification.png) · [Browser recording](ai-health-fixes-2026-12-08/browser-proof.webm)

## Council ledger

One read-only round: GPT Sol 8.5/10, CHANGES; Claude Opus 7/10, CHANGES. A third provider was unavailable. Small findings were fixed locally and regression-tested without starting another delegate round.

- S1 / C1: direct-access matching also blocked pasted content. Fixed narrow supplied-details and first-person-context exceptions plus reference-image handling. Added all reviewer examples to unit and actual Express route tests. Invalid images still fail normal validation; actual direct-access questions remain blocked.
- C3: a negation later in a sentence could be missed. Fixed prefix negation handling; it does not bypass an access request merely because the user asks not to change anything afterwards.
- C2: additional access phrasings/languages remain a follow-up. This is a targeted guard for the observed request, not a general intent parser.
- C4: an unsuccessful ground repair can stop on repetition/no-progress before reaching the fixed-spec stop. Accepted existing bounded-loop behavior; remaining hardware blockers and all review issues stay visible.
- C5: numerical unfused-battery hints are removed for all such warnings, intentionally avoiding reliance on ambiguous battery graph cuts. Actual protection errors and declared ratings remain.
- C6: retain the fixture screenshots and recording as the browser proof required by the release workflow; they contain no private customer identity or credentials.

## PR review follow-up

- Automated review found that contractions and parenthesized pasted-content descriptions still returned clarification. Both supplied examples plus curly-apostrophe and expanded-have controls failed before the fix (4 failed, 20 passed).
- The supplied-content suffix now accepts these forms. Both reviewer examples also pass through the real Express endpoint with a mocked provider; direct private-access and invalid-image controls remain covered.
- Full suite: 885 passed, 5 skipped. Focused checks: 86 passed. TypeScript and isolated production build passed. No paid model calls or database writes.
