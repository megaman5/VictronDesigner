# Daily AI findings: fixes and verification

The November health checks found drafts that changed the requested electrical duty to satisfy checks, incomplete drafts logged as successes, and missing interfaces represented only by names or properties.

Implemented changes:

- Preserve component voltage and prevent automatic correction passes from reducing requested load duty or battery capacity, including edit-list repairs. Generated protection ratings can be repaired and capacity can increase; explicitly fixed equipment stays unchanged. Preserve custom hardware definitions while permitting requested placement changes, disconnects and rewiring. Restore omitted custom connections only when neither endpoint has a proposed replacement connection; existing fan-out is retained.
- Extract an explicit main system/bank voltage, keep it in returned documents, and reconcile stale saved requirements after manual project-voltage changes. Mixed battery domains no longer trigger automatic project-voltage changes.
- Trace DC voltage through passive terminals and keep converter input/output separate. Count series battery strings once and exclude other-voltage banks from the main capacity checklist.
- Size loads using the largest declared watts, amps or peak duty. Expose peak current separately from daily running hours. Runtime estimates are informational, grouped by nominal bank voltage, and explicitly exclude inverter demand/losses; they are not a complete energy budget.
- Identify actual wires on a protection bypass, flag unfused parallel battery branches, and distinguish Lynx fused ports from its unfused bus ports. Do not interchange Lynx Distributor fuse slots with bus terminals during normalization. Touching component edges are not overlaps; adjacent Lynx modules do not get spacing warnings.
- Require actual monitoring interfaces and add GX Touch and resistive tank sender parts, ports and symbols. Validate HDMI/USB pairs, resistive sender signal/return pairs, and incompatible data-to-power connections. Existing data cable serialization retains its ground-colored polarity; terminal types distinguish its electrical domain.
- Leave remote-control, mounting and manufacturer-approval claims for explicit manual review. Generated prose cannot certify an installation.
- Distinguish unchecked layout drafts from electrical drafts. Unsupported current estimates become unresolved warnings and cannot drive automatic repairs. Final review scores are bounded by remaining errors and unmet requirements. Fixed-equipment rating conflicts stop retries.
- Preserve practical metric cable sizes and display their actual area. Support configurable `AI_FALLBACK_MODEL`; routing metadata identifies whether backup service is independent of the primary. Retain the benchmarked default backup rather than silently select an unproven provider/model.
- Request usage on primary streams as well as fallback streams; derive stored token totals from provider usage. Capture usage before rejecting empty/error responses. If any response-producing attempt omits usage, totals and cost remain unknown while known subtotals stay in debugging metadata. Report retained drafts after provider failures/deadlines as incomplete, including their stop reason.
- Fix outstanding PR findings: normalized wire IDs reach shared analysis, and clearing a canvas detaches cloud identity before autosave.

Verification uses focused unit/integration regressions, the repository suite, TypeScript, production build, and a real Chromium session against a local development server using placeholder credentials. No live model requests, feedback changes, or production database writes are part of testing.

The browser session drags the new parts from the library, inspects their symbols/terminals, loads a deterministic fixture through CDP `loadedFeedbackState`, edits peak current independently of daily hours, checks metric labels, restores metric preferences when a saved document is loaded, and reviews anonymous wires with distinct normalized IDs. Screenshots and a recording are stored alongside this report after the run.

Manufacturer references used for the interface models:

- [Cerbo GX: supported third-party products](https://www.victronenergy.com/media/pg/Cerbo_GX/en/connecting-supported-non-victron-products.html): direct tank inputs support resistive senders; voltage/current sensors need an interface.
- [Cerbo GX installation](https://www.victronenergy.com/media/pg/Cerbo_GX/en/installation.html): GX Touch uses HDMI plus USB power.

Limitations: PV input-current compatibility is checked only when a manufacturer PV input-current limit is declared; battery-side MPPT output current cannot replace that rating. Missing PV input limits require datasheet review. Runtime is an estimate rather than installation approval; remote control requires a manufacturer-specific circuit. A separate-provider backup can be configured, but no new provider was selected or benchmarked in this task. The council catalog exposes only Codex and Claude; the third provider required for a full three-provider council is unavailable.

The council reproductions also cover converter-island peak duty, Quattro DC voltage checks, repairable generated fuse ratings, BMV/custom data links, first-edit custom preservation (including nested rotation/mirrors, fan-out and load-side rewiring), saved-layout-to-AI-Wire transitions, auxiliary battery voltage wording, equivalent continuous watts/amps requirements (peaks do not satisfy continuous duty), and partial usage across multiple attempts, including reasoning-only failures and usage on rejected empty/error responses. The electrical engine version is now 1.7.0. The custom data-terminal selector was verified in Chromium using browser-only auth/collection fixtures without saving a component.

Final shared-hub reproduction: replacing a custom feed to BatteryProtect or another inline device must not restore the obsolete feed. Shared-hub matching is limited to batteries, bus bars, Lynx Distributor and Lynx Power In. The regression failed before this narrowing; 97 focused tests pass afterward. The user authorized a sixth review round after the five-round budget. Both Sol and Claude approved the final correction at 9/10. Sol additionally checked valid terminal IDs in both wire directions. A fixture-only nit remains: the helper regression uses opaque terminal strings for some inline devices; equality is the behavior under test, and the independent valid-terminal reproductions cover the actual interfaces.

Council results (both delegates at high effort):

| Delegate | Round 1 | Round 2 | Round 3 | Round 4 | Round 5 | Round 6 |
| --- | --- | --- | --- | --- | --- | --- |
| GPT-6.1 Sol | 6/10 | 8/10 | 8/10 | 9/10 | 8/10 | 9/10 approved |
| Claude Opus 5.5 | 5/10 | 7/10 | 8/10 | 8/10 | 9/10 | 9/10 approved |

Review changes grew from 37 files / 795 additions / 276 deletions after round 2 to 37 files / 888 additions / 277 deletions before this review record. No usage was returned by delegates. All material findings were fixed; missing manufacturer PV input ratings remain a documented manual check.

GitHub review follow-up: load-duty extraction now uses the same exclusion handling as equipment extraction, so “without a 300A thruster” cannot become a mandatory thruster. Cerbo tank inputs track distinct sender IDs and reject multiple senders on one input pair, while separate inputs/controllers and duplicate wires for the same sender remain accepted. Both regressions failed before the fix; 121 targeted unit/integration tests pass after it.
