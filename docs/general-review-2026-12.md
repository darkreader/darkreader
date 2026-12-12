# General application review — December 2026

This review covers the original application as well as the fork changes. It is not limited to light-mode conversion. Findings below are based on source paths and focused regression tests; source review does not prove browser runtime correctness.

## Confirmed defects corrected so far

- `src/utils/async-queue.ts`: a frame identifier of zero allowed duplicate scheduling, and a throwing task left remaining work unscheduled. Pending work is now scheduled in `finally`, while the original exception remains visible.
- `src/background/utils/network.ts`: cached responses could outlive their TTL until the cleanup alarm ran; replacing a key double-counted its storage; fetch timeout cleanup was missing. Expiry is checked on retrieval, replacement accounting is corrected, and the timer covers response-body loading and is cleared before settling the caller.
- `src/ui/connect/connector.ts`: an absent response was destructured before error handling, and Firefox disconnects rejected without a reason. Both now produce actionable errors.
- `tasks/cli.js`: the parent ignored a failing build child's exit code. Child failures now reject the operation, and missing signing artifacts/checkout failures return a nonzero status. Signing behavior itself is unchanged.

- `src/background/messenger.ts`: configuration collection failures did not send an error response, and a closed Firefox popup could still receive an attempted port reply. Responses now report errors and skip disconnected ports.
- `src/utils/state-manager.ts`: a rejected initial load was retained forever, preventing retry; storage callback errors were ignored. Failed reads can now be retried and read/write callback errors are recognized.
- `src/inject/dynamic-theme/network.ts`: synchronous send errors and rejected MV3 transport promises retained resolver/rejector entries. Failed requests now release those entries and reject the caller.
- `src/ui/popup/theme/utils.ts`, the alternate/mobile Scheme controls, and theme export gating: these paths still read global preferences or changed global automation instead of using per-site light/dark settings. They now reflect the effective scheme, offer Automatic, and preserve global automation when storing a domain choice.
- `src/ui/utils.ts`: exported-file object URLs were never released. They are now revoked after a grace period for download startup.
- `src/inject/detector.ts`: early HTML samples could be classified white despite a black body background painting the document canvas. Transparent-root samples now account for body background propagation; a regression test covers it.

## Areas inspected

- Background orchestration, messaging, user storage, extension API storage splitting, configuration loading, tab state, and news handling.
- CSS/SVG/static generators, matrix transforms, URL/configuration indexing and existing parser tests.
- Dynamic renderer lifecycle, palette/cache boundaries, inline styles, adopted styles, image loading/filter URLs, stylesheet loading, CSS export, and content fetch routing.
- API enable/disable/automatic behavior and fetch adapters.
- Popup/options startup, theme and site controls, text lists, virtual scrolling, download helpers, and shared UI/background connections.
- Build orchestration, CLI child handling, packaging, and the actual formatting task (which formats generated bundles and is not a substitute for running source ESLint).

## Validation

- 24 unit suites / 93 tests passed, including new queue, cache TTL, fetch/body timeout, UI transport, renderer transport, alternate-theme, storage-retry, and canvas-background regressions.
- Complete source ESLint and whitespace diff checks passed.
- The missing-signature CLI path returned exit status 1 without starting a build or checking out a tag.
- A temporary preload simulated an internal build process exiting 13. The CLI reported the child error and returned nonzero; the temporary fixture was removed. No normal build was modified or interrupted by this check.
- Final release builds passed for Firefox MV2, Chromium MV2, Chromium MV3, Thunderbird, and the standalone API.

## Scope and limits

The review spans the original application and the fork feature, using architecture/source inspection, cross-cutting searches, existing suites, and focused failure-path tests. It is not a claim that every line or every site/browser combination has been exhaustively verified. No speculative engine rewrite, dependency upgrades, feature disabling, or signing changes were introduced.

Browser visual/integration validation is still the owner's step; compilation and mocked unit tests are not runtime confirmation on installed browsers. The paid Plus source is not present and was not audited. Slow requests for which the browser reports no transport error still use the existing response/lifetime behavior; no arbitrary universal network timeout was added. The classic popup and alternate/mobile controls compile, but UI layout and system switching need normal Firefox use to confirm.

No commit, push, publication, or external PR is requested by this review goal. Changes remain local for review.
