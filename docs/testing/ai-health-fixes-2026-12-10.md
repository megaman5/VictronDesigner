# AI health fixes — December 10, 2026

## Scope

- AI Wire and repair passes preserve omitted unrelated cables, but skip obsolete DC edges when a new edge joins the same component pair and polarity at different ports. Unchanged deliberate parallel cables, custom connections and AC/data circuits remain preserved. This prevents old and replacement conductors from forming unintended parallel paths at different Lynx ports.
- A targeted `Change the Orion 50 amp … to 70 amp` edit restores unrelated omitted hardware and its connections. Only explicitly named removals are exempt; negated removal clauses retain hardware. Parts directly attached to the edited Orion may be replaced with its branch protection. This is intentionally scoped to the observed Orion rating-edit form, not a general intent parser.
- AC load boxes/centers are distribution panels, not appliance demand. A saved unqualified appliance requirement is corrected only when its original constraint text proves the old load-box parse and contains no real AC-load request. Named or rated appliance requirements are retained.
- GX Touch without a Cerbo is caught before a model call. Existing charger input-current, voltage and other hardware blockers remain.
- Identical review issues are counted once; different wire/component identities and severities remain distinct.
- MPPT, Orion and Blue Smart charger output cables directly on a bare positive busbar or unfused Lynx Power In retain an explicit battery-fed protection coordination review. This closes the observed false checked result without inventing fuse ratings or claiming complete fault-protection analysis. It is a conservative manual gate, not a new fuse-coordination solver. Integrated Lynx fuse review remains unchanged.

No model change, timeout change, database writes, log deletion or feedback status change. The unrelated local pricing edit is excluded.

## Sources

- [Victron Lynx Power In system design](https://www.victronenergy.com/media/pg/Lynx_Power_In/en/system-design.html), section 4.1.3: Power In has no fuses; connected circuits need external fusing.
- [Victron Cerbo GX installation](https://www.victronenergy.com/media/pg/Cerbo_GX/en/installation.html): GX Touch uses Cerbo HDMI and USB power connections.

## Proof

- Initial unit reproduction: 8 failed, 2 passed before implementation.
- Updated focused selection: 105 passed across five files. TypeScript passes.
- Actual Express endpoint test with mocked provider confirms a replacement on another Lynx port is returned without the obsolete cable, while an unrelated omitted cable survives. No paid model calls.
- Council regressions before fixes: 5 failed, 45 passed. Updated affected selection: 152 passed across six files, including fallback validation. TypeScript and isolated production build pass.
- Six production replay cases pass read-only. The former 97-point charger draft now has three explicit protection-review items (score 82); omitted obsolete cable paths clear the parallel errors while preserving unrelated wiring; both Orion chargers remain; the missing Cerbo preflights; duplicate disconnect warnings count once. Backup validation rejects the unverified protection result and primary draft handling remains unchanged, observed directly without provider calls.
- Final full suite: 909 passed, 5 skipped, no failures. Initial implementation suite: 897 passed, 5 skipped. All checks ran on frozen behavior files.

## Council ledger

One round: GPT-6.1 Sol (high) CHANGES 7/10; Claude Opus 5.5 (high) CHANGES 6/10. Third provider unavailable. Small findings fixed locally without another delegate round.

- Sol R1 / Claude F4: Blue Smart DC output missing from protection gate. Added `dc-positive` coverage and regression. Orion input and inverter branch coordination remain outside this targeted charger-output check.
- Sol R2: unrelated restoration disabled by any removal verb. Replaced with per-equipment removal exemptions and negation handling; both reviewer examples fail before and pass after.
- Claude F1: wholesale removal of AI Wire preservation could drop unrelated omitted cables. Restored the call and narrowed supersession to new DC endpoints between the same parts/polarity; preserved unrelated omissions, existing intentional parallel runs and AC/data/custom circuits. Actual route regression covers both preservation and supersession.
- Claude F2: restoration could re-add an obsolete fuse on the edited branch. Exempted immediate branch equipment so generated protection can be replaced. Regression fails before and passes after.
- Claude F3: manual protection gate deliberately stops retries; a model cannot establish manufacturer fault-protection coordination from operating current alone. No invented fuse ratings. Existing fallback validation correctly rejects an unresolved backup draft rather than falsely certifying it; its behavior is unchanged. Full regression suite covers the routing.
- Claude F5: redundant requirements reparse is cheap; declined performance/style nit.

## Automated PR review follow-up

- Explicit replacements now exempt their source equipment from unrelated-restoration. Removal target text ends before replacement hardware and trailing keep/preserve instructions.
- Orion removals use the requested amperage or a unique named unit. A generic singular reference matching multiple units grants no broad removal exemption.
- All three reviewer examples reproduced before the fix (3 failed, 16 passed); the updated affected selection passes 84 tests across three files. TypeScript passes. First PR follow-up suite: 905 passed, 5 skipped. Isolated build and the six read-only production replays pass.

- Removal-list follow-up: coordinated `and`/comma targets are parsed separately; subsequent replacement actions remain distinct, and keep instructions/negated removals do not authorize other deletions. Three failing-before cases and a negation control pass afterward; 88 affected tests and TypeScript pass.
- Live pre-deployment validation reproduces the missing Blue Smart protection gate (HTTPS and asset requests succeed; expected gate assertion fails). The same synthetic request is reserved for the post-deployment check; no model call or database write.
- Removal-list release checks: 909 passed, 5 skipped; TypeScript, isolated build, and six original production replays pass.
