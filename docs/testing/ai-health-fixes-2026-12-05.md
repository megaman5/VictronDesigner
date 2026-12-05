# Cancellation reporting and fixed equipment guidance — December 5, 2026

Disconnected streams without a retained candidate were logged as invalid JSON,
with the actual cancellation reason stored only in debug routing metadata.
The outcome classifier now recognizes that existing metadata without modifying
history. The streamed no-candidate path includes the abort reason in the normal
response metadata so future cancellations suppress failure alerts as intended.
Genuine parsing errors and deadline failures remain failures.

AI Wire now checks fixed solar panel specifications using the same PV helper as
the electrical analyzer, and asks for a Blue Smart charger's rated AC input
current before a paid wiring call. Messages name the equipment and Properties
field and direct users to the datasheet. Optional panel Isc/Voc remain optional;
inconsistent supplied values block. Existing hardware is never relabeled.
The existing Wire anyway override and manual review remain available.

Shared prompts explicitly request verified charger AC input and installed Lynx
fuse ratings in properties, rather than only in part names. Unknown manufacturer
ratings must remain review items. Integrated Lynx fuse coordination and bolted
busbar links still need manual verification.

## Proof

- Four new regression tests failed against the baseline; all 44 focused tests
  passed after the changes. TypeScript passed.
- Read-only replay of the December 5 health snapshot: both interrupted streams
  classify as cancelled; three invalid fixed-panel requests preflight on Isc;
  the fixed charger request preflights on acInputAmps. No DB writes/model calls.
- Chromium on the local development app: both equipment messages visible;
  Show equipment selects the panel; no paid AI request and no page errors.
  Screenshot: /tmp/victron-dec5-ui-preflight.png.
  Recording: /tmp/victron-dec5-ui-video/.
- Full suite: 833 passed, 5 skipped (67 passing files). TypeScript and the
  isolated production build passed. Build emitted existing chunk-size,
  Browserslist and PostCSS warnings.

## HTTPS investigation

https://www.victrondesigner.com returns 200. The apex victrondesigner.com resolves
to 192.64.119.167 (Namecheap URL Forward); its HTTP endpoint redirects to
http://www.victrondesigner.com, but its HTTPS connection times out. The canonical
www host resolves to 192.81.132.14. This is a registrar forwarding/DNS issue,
not an application outage. No DNS or infrastructure changes were made. Restoring
apex HTTPS requires DNS/provider access and certificate provisioning for the
apex name, followed by an HTTPS redirect. A curl --resolve test routing the
apex to the application IP fails with certificate subject-name mismatch, so
changing DNS alone is insufficient.

## Scope

No logs, feedback, saved designs or ratings were changed or removed. No model
switch or timeout changes. Unrelated local server/ai/pricing.ts changes excluded.
Two council providers are enabled (OpenAI and Claude); a third is unavailable.

## Council disposition

One round: GPT-6.1 Sol (high) approved 10/10; Claude Opus 5.5 (high)
approved 8/10. Claude suggested distinguishing selected new-design fuses from
verified installed fuses and preserving the provider-error stop reason. Both
small findings were handled locally and checked, without another delegate per
orchestration instructions. Default chargers now preflight until AC input amps
are supplied; this replaces a later unresolved review, and Wire anyway remains.
No review usage figures were returned. The four baseline failures were the new
regression tests demonstrating these changes, not unrelated existing failures.
