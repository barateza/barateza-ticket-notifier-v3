# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).
## [Unreleased]

### Fixed
- **All 14 open Dependabot alerts resolved** — every hit was a dev-only transitive dependency, so the extension runtime itself is unchanged (the shipped bundle has no dependencies beyond the Chrome APIs). Dependabot IDs in brackets:
  - `brace-expansion` 1.1.12 → 1.1.21 [#28, #49] and 2.0.2 → 2.1.7 [#33, #47], `brace-expansion` 5.0.4 → 5.0.12 [#26, #45] — exponential/quadratic expansion DoS (CVE-2026-13149, high; CVE-2026-102277, medium), reached through `minimatch` in jest/eslint.
  - `js-yaml` 4.2.0 → 4.3.2 [#27, #37, #42] — three quadratic CPU consumption advisories in merge-key/`!!omap` handling (high), reached through `eslint@10`. The existing override that pinned `js-yaml` to 4.2.0 was the reason these stayed open.
  - `ws` 8.19.0 → 8.23.1 [#23] — memory exhaustion DoS from tiny fragments (CVE-2026-48779, high), reached through `jsdom`. 8.23.1 also clears a later advisory (GHSA-37g9-w4hg-h9qr) that 8.21.0, the version Dependabot asked for, still carries.
  - `browserslist` 4.28.1/4.28.2 → 4.28.7 [#40] — prototype write via untrusted custom stats (CVE-2026-73088, high).
  - `baseline-browser-mapping` 2.9.19/2.10.37 → 2.11.0 [#41] — process termination on invalid input (CVE-2026-45819, medium).
  - `@humanfs/node` 0.16.7 → 0.16.8 [#38] — recursive copy follows symlinks out of the source tree (medium), reached through `eslint@10`.
  - `@babel/core` 7.29.0 → 7.29.7 [#24] — arbitrary file read via `sourceMappingURL` comment (CVE-2026-49356, low). Two peer-resolved copies existed before; there is now one.
- `cross-spawn` 7.0.6 → 7.1.2 — command injection on Windows when spawning batch files (CVE-2026-59870 family, critical, GHSA-ghv9-86vm-4v8m). Not in the Dependabot list when this was written; fixed here because it is a patch bump in a package already being touched and `pnpm audit` flags it as critical.
- Fixes come from `pnpm-workspace.yaml` overrides (the pnpm v11 native config format this repo already uses) plus a lockfile re-resolution. `pnpm install --frozen-lockfile`, `pnpm lint` and the 333-test suite pass; `pnpm audit` is down to two moderate advisories in jest's `glob`/`minimatch` (both need a major bump and are tracked separately).

## [Unreleased]

### Added
- **Working hours** (#30, #32, #33): an opt-in schedule of days with one window each, evaluated in the machine's timezone or a manual override — DST and midnight-crossing windows included. Outside the schedule the extension goes fully quiet: no polling, no provider traffic, no notifications, and a manual refresh is refused with the next resume time. The off→on transition re-baselines every monitor, so a night's backlog does not fire a notification storm; the badge simply shows the true count. The popup gains the settings section and a read-only status banner that also names an active snooze.
- **Ticket detail in notifications** (#31, #34, #35): an increase now lists up to three of the newest matching tickets (Zendesk `results` sorted by `created_at`, with `per_page=5` appended to the polling URL) instead of only a number, and clicking the notification opens the newest ticket. The popup queue stores that list and opens whichever ticket you click. The fields each row shows — ID, Subject, Priority, Status — are configurable, defaulting to ID + Subject. A response with no usable results degrades to the count-only notification and a search-URL click.
- **Data-driven settings defaults** (#29): the install migration merges a defaults map instead of a per-key chain, and the new working-hours and notification-field keys are inert until the features that consume them exist.

### Fixed
- The rate-limit alarm test asserted floating-point equality on a delay derived from two `Date.now()` reads, so it failed intermittently under load.
- Test discovery no longer collects the copy of `__tests__` inside a nested harness worktree.

## [3.7.0] - 2026-09-11

### Added
- **Jira Service Management (JSM / Jira Cloud) monitoring.** Monitors are no longer Zendesk-only: paste a Jira search URL (`*.atlassian.net` with a `jql` parameter) and the extension polls it alongside your Zendesk queues. Jira authenticates with an API token (email + token, per site) instead of browser cookies — configure it under Settings → Jira credentials, which lists every Jira site you have a monitor for.
- **Provider registry** (`utils/providers/`): each provider is an adapter that owns its own URL validation, URL normalisation, polling URL, fetch options, and count parsing — so adding another provider does not mean editing the poller. Supported: Zendesk, Jira.

### Changed
- **`utils/endpoint-source.js` is the single reader of a monitor.** Authentication resolution (cookies vs API token), the request, the timeout and the failure taxonomy now live in one module, and it returns one typed outcome (`unauthenticated` / `rate-limited` / `timed-out` / `malformed` / `http-error` / `network-error`) instead of every caller branching on `response.ok`, `status === 429` and `typeof data.count`. The poller and the popup's "Test connection" share it, so the two can no longer disagree about what polling actually does.
- **`utils/settings.js` owns the settings object** — defaults, migration, `load()` and `patch()`. Previously the settings shape was re-derived in four places across the service worker and the popup, with defaults written two different ways and two independent read-modify-writes over the same key.
- **`utils/offscreen-document.js`** holds the Manifest V3 offscreen-document singleton, which had been duplicated byte-for-byte in the service worker and the notification manager.
- **`utils/sound-source.js`** separates the myinstants page parser (a pure function of the HTML, testable against a fixture) from the fetch that resolves the MP3 URL.
- **Per-provider rate limiting** and **per-monitor error state** in the popup: rate limits are tracked per provider, so a busy Jira site no longer pauses Zendesk polling, and a failing monitor shows why.
- Endpoint storage migrated from `endpoints` to `monitors` (with a `provider` field); the previous key is migrated automatically on upgrade.
- Endpoint import/export uses schema v2, and still accepts v1 files on import.

### Removed
- **`utils/endpoint-io.js`** — a line-for-line duplicate of `endpoint-schema.js`, `endpoint-export.js` and `endpoint-import.js` that nothing imported. Its test now lives at `__tests__/endpoint-import-export.test.js` and tests the modules that ship.
- An unused import in `popup.js` that made `pnpm lint` fail.

### Fixed
- **Rate-limited and errored responses are no longer silently retried forever.** A request timeout is reported as it happens rather than being retried (a timeout surfaces as `TimeoutError`, which the previous `AbortError`-only check missed), and a failed poll leaves the last-known ticket count intact instead of zeroing it.
- A monitor whose response carried no count field is no longer mistaken for one reporting zero tickets.
- The E2E suite no longer requires an interactive Zendesk login. No spec ever called the live Zendesk API, and the one test that claimed to verify a session asserted on elements the extension does not have — so it passed with or without a session. `pnpm test:e2e` now runs without a session on any machine, including CI.

### Security
- Playwright pinned to exactly `1.62.1`. Version 1.58.2's archive extractor hangs partway through installing Chromium — it writes ~39 files and then stops, with no error. Do not restore a caret range here: `^1.62.1` resolves to 1.63.0, whose browser build is not present and would need the same extractor.

## [3.6.1] - 2026-08-04

### Changed
- **Repo housekeeping**: removed stale Playwright `test-results*.json` artifacts from version control, cleaned up `.gitattributes` `export-ignore` rules, and added `CONTEXT.md` + `docs/adr/` (ADR records 0001–0003) to the repo.

## [3.6.0] - 2026-07-08

### Added
- **Notification Queue in Popup**: Each notification now appears as a dismissable entry in the popup, allowing users to review recent ticket alerts without relying solely on Chrome notifications. Each entry shows the endpoint name, ticket count, and a dismiss button.
- Popup sub-module files are now included in the release package for proper notification queue rendering.

### Fixed
- `checkAllEndpoints` is now properly awaited in the `refreshNow` handler, preventing race conditions on manual refresh.
- Fixed missing imports (`showError`, `showSuccess`) in `popup.js` that could cause silent failures.
- Notification queue popup files are now bundled in the release zip.

### Changed
- Refreshed README and install-guide.html with updated instructions.

## [3.5.4] - 2026-07-08

### Changed
- Updated download links and documentation for v3.5.4 release.
- Bumped test badge from 182 to 213 passing tests.

## [3.5.3] - 2026-07-07

### Added
- Test coverage: background.js event wiring (onInstalled, alarm handlers, message
  handlers, storage.onChanged) and offscreen.js (mp3 playback, onended callbacks,
  message listener) — all coverage thresholds now met in CI.

## [3.5.2] - 2026-07-07

### Changed
- Version bump: signed release with GPG key for v3.5.2.

## [3.5.1] - 2026-06-30

### Changed
- Replaced AGENTS.md and .github/copilot-instructions.md with REASONIX.md for
  persistent agent context.

## [3.5.0] - 2026-06-29

### Added
- **Custom Notification Sounds from myinstants.com**: Paste a myinstants.com URL
  in settings to use any sound effect as your notification tone instead of the
  built-in beep. The extension fetches the page, extracts the MP3 link, and
  plays it via Web Audio API. Includes a Test button to preview.
- **Settings migration**: Existing installations get `customSoundEnabled`,
  `customSoundUrl`, and `customSoundMp3` fields added automatically.

### Changed
- Host permissions extended to `*://*.myinstants.com/*` for custom sound
  resolution and MP3 playback.
- Offscreen document now supports `type='mp3'` play messages: fetches the
  MP3 URL, decodes audio data, and plays through AudioBufferSourceNode.
  Autoplay policy is handled via `audioContext.resume()`.
- Test count increased from 159 to 182 passing.

## [3.4.3] - 2026-06-18

### Fixed
- **Security M-1 (Data loss)**: Endpoint import now correctly merges with existing endpoints instead of replacing them. `prepareEndpointsForImport` was ignoring the `existingEndpoints` argument.
- **Security M-2 (Stale cookies)**: Cookie cache now has a 5-minute TTL to prevent using stale Zendesk session cookies after logout/re-login.
- **Security L-2 (Input validation)**: Added `maxlength="2048"` to endpoint URL textarea to prevent oversized inputs.
- **Security I-2 (Rate limit)**: GitHub update check now caches results in `chrome.storage.local` for 1 hour, avoiding unnecessary API calls.

### Changed
- Cookie cache timestamps tracked per-domain; `clearCache()` also clears timestamps.

## [3.4.2] - 2026-06-17

### Fixed
- **Security vulnerabilities in dev dependencies** (Dependabot #14, #24, #25):
  - `@babel/core` updated to 7.29.7 (fixes CVE-2026-49356, low severity — arbitrary file read via sourceMappingURL)
  - `@babel/plugin-transform-modules-systemjs` updated to 7.29.7 (fixes CVE-2026-44728, high severity — code injection when compiling malicious input)
  - `js-yaml` overridden to 4.2.0 (fixes CVE-2026-53550, medium severity — DoS via quadratic-complexity in merge key handling)

## [3.4.1] - 2026-06-10

### Added
- **CONTRIBUTING.md**: Full contribution guide with development setup, testing guidelines, commit conventions, and PR process.
- **PULL_REQUEST_TEMPLATE.md**: Standardized PR template with checklist for contributors.
- **.nvmrc**: Node version pinning (20) for consistent development environments.
- **pnpm-workspace.yaml**: Build approval configuration for pnpm.

### Changed
- **Package Manager**: Migrated from npm to pnpm (v11) for faster installs and stricter dependency management. Removed `package-lock.json`. Lockfile is now `pnpm-lock.yaml`.
- **CI/CD Workflows**: Updated `coverage.yml` and `release.yml` to use `pnpm install --frozen-lockfile` and `pnpm test` instead of npm.
- **TESTING.md**: Full rewrite reflecting current state (159 tests, 13 test files, per-module coverage table).
- **README.md**: Updated changelog (v3.4.1), expanded Contributing section with link to CONTRIBUTING.md, updated file structure to reflect `utils/` modules.
- **.github/copilot-instructions.md**: Synced download links and version references to v3.4.1, added Agent skills section.

### Fixed
- **Lint errors**: Removed unused import in `__tests__/background.test.js`, prefixed unused parameters in `__tests__/message-router.test.js`, removed dead code branch in `popup.js` (duplicate `remainingTime === 1` condition).

## [3.4.0] - 2026-06-08

### Changed
- **Architecture Decomposition**: Extracted 5 cohesive modules from `background.js` and `popup.js`, deepening the architecture and creating testable seams:
  - **SnoozeService** (`utils/snooze-service.js`): Encapsulated snooze state (cache, storage persistence, alarm wiring) behind a 4-method interface, reducing 7 scattered touch points in background.js to a single import.
  - **NotificationManager** (`utils/notification-manager.js`): Consolidated notification creation, sound playback, offscreen management, and URL mapping behind one `notify()` call.
  - **CookieService** (`utils/cookie-service.js`): Centralised Zendesk cookie retrieval with in-memory caching and deduplication, eliminating duplicate logic between background.js and popup.js.
  - **RateLimitService** (`utils/rate-limit-service.js`): Wrapped Retry-After parsing, backoff scheduling, and alarm management into a 3-method interface.
  - **MessageRouter** (`utils/message-router.js`): Replaced the 7-branch switch statement in background.js with a handler registry, making each message handler independently testable.

### Added
- 5 new test files (cookie-service, message-router, notification-manager, rate-limit-service, snooze-service) with 45 new unit tests.
- `docs/agents/` — Agent skills configuration for Matt Pocock's engineering skills (issue tracker, triage labels, domain doc layout).

### Changed
- `background.js` reduced from ~450 lines of inline logic to ~300 lines delegating to utility modules.
- `popup.js` now uses `cookieService.getCookies()` instead of duplicating cookie filter logic.

## [3.3.3] - 2026-06-26

### Fixed
- **"Unchecked runtime.lastError: No SW"**: Popup now uses a `sendToSW()` wrapper that properly checks and clears `chrome.runtime.lastError` when the service worker is terminated (normal Manifest V3 behavior).
- **"Cannot destructure property 'endpoints' of undefined"**: `getLocalState()` and `getSessionState()` in the background worker now return `{}` when storage callbacks fire with falsy data, preventing race-condition crashes on service worker startup.

### Changed
- All 7 `chrome.runtime.sendMessage` calls in popup.js now go through the central `sendToSW()` helper with null-guards for when the SW isn't reachable.

## [3.3.2] - 2026-04-15

### Added
- **429 Rate Limit Backoff**: Automatic exponential backoff when Zendesk API returns 429 (Too Many Requests), preventing request failures during rate limiting.
- **Offscreen Document Lock**: Improved offscreen document lifecycle management to prevent race conditions during audio playback.
- **Snooze Cache**: Persistent snooze state caching to maintain snooze status across service worker restarts.

### Changed
- **Test Stability**: Improved test reliability and reduced flaky test failures in background and popup unit tests.

## [3.3.1] - 2026-03-02

### Changed
- **Default Endpoint**: Updated default endpoint in configuration from 'New AMER Tickets' to 'My Tickets' for better out-of-the-box utility, automatically filtering for tickets assigned to the active user.

## [3.3.0] - 2026-02-28

### Added
- **Endpoint Import/Export**: Users can now export their endpoint configurations to a JSON file and import them back, allowing for easy backups and sharing. The import system intelligently merges new endpoints and skips duplicates.

### Changed
- **Endpoint Display**: Endpoint URLs are now fully displayed with text wrapping instead of being truncated at 60 characters, making it easier to see full query parameters at a glance.

## [3.2.3] - 2026-02-28

### Fixed
- **Update Link**: The update available notification is now properly clickable and opens a new tab.


## [3.2.2] - 2026-02-28

### Added
- **Automated Update Checker**: Proactively checks GitHub Releases for new extension versions and displays a notification banner in the popup footer.

### Fixed
- **CSS Syntax Error**: Fixed a missing closing brace in `popup.css` that affected the dark mode media query.

## [3.2.1] - 2026-02-27

### Fixed
- **Dark Mode Accessibility**: Fixed contrast ratios across all buttons and UI elements to meet WCAG AA standards.
- **Dark Mode Coverage**: Added missing dark mode styles for dropdowns, outline buttons, and modals.
- **Dynamic Version Footer**: Replaced hardcoded version number in popup with dynamic manifest version retrieval.
- **Offscreen Module Fix**: Resolved script loading errors in the offscreen document by enabling module script type.

## [3.2.0] - 2026-02-27

### Added
- **Async Snooze**: Persistent snooze functionality across service worker restarts.
- **Session Persistence**: Runtime state is now persisted to `chrome.storage.session` to handle service worker termination.
- **Logger Utility**: Centralized logging system with support for different log levels.
- **Debug Mode**: User-configurable toggle in setting UI for troubleshooting.
- **Privacy Policy**: Added `PRIVACY_POLICY.md` to comply with store requirements.
- **Packaging Script**: Automated release packaging script in `scripts/package.sh`.

### Changed
- Refactored background service worker to export APIs and handle messages more efficiently.
- Updated `manifest.json` to use module scripts for background workers.

### Security
- Improved CSP compliance by removing inline event handlers in `popup.html`.

## [3.1.2] - 2026-01-31
- Initial release with core monitoring features.
