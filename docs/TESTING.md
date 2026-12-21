# Mathmate Testing Strategy

Mathmate follows a **three-tier testing strategy** designed for deterministic execution across both local environments and CI runners.

## Test Commands

| Command | Purpose |
| --- | --- |
| `npm run typecheck` | Strict TypeScript type checking (`tsc --noEmit`) |
| `npm run test` | Runs all 3 tiers via Vitest (`tests/**/*.test.{ts,tsx}`) |
| `npm run validate:packs` | Runs `scripts/validate-packs.ts` against `packs/*.json` |
| `npm run build` | Typecheck + production Vite bundle + Workbox PWA precache manifest |
| `npm run verify:pwa` | Builds default (`./`) + subpath (`/mathmate/`) bundles, audits `sw.js` precache manifest, and executes the real-browser Android mobile (`390x844`, DPR 2) & true-offline Playwright audit |

## Tier 1 — Pure Unit Tests (`tests/unit/`)

Fast, isolated, deterministic tests exercising `src/core/` (and build-manifest parsers) with zero DOM, storage, or network dependencies:

- `tests/unit/curriculum.test.ts`: Section metadata completeness (8 Main Levels + 4 Side Tracks), strict multi-track/level/order sorting, deduplication, `getNextTheorem` advancement & end clamping, non-blocking `getNextUnfinishedTheorem`, `getReviewQueue`, label formatting (failing closed on out-of-range levels/orders), and fail-closed lookups.
- `tests/unit/drilldown.test.ts`: `normalizeConceptTitle` (case/articles/possessives/dashes/diacritics/LaTeX math-token preservation/fail-closed), `isStrictlyPriorTheorem` (self/forward/side-to-main/main-to-side/explicit prereq guards), `resolveDefinitionTheorem` (explicit `theoremId`, main & side label citations with overlap & concluding-citation tie-breaks, whole-phrase prerequisite matching preventing substring false positives, exact prior title matching preferring same track, fail-closed invalid inputs, `WeakMap` lookup cache consistency & mutation invalidation), cycle-safe `getPrerequisiteAncestors` / `getUnderlyingProofCount` (diamond DAGs, self/mutual/3-cycles), and immutable `pushDrillDown` (cycle truncation, duplicate guard) / `popDrillDown` / `jumpToDrillDownIndex` / `clearDrillDown`.
- `tests/unit/axioms.test.ts`: `validateAxiomsPack` (valid pack, non-object/bad `packId`/empty `axioms`/reserved keys, invalid category/kind, order gaps/duplicates, strict KaTeX errors, unclosed/empty math, raw `**` Markdown, within-axiom and cross-axiom normalized alias collisions), `matchAxiomByTerm` (exact/normalized/alias matching, fail-closed, `WeakMap` invalidation), `resolveDefinitionTarget` precedence (`theorem > axiom > local-definition`, fail-closed), `getTheoremsUsingAxiom` (deduplicated sorted reverse index, omitting theorem-shadowed uses, safe copies, 3-level `(theorems, theoremIndex, axioms)` `WeakMap` regression preventing empty `Map` cache poisoning), `createAxiomIndex`, `getAxiomById`, `getAxiomCategoryMeta`, `groupAxiomsByCategory`, `isValidAxiomCategory`, and `filterAxiomGroupsByCategory` (including fail-closed invalid category fallback).
- `tests/unit/hints.test.ts`: `0 → 1 → 2 → 3 → 4` ladder transitions, ceiling clamping, monotonic `computeMaxHintTier`, fail-closed tier normalization, `MAX_INCREMENTAL_HINT_TIER`, `revealNextIncrementalHint` (`0 → 1 → 2 → 3 → 3`), `canRevealNextIncrementalHint` (remaining `true` for tiers `0..2` even when Full Proof is unfolded), `isFullProofVisible` / `canRevealFullProof` (explicit boolean override + fallback when omitted/non-boolean), `getFullProofActionLabel`, fail-closed `hasExamProof` & `getExamProofActionLabel`, frozen `INITIAL_COLLAPSED_HINTS`, and pure immutable fail-closed `toggleHintCollapsed`.
- `tests/unit/math.test.ts`: Inline `$...$`, display `$$...$$`, adjacent expressions, escaped `\$` in prose vs. inside math, nested `$...$` inside `\text{...}` and sibling text-mode commands, unclosed delimiters/braces isolation, XSS-safe HTML escaping on invalid LaTeX fallback, and strict-mode KaTeX error location reporting.
- `tests/unit/backup.test.ts`: Roundtrip serialization, invalid JSON/non-object/future-version rejection, stripping unknown/corrupt statuses, prototype-pollution & `Object.prototype` key protection, `-0` normalization, untrimmed key collision safety, and legacy `v0`/shorthand migration.
- `tests/unit/validator.test.ts`: Pack schema validation, safe slug & reserved-key ID checks, duplicate IDs, non-contiguous ordering, track/level mismatches, self-referential/missing/forward prerequisites, cross-pack prerequisite cycles, strict KaTeX field diagnostics, and optional `examProof` validation (ignoring omitted, accepting valid, rejecting empty/whitespace/non-string, broken LaTeX, unclosed `$`, empty math, raw `**` Markdown, and unrendered `\$`).
- `tests/unit/store.test.ts`: Monotonic `gen++` concurrency race tests (slow hydration resolving after user status/theme/theorem/wakeLock/import actions, pre-hydration cross-tab delta merging without wiping DB state, out-of-order persistence resolution, cache-hit fast paths, no-op `gen` stability), `getExternalNavGeneration()` tracking (cross-tab navigation changes, identical/non-identical `state-replaced`, and `importBackupJson`, excluding local navigation and same-theorem progress/theme sync), monotonic hint depth, pre-paint dark-theme preservation with non-empty progress, idempotent listener notifications, fail-closed backup import, and React `useMathmateStore` wiring.
- `tests/unit/history.test.ts`: Pure unit tests for `src/core/history.ts` (`createHistoryState` normalization, freezing & fail-closed non-object/throwing `Proxy` handling, `parseHistoryState` / `isMathmateHistoryState` strict validation + backwards-compatible `bedrocksCategory` omitted default to `null` + `drillStack` deduplication + fail-closed rejection of invalid `bedrocksCategory`, illegal `drilldown`/`local-definition` + `bedrocksCategory` combinations, non-plain objects, missing version, prototype-polluting keys, sparse arrays, invalid axiom kinds/modes, throwing getters/proxies, and `areHistoryStatesEquivalent` deep structural equality including `bedrocksCategory`) plus `createAppHistoryController` tests (initial `replaceState`, idempotency, drawer `replaceFromDrawer` & duplicate pop, multi-level `history.go(-delta)`, rapid double backs, Blink async `history.back()` → immediate `pushState` → delayed `popstate` deferral for both `Return`→`Solved` and `Close`→`Open Drawer`, `150ms` fallback timeout & `destroy()` timer cleanup, corrupt `popstate` fail-closed, and throwing/unavailable History API degradation).
- `tests/unit/wakelock.test.ts`: Monotonic `gen++` Wake Lock race safety (rapid toggle-off releasing stale sentinel on late resolution, `true -> false -> true` ordering), `visibilitychange` re-acquisition after OS release, and unsupported/denied fallbacks.
- `tests/unit/pwa-audit.test.ts`: Unit tests for `extractPrecacheEntries` and `auditDistDirectory` (`scripts/verify-pwa.mjs`), verifying detection of missing main JS bundles, missing KaTeX `.woff2` fonts, duplicate precache entries, precached `_headers`, and subpath manifest validation.
- `tests/unit/docker-config.test.ts`: Pure unit tests validating `.dockerignore` exclusions, multi-stage `Dockerfile` (`deps`, `dev`, `test` with `bash` + `git` + `python3`, `builder`, `prod`), `docker-compose.yml` service/profile/port/healthcheck wiring (including explicit `127.0.0.1:${MATHMATE_PORT:-5445}:8080` and `127.0.0.1:${MATHMATE_DEV_PORT:-5173}:5173` loopback bindings with `sha256("mathmate")` port derivation and `/mathmate/` `VITE_BASE_PATH` defaults on `app` and `dev`), and `docker/nginx.conf` (`absolute_redirect off;`, `/mathmate` redirect, `/mathmate/*` + root `/` PWA cache-header parity with `public/_headers`, 404 asset handling, and security-header preservation across Nginx `location` blocks).
- `tests/unit/mac-autodeploy.test.ts`: Pure/deterministic unit and subprocess tests covering `scripts/mac-auto-deploy.sh` and `scripts/install-mac-autodeploy.sh`: executable bits (`0o111`), `#!/usr/bin/env bash` + `set -euo pipefail` + `unset CDPATH`, `bash -n` syntax validation, graceful exit `0` on missing repo / missing `.git` / failing mocked `docker info`, non-blocking lockdir skipping active PID, dead-PID recovery, missing/empty/corrupt/`0`/`000000000` PID deadlock recovery, concurrent multi-process stale-lock race (at most 1 deploy runs, zero orphaned lock/reclaim/stale dirs), git-failure lock cleanup, silent exit `0` when `HEAD == origin/main == last-deployed` (real temp bare git remote + clone), `git pull --ff-only origin main` + mocked `docker compose up -d --build --force-recreate` with UTC old → new SHA logs when `origin/main` advances, transient `docker compose` failure retry via `.git/mathmate-last-deployed-sha` (followed by quiet tick once healed), valid XML plist generation (`com.mathmate.autodeploy`, `RunAtLoad`, `StartInterval = 60`, `MATHMATE_DIR`, `mathmate-autodeploy.log`, XML-escaping of `&<>"'`), `chmod +x` repair, idempotent `launchctl bootout` (including label fallback) + `bootstrap`, `--dry-run`, `--uninstall`, and fail-closed unknown-flag rejection.

## Tier 2 — Integration Tests (`tests/integration/`)

- `tests/integration/packs-loader.test.ts`:
  - Exercises `src/data/packs.ts` eager Vite glob loading (`import.meta.glob`) combined with `validateCurriculum` (asserting 12 packs and 475 theorems: 305 across `main-lv1`–`main-lv8`, 45 in `side-linear-algebra`, 40 in `side-number-theory`, 45 in `side-abstract-algebra`, and 40 in `side-topology`) and `src/core/` progression/hints/backup modules.
  - Enforces zero forward, self, or nonexistent `Theorem L.O` / `\text{Thm. } L.O` (Main-track) and `LA · k` / `NT · k` / `AA · k` / `TOP · k` (Side-track) citations across all theorem prose fields (`title`, `statement`, `definitions`, `hints`, `proof`, optional `examProof`, `takeaway`), plus self-contained prerequisites on side tracks.
  - Enforces zero raw Markdown `**` tokens in non-math prose (`parseMathSegments` text segments) across all 475 theorems (including `examProof` whenever present), and asserts all 70 theorems in `main-lv1` (35) and `main-lv2` (35) include a valid symbolic `examProof` ending in `\blacksquare`.
  - Verifies `resolveDefinitionTheorem`, `isStrictlyPriorTheorem`, and `getPrerequisiteAncestors` / `getUnderlyingProofCount` across all 475 real theorems (`46` valid drill-down definition links across Main and all 4 Side tracks, zero self/forward/non-prior links, acyclic unique ancestor traversal, primitive `THEOREM 1.1` definitions staying unlinked by theorem resolver, and multi-citation spot checks on `main-lv1-16` and `main-lv4-11`).
  - Verifies `loadAxiomsPack` / `loadAllAxioms` pass `validateAxiomsPack` separately (39 entries across 5 categories, strict KaTeX, zero alias collisions), verifies 100% of all 477 definitions across 475 theorems resolve via `resolveDefinitionTarget` with zero `null` (`theorem` + `axiom` + `local-definition` = `477`), verifies `main-lv1-01` (`Even Integer`, `Integer Closure under Addition`), `side-aa-35`, and `side-top-01` match canonical axioms, verifies specialized/distinct definitions (`side-top-11`, `side-nt-05`, `side-nt-08`, `main-lv1-21`, `main-lv3-33`, `main-lv6-05`, `main-lv8-04`, `main-lv3-21`, `main-lv4-30`, `side-top-09`, `side-la-09`) remain `local-definition`, and verifies `getTheoremsUsingAxiom` includes `THEOREM 1.1` under `axiom-even-odd`.
  - Enforces the `src/core/` purity boundary statically by verifying no core module references DOM (`window`, `document`), storage (`localStorage`, `sessionStorage`, `indexedDB`), network (`fetch`, `XMLHttpRequest`), or Node (`node:*`) APIs.
- `tests/integration/storage-sync.test.ts`:
  - Real `fake-indexeddb` persistence round-trips across DB close/reopen, dark-mode reload preservation with progress and no persisted settings, atomic backup replacement, cross-tab `BroadcastChannel` sync with `tabId` self-echo filtering, `localStorage` `storage` event fallback, and private-mode/unavailable IndexedDB fallback.
- `tests/integration/app-ui.test.tsx`:
  - Full React Testing Library + JSDOM UI integration tests verifying `StudyScreen` theorem & KaTeX rendering, `MathText` DOM idempotency, `Definitions & Allowed Tools` toggle + reset + prerequisite chips (including `Base proof` / `<N> deeper` depth cues & live status indicators), 100% clickable definitions (prior theorem cards, canonical axiom/definition cards on `THEOREM 1.1`, and local bedrock definitions on `THEOREM 1.8`), `AxiomView` (`WHY IT'S BEDROCK`, zero `Revisit`/`With Hints`/`Solved` buttons, calm `Back to <Parent>` / `Back to Bedrocks & Axioms` / `Return to Study` footer, clickable `"Theorems Built on This"` chips with live status updates), full-page `BedrocksView` (`Browse All Bedrocks & Axioms` drawer-skipping entry, all 5 categories & 39 inline KaTeX cards, 6 category filter pills with `aria-pressed` and `replaceState`, drill into `AxiomView` via `pushState`, `popstate` Back/Forward & in-app `Back to Bedrocks & Axioms` preserving the active filter, Drawer open/close from `BedrocksView` preserving the filter, non-navigating cross-tab progress preservation, and cross-tab `settings-updated` / `state-replaced` clearing via `replaceState`), multi-level proof drill-down breadcrumb bar ending in either a theorem or an axiom, `CurriculumDrawer` 3 tabs (`Curriculum`, `Axioms (39)` grouped by 5 categories, `Review (N)`), cross-tab `settings-updated` and `state-replaced` invalidation of `drillStack`, `AxiomView`, and `BedrocksView`, progressive `HintLadder` `1→2→3→4` with folding/hiding controls, independent `Exam Proof (Symbolic)` unfolding/folding (`Reveal Exam Proof (Symbolic)` / `Hide Exam Proof (Symbolic)` & header `Hide`, monotonic `maxHintTier = 4`, paper-practice caption guard, theorem-switch reset, graceful omission on theorems without `examProof`), standalone `HintLadder` backwards compatibility, bottom bar persistence, Theme / Wake Lock toggles, JSON Export / Import roundtrip, and Browser History integration (`pushState` / `replaceState` preserving pathname, drawer-skipping Back, multi-level drill-down `popstate`, axiom/local-definition `popstate`, outcome advance `popstate`, `AxiomView` dependent-theorem push, synchronous in-app `Close`/`Escape`/`Back`/breadcrumb `history.go(-delta)` synced via deterministic `popstate` waits, fail-closed corrupt/missing-ID `popstate`, and cross-tab `replaceState`).

## Tier 3 — Real-Runtime & Browser E2E Audits (`tests/runtime/`, `scripts/verify-pwa.mjs`)

- `tests/runtime/katex-runtime.test.ts`:
  - Reads every real theorem `.json` pack file from `packs/` (excluding `axioms.json`) and validates them with `validateCurriculumPacks`, plus validates and renders every field (`title`, `aliases`, `statement`, `intuition`) of `packs/axioms.json` (39 entries) with `validateAxiomsPack` and real KaTeX (`0` `katex-error`, `0` visible `$`).
  - Runs the real KaTeX engine (`renderMathTextToHtml`) across every field (including optional `examProof` whenever present) of every theorem on disk plus nested `\text{...}` `$...$` and malformed-brace regression cases, confirming zero `katex-error` nodes, zero unrendered visible `$` outside `<annotation>`, and valid `.katex` markup output (with `30_000 ms` timeout headroom for full-curriculum scaling).
  - Spawns `scripts/validate-packs.ts` via `tsx` as a real subprocess, verifying exit code `0` on `packs/` and exit code `1` with clear `stderr` diagnostics on temporary invalid theorem-pack (including invalid `examProof`) and invalid `axioms.json` fixtures (with `30_000 ms` timeout headroom).
- `tests/runtime/indexeddb-runtime.test.ts`:
  - Verifies atomic IndexedDB transaction rollback when `replaceAllState` aborts mid-transaction, upgrade transaction rollback when `onUpgrade` throws, legacy persisted record migration + `onUpgrade` hook execution, and real JSDOM execution of the synchronous `<head>` anti-flash script in `index.html` across explicit stored theme, OS `prefers-color-scheme: dark`, and throwing `localStorage` modes.
- `tests/runtime/pwa-build-runtime.test.ts`:
  - Executes real production `vite build` runs for both default relative (`./`) and GitHub Pages subpath (`VITE_BASE_PATH=/mathmate/`) targets, asserting `dist/sw.js` precaches the full 475-theorem JS bundle, CSS, icons, manifest, and all 19 `.woff2` KaTeX fonts with zero duplicates, validates `.github/workflows/deploy.yml` and `public/_headers`, and runs a real-subprocess `SIGTERM`/`SIGINT` regression test proving `scripts/verify-pwa.mjs` terminates active child processes, closes HTTP servers, deletes `/tmp/mathmate-ghpages-dist-*`, and exits with `143`/`130`.
- **Real-Browser Android PWA & Offline Audit (`npm run verify:pwa`)**:
  - Orchestrated by `scripts/verify-pwa.mjs` + `scripts/verify-pwa-browser.py` using real Google Chrome/Chromium via Python `playwright` (`pip install playwright`) at mobile Android viewport (`390x844`, DPR `2`, touch enabled).
  - Verifies: initial `THEOREM 1.1` KaTeX render + zero horizontal overflow (`scrollWidth <= 390`) + zero console/page/HTTP errors; `#FBF8F1` / `#191714` theme persistence across reload with zero pre-paint flash; Definitions + foldable Full Proof (`Hide Full Proof & Takeaway` bottom toggle and card header `Hide`), revealing/collapsing/hiding `HINT I` while Full Proof is unfolded, stepping `Hint Ladder 1→4`, unfolding/folding `Exam Proof (Symbolic)` (`EXAM PROOF · SYMBOLIC`, header `Hide Exam Proof`, bottom `Hide Exam Proof (Symbolic)`) independently of Full Proof with zero `390px` horizontal overflow (`scrollWidth <= 390`) + `Takeaway` clearing the fixed bottom bar; 1-tap `With Hints`/`Revisit`/`Solved` real IndexedDB persistence (verifying `maxHintTier = 4` remains monotonically persisted); all 12 populated sections (`475` theorems, `0` `Coming soon`), Side Track jumps (`LA · 45`), and `Review` queue; real browser JSON Export/Import roundtrip (+ fail-closed corrupt JSON); **true `offline: true` mode** after Service Worker activation & CacheStorage inspection (reloading offline, loading cached KaTeX fonts, and jumping across Main Lv. 8—confirming graceful omission of Exam Proof on `THEOREM 8.35`—& General Topology with `0` errors); offline 2-level proof drill-down (`THEOREM 1.16` linked definition → `THEOREM 1.10` → `THEOREM 1.1` `Base proof` + `With Hints` status + `1 deeper` on `1.7`, clicking `Even Integer` to open `AxiomView` with `WHY IT'S BEDROCK` and zero `Solved` button, returning cleanly up all levels, verifying 3-tab drawer `Curriculum` / `Axioms (39)` / `Review` fits at `390px` with `>= 44px` height and zero overflow, and browsing `Least Upper Bound Axiom (Completeness)` offline); **real-Chrome Android Back/Forward navigation (`[audit i]`)** verifying `page.go_back()` / `page.go_forward()` across `AxiomView`, Curriculum Drawer, drawer-skipping theorem/axiom jumps, multi-level drill-down (`1.16 → 1.10 → 1.1 → Back → 1.10 → 1.16 → 1.1`), in-app `← Back to ...` / `Return to ...` / multi-level breadcrumb jumps leaving zero phantom history entries, same-turn Blink async `popstate` race regressions (`Close Drawer`→`Open Drawer`, `Return to 1.16`→`Solved`), and full-page **Bedrocks & Axioms** reference view (`39` cards, `0` `.katex-error`, `6` filter pills `>= 44px`, zero overflow at both `390px` and `360px`, filtering `Integers (8)` via `replaceState`, opening `Even & Odd Integers`, double `page.go_back()` `AxiomView → BedrocksView (Integers) → StudyScreen`, and in-app `Back to Bedrocks & Axioms` leaving zero phantom history entries) while keeping `page.url` strictly unchanged; plus online/offline `/mathmate/` subpath verification (including Back from Drawer preserving `/mathmate/` URL and SW scope).

## CI Pipeline (`.github/workflows/ci.yml`)

Every pull request and push to `main` executes:

1. `npm ci`
2. `npm run typecheck`
3. `npm run test`
4. `npm run validate:packs`
5. `npm run build`

## Docker Compose Isolated Test & Runtime Verification

To validate the full suite and production Nginx PWA headers inside clean containers (covering both `/mathmate/` subpath hosting and `/` root parity for Tailscale Funnel path stripping):

```bash
# 1. Validate Compose configuration schema
docker compose config --quiet

# 2. Run typecheck + pack validation + 3-tier Vitest suite + production build inside the isolated test container
docker compose run --rm --build test

# 3. Boot production Nginx container (defaults to VITE_BASE_PATH=/mathmate/, loopback 127.0.0.1:5445 -> container port 8080) and wait for /healthz
docker compose up -d --build --wait app
docker compose ps   # verify 127.0.0.1:5445->8080/tcp

# 4. Verify subpath endpoints, relative redirect, 404 asset handling, SPA fallback, and root parity
curl -i http://127.0.0.1:5445/mathmate          # 301 with relative Location: /mathmate/
curl -i http://127.0.0.1:5445/mathmate/         # 200, Cache-Control: no-cache
curl -i http://127.0.0.1:5445/mathmate/sw.js
curl -i http://127.0.0.1:5445/mathmate/manifest.webmanifest
curl -i http://127.0.0.1:5445/mathmate/assets/missing.js   # 404 without immutable header
curl -i http://127.0.0.1:5445/mathmate/some/spa/route      # 200 index.html, no-cache
curl -i http://127.0.0.1:5445/mathmate/healthz
curl -i http://127.0.0.1:5445/healthz
curl -i http://127.0.0.1:5445/
curl -i http://127.0.0.1:5445/sw.js
curl -i http://127.0.0.1:5445/manifest.webmanifest
curl -i http://127.0.0.1:5445/assets/missing.js            # 404 without immutable header

# 5. (Optional) Expose & verify via Tailscale Funnel
tailscale funnel --bg --set-path=/mathmate http://127.0.0.1:5445
tailscale funnel status
# Tear down Funnel rule when done:
# tailscale funnel --set-path=/mathmate off

# 6. Clean up containers
docker compose down --remove-orphans
```

After every merge to `main`, follow `AGENTS.md` §6 and poll the live deployed URL every `60s` for up to `30 min` until HTTP `200` and a change-specific check confirm the new build is live before reporting completion.
