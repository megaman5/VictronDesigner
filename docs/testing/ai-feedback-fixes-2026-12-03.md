# AI and feedback fixes — December 3, 2026

The daily health check found a controller-only edit dropping a 24-panel array to 18 panels despite a passing score, a fixed 24V inverter being retried against a 12V project, and editable drafts with overlapping components. Outstanding feedback also requested Lynx busbar connections, integrated fuse holders and a GX Touch 70 display.

## Changes and limits

- Branded requests such as “24 each … 580W panels” verify aggregate wattage, allowing grouped array symbols. Controller-only replacements preserve the existing solar wattage requirement. Explicit array changes remain editable. Existing historical records are retained.
- Fixed AI Wire stops for a main inverter/project voltage conflict without a converter. Series/parallel battery wiring remains repairable when the project and inverter voltage agree. No equipment rating is silently changed.
- Editable drafts retain unaffected positions and move added or overlapping components clear of collisions. Fixed AI Wire layouts and measured cable lengths remain unchanged.
- A dedicated Lynx Class-T Power In has two fused ports, separate from the unfused Power In and four-position MEGA-fused Distributor. Its specified fuse rating and used fuse positions are exposed in Properties and shopping lists. Fuse coordination remains an explicit manual review; no installation approval is claimed.
- Lynx module busbar ends render as thick busbar links and are excluded from cable shopping quantities and cable labels. Their hardware compatibility and rating remain a manual check. Ordinary fused/load-port connections remain cables.
- GX Touch has an explicit 50/70 model selector. Existing compatible VE.Direct/VE.Bus/VE.Can terminals and HDMI/USB display connections are retained.
- The previously authorized local email preference is included: completed drafts needing review do not generate failure alerts. Actual failed requests still alert.

Class-T ratings and holder count were checked against [Victron's system design manual](https://www.victronenergy.com/media/pg/Lynx_Class-T_Power_In/en/system-design.html). Fuse holders do not include fuses.

## Verification

Fifteen focused regression cases cover aggregate preservation, fixed voltage stops, layout collision repair, Class-T port protection and busbar exports. In-memory replays of all nine daily requests confirm the lost-capacity edit is rejected, both recorded layout errors disappear and the mixed-voltage request stops for equipment review. No production prompts or responses are included here.

Browser verification uses a local fixture and placeholder credentials, without model calls or production database writes. The production build and TypeScript pass. Sol approved the second round at 9/10, independently running 69 focused tests. The first round caught crossing quantities and restoration ordering; both have caller-level regressions. The final full suite passed 811 tests with 5 skipped.

Automated PR review found that a controller quantity or model suffix could still attach to an unrelated panel phrase. Branded panel counts now require explicit “each”; directly counted wattage remains supported. Three negative regressions failed before this correction and pass afterward, alongside a direct-count positive case. TypeScript, production build and 56 focused checks pass.

## Feedback replies

The admin reply drafts for the two outstanding items explain the verified features and manual-review limits without storing recipient addresses in the public repository. Replies are sent only after deployment is verified; original feedback records are retained.
