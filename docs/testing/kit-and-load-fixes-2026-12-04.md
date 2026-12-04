# Kit ratings and missing AC demand — 2026-12-04

## Problem and behavior

Two kit requests lost the stated MultiPlus-II 48V/3000VA specification. One
existing 12V project repeated an incompatible rating; a fresh kit draft inherited
12V and put continuous watts (2400) in the VA field. A GX Touch wall mount also
became a second display requirement. A fixed AI Wire canvas with an AC panel but
no AC loads repeated the missing-demand issue for four iterations.

Replacement prompts exclude the old inverter model and retain the target model.
New drafts infer a main voltage only from unambiguous explicit inverter model
ratings, after the existing main/system/bank precedence. Exact voltage and VA
requirements reject a model substitution, including a higher-rated substitute.
Mount accessories do not create display requirements. The `6x 405W ... PV
Modules` notation requires at least 2430W of PV, including grouped arrays.
Existing project voltage conflicts return an actionable 422 before model calls; the client displays the returned guidance and keeps the canvas and prompt;
project and saved hardware ratings are not silently changed. Compatible declared
Orion ratios allow separate domains; an unrelated/reversed Orion does not bypass
preflight.

Repair passes may correct a generated value to an explicit model requirement.
For a new kit's single generated battery, they can accept a proposed correction
to the kit voltage while preserving its previously declared stored energy. This
exception excludes supplied hardware, explicit conflicting battery ratings and
multi-battery banks. No manufacturer ratings or fuse values are invented.

Fixed canvases with an inverter and AC distribution panel but no AC load demand
now preflight before model calls. Rated inverter-only drafts remain supported.
When a real load exists but is disconnected, missing demand remains repairable.
Missing AC demand remains unresolved rather than being assigned zero or a guess.

## Proof

- New regression file initially had eight failures against main. Tests cover the
  kit voltage/VA contract, exclusions/accessories/PV, initial project conflict,
  correction preservation, converter direction and missing versus unwired loads.
- Initial four focused files: 52 tests passed. TypeScript passed.
- Pre-council full suite: 820 passed, 5 skipped; final release rerun recorded in PR.
- Isolated production build passed. Production assets are rebuilt only at release.
- Four stored production requests replayed in memory, with no model calls or
  database writes. Existing kit conflict returns 422; fresh kit requirements are
  48V/3000VA, one display, 2430W PV. The fixed canvas now preflights and stops with
  `fixed-equipment-needs-review`. Historical invalid output is rejected rather
  than relabeled or modified.
- Chromium UI reproduction showed the generic error before the fix and the actual voltage/settings message after; existing battery remained visible, prompt available, no page errors. Screenshot and video paths are recorded in the PR.
- The checked draft's 100% AC loading and slow solar recharge warnings remain.
  Missing installed MEGA fuse ratings, fuse coordination, mismatched PV string
  voltages and unsupported calculations remain visible for manual review.

UI proof artifacts (local): `/tmp/victron-dec4-ui-before.png`,
`/tmp/victron-dec4-ui-after.png`,
`/tmp/victron-dec4-ui-video/page@9f58c347603cbb1e266009379b16ad68.webm`.

## Scope and limitations

Only explicit model syntax is extracted; this is not a manufacturer catalog or
an installation approval. A converter's declared ratio permits a candidate
voltage domain, but does not prove its wiring or power capacity; full validation
still checks the resulting connections. Unknown fuse ratings need real equipment
information. No historical designs, logs, feedback or history are changed.

The local pricing modification belongs to another task and is excluded from this
PR. Only OpenAI and Claude providers are enabled, so a third council provider is
unavailable. Council findings and final release proof are recorded in the PR.

## Council disposition

One round: GPT-6.1 Sol 8/10 CHANGES (actionable HTTP error hidden by client),
Claude Opus 5.5 6.5/10 CHANGES (source model in a replacement treated as required).
Both findings reproduced, fixed locally and regression-tested. Small findings
were handled directly without another delegated review, per the orchestration
instruction. These scores are not approvals of the final delta. Third provider
unavailable. The conflicting VA prompt and benchmark context follow-ups were
also corrected; generated battery correction respects explicit Ah minimums.
Space-separated MultiPlus II model spelling remains a parser coverage follow-up.
No usage figures were exposed by reviewers.

## Automated PR review follow-up

The bot found that change/upgrade-from phrasing still treated the old model as
requested hardware. Both supplied prompts reproduced the erroneous 422 on a 48V
project. Source-side recognition now includes `change` and `upgrade from`; the
new model after `to` remains required. Both regressions fail before the change
and pass afterward. No new delegate for this small finding.
