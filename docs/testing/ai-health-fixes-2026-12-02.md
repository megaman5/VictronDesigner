# AI health-check fixes — December 2, 2026

The daily check found a numbered equipment table being interpreted as quantities (including 19 Cerbos), plus fixed-canvas AI Wire requests repeatedly attempting changes that wiring cannot make.

The parser distinguishes explicit numbered-list markers and conservative consecutive bare list rows from real quantities, preserving model numbers, equipment duty values and the original prompt. Saved historical requirements are not silently rewritten: resubmitting the prompt refreshes extraction.

Preflight and candidate stopping share equipment-count/duty and solar-wattage checks. Missing specifications stop fixed-canvas correction passes even when other wires still need repair. Wiring-dependent battery bank capacity, voltage and path checks remain repairable; generated or editable equipment can still be corrected. "Wire anyway" still permits a candidate but does not force repeated attempts at impossible hardware changes.

## Proof

- Nine new regression cases were run against the base implementation (four fail, five pass) and the fixes (all nine pass). Numbered rows, real quantities, model identifiers, fixed solar deficits, missing MPPT ratings, fixed load-duty requirements and repairable battery-bank wiring are covered.
- Replayed all nine recorded requests in memory without model calls or database writes. The three previously checked drafts keep their decisions. Three repeated fixed-canvas runs now stop with `fixed-equipment-needs-review`. Refreshing extraction on the actual numbered prompt removes its six false equipment-count errors.
- Genuine overlaps, mismatched panel operating currents and missing specifications remain visible. No equipment ratings, panel matches, fuse specifications or installation approvals are invented, and no user layout is automatically moved.
- TypeScript and production build pass. The full suite passed 796 tests with 5 skipped. Sol approved round 2 at 9/10 after independently passing 84 focused tests. Existing local pricing/alert changes are excluded from the PR.

The Lynx Distributor can accept batteries on its fused circuits; its presence must not force an extra fuse without considering the connection. Existing terminal-aware protection validation remains authoritative. See [Victron's system-design examples](https://www.victronenergy.com/media/pg/Lynx_Distributor/en/system-design.html).
