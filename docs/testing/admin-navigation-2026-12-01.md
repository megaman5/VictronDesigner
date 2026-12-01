# Admin navigation and retained history — December 1, 2026

The admin cleanup action could delete historical sessions, requests, events and errors. It and the feedback-delete control are removed, including the destructive storage methods. The authenticated legacy URLs return HTTP 410 with a history-retention message. No production records were changed or deleted during this work.

All four admin sections now share a header, Designer link, sign-out control and accessible current-section navigation. Observability opens on an overview; requests, sessions, daily analytics, errors and events have separate views. View and analytics range are stored in the URL, so bookmarks, reloads and browser history preserve the selection. Existing admin URLs remain supported.

The time-range label explicitly distinguishes charts from lifetime summary totals and the latest-50 record lists. A failed refresh reports an error while retaining the previously loaded data. This change does not alter normal designer save/delete behavior or its existing autosave-revision retention policy.

## Verification

- Focused navigation tests cover all four active-section links and bookmarked observability tabs with their time range. Existing AI usage tests still pass.
- Local Chromium fixture checks cover desktop (1440px) and mobile (390px), all four sections, bookmarked request-view reloads, a request-detail dialog, absent destructive buttons and a failed refresh that retains the loaded requests. No page errors or horizontal page overflow.
- The T3 preview browser failed twice because its host libraries were missing. Verification used the installed Playwright Chromium with the existing local browser libraries. Authentication and API responses were intercepted with fixture data; no production login, model request, database write or email was used.
- Final suite: 787 tests passed, 5 skipped; 10 focused navigation/race and usage tests, TypeScript and production build pass. Both council reviewers approved round 2 at 9/10.

## Screenshots (fixture data)

![Admin overview on desktop](admin-navigation-2026-12-01/overview-desktop.png)

![AI requests on desktop](admin-navigation-2026-12-01/requests-desktop.png)

![AI requests on mobile](admin-navigation-2026-12-01/requests-mobile.png)

Council follow-up: both reviewers found a stale-response race when changing date ranges quickly. Only the latest load may now update data, errors or loading state, and leaving the view invalidates pending loads. Two deferred-response regressions fail without the guards and pass with them. Expired-session refreshes also leave a persistent inline warning. Navigation remains available on the AI usage error screen by design; no protected data is exposed.
