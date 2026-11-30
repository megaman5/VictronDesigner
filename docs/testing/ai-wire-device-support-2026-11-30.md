# AI Wire device support and request outcomes — 2026-11-30

The follow-up to PR #59 addresses five AI Wire requests logged as unsuccessful after its deployment. All five returned a draft needing review; none recorded a provider failure. Existing pricing edits from the model-watcher thread are excluded from this change.

## Reproduction and proof

- Reproduced the original unsupported Argo FET/Cyrix components with the same small circuits against an isolated copy of main (`81f5ecb`). The new regression tests check isolated charge outputs and returns, both Cyrix states, control-ground demand, current ratings and voltage mismatches, including reversed wire directions.
- Replayed all nine saved post-deployment requests through validation and shared review in memory. No model calls, database writes or feedback status changes were made. The four previously checked drafts still score 94 with no electrical errors or unresolved calculations. The dual-alternator/Argo FET draft moves from score 5 to 94 with no unresolved calculations. The unconnected Cyrix still needs wiring, but no longer produces an unsupported-device calculation.
- The solar draft still reports Isc below operating current. The mixed-system draft still reports missing MPPT output current and three unfused battery branches. The draft with no protection equipment stops after returning its first candidate, since AI Wire cannot add a fuse to the fixed canvas.
- Ran the admin UI in Chromium against the local development server with intercepted fixture API responses. Confirmed separate **Needs review**, **Checked draft**, **Request failed**, **Cancelled**, and **Preflight blocked** badges, and opened the review-draft detail dialog. No page errors. SMTP tests use a mocked transport and verify the review subject/reason; they send no emails.
- Final release suite: 780 passed, 5 skipped (62 test files passed, 1 skipped). The 101 focused tests, TypeScript and production build pass. Both council reviewers approved round 3 at 9/10 on a304e23; the PR bot follow-up below was validated afterward.

A further Orion/MPPT reproduction showed that coupled converter states could still hide charging demand. Converter-fed FETs now explicitly require manual review; their shared return is unresolved rather than incorrectly checked at 33.333A instead of the possible 50A. This narrows automatic coverage to non-converter charging sources. Hitting the FET allocation limit preserves an unrelated bank’s 50A MPPT charging case instead of checking only its 5A load. Fixed Cyrix rating errors stop correction attempts, retained-draft cancellation suppresses email, and a deadline alert explains the time limit.

The PR bot also reproduced a 120A Cyrix overload hidden by two parallel feeders carrying about 100A each. Contact duty now sums signed current at each main terminal within each solver scenario, then keeps the maximum across availability and relay states. Three new tests cover closed/automatic states, reversed wires and a 230A relay where separate cable peaks total about 400A but contact current stays about 200A. Equipment errors found in a closed state remain visible when an open state is unresolved. The initial 95 focused tests pass. A follow-up review caught a battery-less supply island being treated as zero contact duty: these solver results are now excluded, and the Cyrix contact rating explicitly requires manual review. Alternator and converter island tests cover both an empty design and an unrelated battery bank elsewhere; branch demand remains 200A, and the draft cannot be treated as checked.

Two further PR findings are covered by regressions: inverter, Cerbo and DC-load consumers on the FET input network now force manual review instead of receiving the source-current override. Verified conductor ampacity and voltage-drop errors from a closed Cyrix state remain errors alongside an unresolved open-state warning. Only the declared source, isolator and passive wiring parts are accepted on the input network.

## Scope and assumptions

Argo FET supports one declared non-converter charger on its input and isolated, battery-backed outputs. DC-DC converter-fed isolators require manual review. Each output is checked carrying the source's full charge current in turn; batteries are not merged into a shared positive node. More than 32 combinations need manual review. Cyrix contact ratings require a supported battery-backed network; battery-less or otherwise unresolved supply networks require manual review. Cyrix supports 12/24V steady-state operation, checking every open/closed combination for up to four automatic relays. Larger arrangements need a declared state or manual review. Equalisation, start-assist and fault currents remain outside the steady-state model.

GX Touch HDMI/USB are accessory interfaces; power is included in the connected Cerbo supply. Without a declared total power, the supply uses the datasheet's 4.8W at maximum display backlight. Other accessories require a reviewed total power. Missing specifications and protection remain visible; no ratings are invented.

Existing log records are classified for display without rewriting them. Completed review drafts still alert, with a review subject and static stop explanation. Provider/request errors keep failure alerts. Cancellation and preflight checks remain excluded from alert delivery. Aggregate `success` metrics are labelled checked-draft rates, not provider completion rates.

Sources: [Cerbo/GX Touch datasheet](https://www.victronenergy.com/upload/documents/Datasheet-Cerbo-GX-GX-Touch-EN-.pdf), [Cyrix-ct datasheet](https://www.victronenergy.com/upload/documents/Datasheet-Cyrix-ct-120A-230A-EN.pdf), [Argo FET](https://www.victronenergy.com/battery-isolators-and-combiners/argo-fet-battery-isolators).

## Browser evidence

![Distinct request outcomes](ai-wire-device-support-2026-11-30/admin-status.png)

![Needs-review detail](ai-wire-device-support-2026-11-30/admin-detail.png)
