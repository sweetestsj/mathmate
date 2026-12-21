# Mathmate Architecture

Mathmate is an offline-first, mobile-first Progressive Web App (PWA) designed as a calm paper-companion for daily theorem-proving practice. It is structured around a **pure deterministic core** (`src/core/`) and a **thin shell** (`src/data/`, `src/App.tsx`, and upcoming persistence/UI layers).

## 1. Layer Boundaries

```
packs/*.json          Static offline curriculum packs (12 theorem packs + `axioms.json`)
     │
     ▼
src/data/packs.ts     Eager Vite glob importer (`import.meta.glob`, excluding `axioms.json`)
src/data/axioms.ts    Static loader for `packs/axioms.json` (39 bedrock entries)
     │
     ▼
src/core/             Pure, deterministic, side-effect-free domain engine
 ├── types.ts         Schema, section/axiom metadata (8 Main + 4 Side + 5 Axiom categories), backup types
 ├── curriculum.ts    Ordering, section summaries, non-blocking progression, review queue
 ├── drilldown.ts     Definition-to-theorem resolver, cycle-safe prerequisite DAG traversal, drill-down stack
 ├── axioms.ts        Cached axiom lookup, category grouping/filtering, unified `DefinitionTarget` resolver, reverse index
 ├── hints.ts         Progressive 0 -> 4 hint ladder state machine & monotonic max tier
 ├── math.ts          Inline `$...$` / display `$$...$$` parser, KaTeX renderer/validator, and `computeFitFontScale` helper
 ├── backup.ts        JSON backup serializer & fail-closed v0/v1 parser/migrator/sanitizers
 ├── history.ts       Pure serializable session-history schema, fail-closed parser & structural equality
 └── validator.ts     Schema, contiguous order, DAG prerequisite, axiom alias-collision, and strict KaTeX checks
     │
     ▼
src/storage/          Thin browser persistence & cross-tab synchronization shell
 ├── db.ts            IndexedDB (`mathmate-db`, v1) wrapper with atomic backup replace & fallback
 └── sync.ts          `BroadcastChannel('mathmate-sync')` + `storage` fallback & theme mirror
     │
     ▼
src/state/store.ts    Concurrency-safe (`gen++`) store, 0 ms optimistic updates, React hook
     │
     ▼
src/hooks/useAppHistory.ts  Race-safe (`navGen`) Browser History API shell preserving URL pathname & SW scope
src/hooks/useWakeLock.ts    Race-safe (`gen++`) Screen Wake Lock + visibilitychange re-acquire
src/components/             Warm-Paper Textbook UI (`StudyScreen`, `BedrocksView`, `AxiomView`, `HintLadder`, `CurriculumDrawer`, `MathText`)
scripts/validate-packs.ts   Build-time CLI running `src/core/validator.ts` on theorem packs + `packs/axioms.json`
index.html / src/App.tsx    Synchronous anti-flash pre-paint script + hydration-guarded React shell
```

### Pure Core Invariant (`src/core/`)

Modules under `src/core/` contain **zero** DOM (`window`, `document`), storage (`localStorage`, `sessionStorage`, `indexedDB`), network (`fetch`, `XMLHttpRequest`), or Node (`node:fs`, `node:path`) dependencies. Every helper fails closed on invalid or untrusted input without throwing—except `validateMathTextStrict`, which is explicitly designated for build-time/authoring validation and throws `MathValidationError` with exact character offsets.

## 2. Curriculum & Section Structure

- **8 Main Spine Levels (`track: "main"`, `level: 1..8`)**:
  1. Proof Foundations (35 theorems, `packs/main-lv1.json`)
  2. Inequalities & Combinatorics (35 theorems, `packs/main-lv2.json`)
  3. Calculus I (40 theorems, `packs/main-lv3.json`)
  4. Calculus II (45 theorems, `packs/main-lv4.json`)
  5. Infinite Series & Taylor (35 theorems, `packs/main-lv5.json`)
  6. Undergrad Real Analysis (45 theorems, `packs/main-lv6.json`)
  7. Multivariable & Metric Spaces (35 theorems, `packs/main-lv7.json`)
  8. Entry-Level Grad Analysis (35 theorems, `packs/main-lv8.json`)
- **4 Side Tracks (`level: 1`)**:
  - Linear Algebra (`linear-algebra`, 45 theorems, `packs/side-linear-algebra.json`)
  - Number Theory (`number-theory`, 40 theorems, `packs/side-number-theory.json`)
  - Abstract Algebra (`abstract-algebra`, 45 theorems, `packs/side-abstract-algebra.json`)
  - General Topology (`topology`, 40 theorems, `packs/side-topology.json`)

### Ordering & Progression (`src/core/curriculum.ts`)

- Theorems are strictly ordered by track (`main`, `linear-algebra`, `number-theory`, `abstract-algebra`, `topology`), then `level`, then 1-based `order`, with `id` tie-breaking.
- `getNextTheorem(theorems, progress, currentId)` advances one step in strict structured order (`idx + 1`), staying cleanly at the final theorem at the end of the curriculum, or resuming via `getNextUnfinishedTheorem` when `currentId` is missing/invalid.
- `getNextUnfinishedTheorem` prefers `'unseen'` theorems (searching forward from `afterId` and wrapping around) before falling back to `'revisit'` / `'with-hints'`, ensuring review items never block forward progression.
- `getReviewQueue` returns `'revisit'` and `'with-hints'` theorems in strict structured order.

### Proof Drill-Down Engine (`src/core/drilldown.ts`)

- `TheoremDefinition` supports an optional `theoremId?: string` field (100% backwards-compatible with existing packs).
- `normalizeConceptTitle` gently strips LaTeX delimiters/wrappers (retaining distinguishing math tokens such as digits in `\sqrt{2}` vs `\sqrt{3}`), parentheticals, possessives, diacritics, punctuation, and leading articles, with ASCII/plain-string fast paths.
- `isStrictlyPriorTheorem(candidate, current)` forbids self-links, allows declared `prerequisites`, requires `compareTheorems(candidate, current) < 0` within the same track, allows side tracks to reference foundational Main Spine theorems, and prevents Main Spine from implicitly matching into side tracks unless explicitly declared as a prerequisite.
- `resolveDefinitionTheorem(theorem, definition, theorems, theoremIndex)` resolves fail-closed in deterministic priority order:
  1. Explicit `definition.theoremId` (authoritative; fails closed if invalid or non-prior).
  2. Explicit theorem label citations in `definition.term` then `definition.body` (`Theorem L.O`, `LA · N`, `NT · N`, `AA · N`, `TOP · N`), picking highest meaningful token overlap with `definition.term` and breaking ties toward the concluding headline citation.
  3. Direct match against `theorem.prerequisites` (exact normalized match, then whole-phrase match with optional plural `s` when both titles have length `>= 6`).
  4. Exact normalized title match (`length >= 4`) against strictly prior same-track theorems (preferred) or Main Spine theorems for side tracks.
- Priority 2 (label lookup) and Priority 4 (normalized-title lookup) share a `WeakMap<readonly Theorem[], ...>` cache keyed by the `theorems` array reference (with length/head/tail mutation guards) so full-corpus resolution runs in `O(1)` per definition (`~13–14 ms` warm across all 475 theorems + transitive ancestors).
- `getPrerequisiteAncestors` / `getUnderlyingProofCount` perform cycle-safe iterative traversal over `prerequisites`, returning unique sorted transitive ancestors excluding `theorem.id` (`0` = `Base proof`).
- Pure immutable stack helpers (`pushDrillDown`, `popDrillDown`, `jumpToDrillDownIndex`, `clearDrillDown`) guard against empty/equal IDs, consecutive duplicates, and cycles (truncating to the existing ancestor index when re-entering an ancestor).

### Primitive Axioms & Bedrock Definitions (`packs/axioms.json`, `src/core/axioms.ts`)

- `packs/axioms.json` curates **39** textbook-grade bedrock entries (`kind: 'axiom' | 'definition'`) across 5 ordered categories: `logic` (8), `integers` (8), `sets` (5), `analysis` (11), and `structures` (7). It is explicitly excluded from `loadCurriculumPacks()` in `src/data/packs.ts` and loaded separately via `src/data/axioms.ts`.
- `resolveDefinitionTarget(theorem, definition, theorems, theoremIndex, axioms)` unifies every `Definitions & Allowed Tools` entry into a discriminated union `DefinitionTarget`:
  1. `{ kind: 'theorem', theorem }` — strictly prior theorem from `resolveDefinitionTheorem` (always takes precedence).
  2. `{ kind: 'axiom', axiom }` — canonical bedrock entry matched via `matchAxiomByTerm` (exact normalized match against `title` or curated `aliases`, backed by a `WeakMap` O(1) lookup table).
  3. `{ kind: 'local-definition', definition, sourceTheoremId }` — fallback so **100%** of all 477 definitions across 475 theorems remain clickable and drill-downable.
- `getTheoremsUsingAxiom(axiom, theorems, theoremIndex, axioms)` maintains a 3-level `WeakMap`-cached reverse index keyed on `(theorems, theoremIndex, axioms)` mapping each canonical axiom ID to sorted unique theorems whose definitions resolve to that axiom (excluding definitions shadowed by a prior theorem), returning shallow copies to prevent cache mutation.
- `groupAxiomsByCategory(axioms)` and `filterAxiomGroupsByCategory(axioms, category)` (with `isValidAxiomCategory` fail-closed guard returning all groups on invalid inputs) return ordered category groups for the drawer's `Axioms` tab and the full-page `BedrocksView`.

## 3. Hint Ladder (`src/core/hints.ts`)

The hint state machine operates over discrete tiers `HintTier = 0 | 1 | 2 | 3 | 4`:

- `0`: No Hints
- `1`: Hint I · Direction
- `2`: Hint II · Key Idea
- `3`: Hint III · Proof Outline
- `4`: Full Proof & Takeaway

`revealNextHint` steps deterministically (`0 → 1 → 2 → 3 → 4 → 4`), while `MAX_INCREMENTAL_HINT_TIER = 3`, `revealNextIncrementalHint` (`0 → 1 → 2 → 3 → 3`), `canRevealNextIncrementalHint(currentTier)` (accepting an optional unused second parameter for caller compatibility so incremental hints remain revealable even while Full Proof is unfolded), `isFullProofVisible(currentTier, fullProofVisible?)` (honoring explicit boolean `fullProofVisible` directly so Full Proof can fold back cleanly to `false`, and falling back to `currentTier >= 4` when omitted or non-boolean), `canRevealFullProof(currentTier, fullProofVisible?)`, `getFullProofActionLabel(fullProofVisible)`, `hasExamProof(theorem)` (fail-closed non-empty trimmed string check), `getExamProofActionLabel(examProofVisible)`, `INITIAL_COLLAPSED_HINTS`, and pure immutable `toggleHintCollapsed(collapsed, tier)` decouple incremental hints (`1..3`) from independent foldable Full Proof and optional Exam Proof (Symbolic) visibility. `computeMaxHintTier` enforces monotonic persistence (`maxHintTier = 4` when Full Proof or Exam Proof is revealed; folding hints, Full Proof, or Exam Proof never reduces persisted `maxHintTier`).

## 4. Math Parsing, Rendering & Strict Validation (`src/core/math.ts`)

- `parseMathSegmentsWithDiagnostics` scans inline `$...$` and display `$$...$$` expressions in linear time while tracking consecutive preceding backslashes (`\$` literal outside math mode, preserved inside math mode) and text-mode brace frames (`\text{...}`, `\textbf{...}`, `\textit{...}`, `\textrm{...}`, `\textsf{...}`, `\texttt{...}`, `\textnormal{...}`, etc.) so nested `$...$` expressions inside text commands stay within a single math segment while unclosed braces fail closed.
- **Runtime path (`renderMathTextToHtml`)**: Fails closed—unclosed delimiters degrade to escaped plain text and KaTeX parse errors fall back to HTML-escaped source text rather than throwing or rendering `katex-error` nodes.
- **Validation path (`getMathValidationIssues` / `validateMathTextStrict`)**: Rejects unclosed delimiters, empty math blocks (`$ $`, `$$$$`), and any KaTeX `strict: 'error'` violation, reporting exact character offsets.
- **Fit-to-width scaling (`computeFitFontScale`)**: Pure fail-closed helper returning a proportional scale factor in `[minScale, 1]` (default `minScale = 0.45`) with a `0.98` subpixel safety margin rounded down to 3 decimals so wide display math fits strictly inside its card without horizontal scrolling or clipping (returns `1` when content fits or on invalid/non-positive/non-finite inputs).

## 5. Backup Serialization & Migration (`src/core/backup.ts`)

- `serializeBackup` emits deterministic schema `version: 1` JSON with sorted theorem IDs.
- `parseBackup` parses JSON strings or objects fail-closed without throwing:
  - Rejects invalid JSON, non-plain objects, and unsupported schema versions (`version > 1` or `< 0`).
  - Migrates legacy `version: 0` / unversioned payloads (`records` → `progress`, `darkMode` → `theme`, `hintTier` → `maxHintTier`, string status shorthands).
  - Strips unknown or corrupt progress entries, skips `Object.prototype` / prototype-pollution keys (`__proto__`, `constructor`, `prototype`, `toString`, `valueOf`, etc.), prevents untrimmed progress keys from overwriting exact keys, normalizes `-0` to `+0`, and clamps hint tiers/timestamps cleanly.

## 6. Pack Validation & Offline PWA Build

- `src/core/validator.ts` verifies pack-level and theorem-level schema completeness, safe slug IDs (`[A-Za-z0-9][A-Za-z0-9_-]*`, disallowing reserved `Object.prototype` keys), globally unique theorem IDs, contiguous 1-based `order` per pack, existence of all `prerequisites`, strictly preceding same-pack prerequisite order, global cycle freedom (3-color DFS), and strict KaTeX correctness across every math-bearing field (`title`, `statement`, `definitions[].term`, `definitions[].body`, `hints[0..2]`, `proof`, optional `examProof` when defined—also rejecting empty/whitespace, raw `**` Markdown in non-math prose, and unrendered `$` outside math mode—and `takeaway`). All 12 curriculum packs—all 8 Main Spine packs (`packs/main-lv1.json` 35, `packs/main-lv2.json` 35, `packs/main-lv3.json` 40, `packs/main-lv4.json` 45, `packs/main-lv5.json` 35, `packs/main-lv6.json` 45, `packs/main-lv7.json` 35, `packs/main-lv8.json` 35) and all 4 Side Tracks (`packs/side-linear-algebra.json` 45, `packs/side-number-theory.json` 40, `packs/side-abstract-algebra.json` 45, `packs/side-topology.json` 40)—ship **475/475** bespoke mobile-narrow university final-exam symbolic `examProof` entries ending in `\blacksquare`, formatted inside `$$\begin{aligned}...\end{aligned}$$` with every top-level logical deduction arrow (`\implies`, `\Rightarrow`, `\iff`, `\Leftrightarrow`, `\overset{...}{\implies}`, `\overset{...}{\Rightarrow}`, `\overset{...}{\iff}`) starting on its own fresh `\\ &` line, `\\[8pt]` paragraph breaks between logical phases, and zero standalone orphan citation lines (in real-Chrome `360x740` audits of the built app, all **475/475** `examProof` blocks render with zero `katex-error` nodes, zero horizontal scroll, and `>= 0.712` fit scale—minimum `main-lv7-34` & `main-lv8-17 = 0.712`; `THEOREM 1.2` & `THEOREM 1.3 = 1.000`; `THEOREM 2.26 = 0.970`; `TOP · 17 = 0.935`; `TOP · 40 = 0.726`; `AA · 44 = 0.842`; and wide single-line display equations in Lv. 3–4, Lv. 6, Lv. 7–8, LA, NT, AA, and TOP statements/proofs are wrapped in `\begin{aligned}` to prevent `0.45` minimum-scale clamping on `360px` screens). `validateAxiomsPack` validates `packs/axioms.json` with safe unique IDs, contiguous 1-based `order`, valid `category`/`kind`, strict KaTeX across `title`/`aliases`/`statement`/`intuition`, zero raw `**` Markdown in non-math prose, and zero normalized term/alias collisions within or across axioms. `scripts/validate-packs.ts` validates both theorem packs and `packs/axioms.json` (requiring `packs/axioms.json` on default runs).
- `vite.config.ts` supports configurable `VITE_BASE_PATH` (defaulting to `'./'` for relative static hosting on Cloudflare Pages, and set to `'/mathmate/'` for GitHub Pages), sets `manifest.start_url` and `manifest.scope` cleanly for both relative and subpath roots (while keeping icon `src` relative to `manifest.webmanifest` so `vite-plugin-pwa` hashes them from `public/`), bundles KaTeX CSS and all `.woff2`/`.woff`/`.ttf` math fonts into `dist/assets/`, sets `workbox.maximumFileSizeToCacheInBytes: 5 * 1024 * 1024` so the full 475-theorem bundle (`~1.86 MB` JS, `~2.92 MiB` total precache) is never dropped by Workbox's default `2 MiB` ceiling, and restricts `workbox.globPatterns` to `['**/*.{js,css,html,woff,woff2,ttf}']` so `includeAssets` + manifest entries precache each icon/manifest exactly once with zero duplicates.
- **Static hosting & SPA fallback (`public/_headers`, `.github/workflows/deploy.yml`)**: Mathmate uses no path-based client routing (`currentTheoremId` is stored in IndexedDB) and registers Workbox's `NavigationRoute` for in-scope navigations; omitting `public/404.html` preserves Cloudflare Pages' built-in 200 SPA fallback while `public/_headers` sets `Cache-Control: no-cache` on `/sw.js`, `/registerSW.js`, `/manifest.webmanifest`, and `/index.html`, and `public, max-age=31536000, immutable` on hashed `/assets/*`. `.github/workflows/deploy.yml` builds with `VITE_BASE_PATH=/mathmate/` and deploys `dist/` to GitHub Pages.

## 7. IndexedDB Persistence, Cross-Tab Sync & Concurrency-Safe Store

- **IndexedDB storage (`src/storage/db.ts`)**:
  - Opens `mathmate-db` (schema version `1`) with object stores `progress` (`keyPath: 'theoremId'`) and `settings` (key `'app'`), plus `onupgradeneeded` migration hooks (`runDefaultSchemaMigrations` + optional `onUpgrade`, aborting the upgrade transaction cleanly if a migration throws).
  - Reuses pure `src/core/backup.ts` sanitizers (`sanitizeAppSettings`, `sanitizeProgressEntry`, `sanitizeProgressMap`) on both reads and writes so legacy or partial entries migrate cleanly and corrupt records fail closed.
  - `replaceAllState` performs `progress.clear()`, all `progress.put(...)`, and `settings.put(...)` inside a single `'readwrite'` IndexedDB transaction so backup imports commit or roll back atomically.
  - Fails closed without throwing when `indexedDB` is unavailable, blocked, or throws in private browsing (`available: false`).
- **Cross-tab live sync & anti-flash startup (`src/storage/sync.ts`, `index.html`)**:
  - `createSyncTransport` uses `BroadcastChannel('mathmate-sync')` with an automatic `localStorage` `storage` event fallback, filtering self-echoes by per-tab `tabId` and sanitizing incoming payloads fail-closed.
  - Mirrors only `'light' | 'dark'` to `localStorage` (`mathmate:theme`). A synchronous `<head>` script in `index.html` reads `mathmate:theme` (falling back to `prefers-color-scheme: dark` only when unset) and sets `document.documentElement.dataset.theme`, `.dark`, and `<meta name="theme-color">` before first paint.
- **Concurrency-safe store (`src/state/store.ts`)**:
  - Mutating async actions (`hydrate`, `setTheoremStatus`, `recordHintReveal`, `setCurrentTheorem`, `setTheme`, `setWakeLockPreferred`, `importBackupJson`, `handleCrossTabMessage`) increment a monotonic generation counter (`gen++`) after no-op early-return checks (including `hydrate()` cache-hit fast paths).
  - User mutations update memory optimistically (`0 ms`) and persist asynchronously; if an older hydration or persistence promise resolves after a newer local mutation or full replacement (`myNonDeltaGen !== nonDeltaGen` / `myGen !== gen`), stale writes are discarded cleanly.
  - Partial pre-hydration cross-tab deltas (`progress-updated`, `settings-updated`) arriving before initial `hydrate()` finishes are buffered and merged cleanly on top of loaded DB state (preserving all pre-existing IDB records while letting newer timestamps win).
  - Preserves the pre-paint theme mirror whenever `!hasPersistedSettings` (even when `progress` is non-empty), tracks `hydrated`, exposes `getExternalNavGeneration()` (incremented on cross-tab `currentTheoremId` changes, cross-tab `state-replaced`, and `importBackupJson`), exposes idempotent `useMathmateStore` via `useSyncExternalStore`, and exposes `exportBackupJson()` / fail-closed `importBackupJson()`.
  - In `StudyScreen`, `drillState` binds `drillStack` to `{ theoremId, externalNavGen }` (zero `useEffect` loops) so any external cross-tab jump (including jumping to the parent theorem or round-tripping back) or `state-replaced` backup import (even landing on the same theorem ID) immediately derives `[]`, while non-navigating progress/theme sync preserves the active drill-down session.

## 8. Warm-Paper Textbook UI, Wake Lock & PWA (`src/components/`, `src/hooks/`)

- **Visual design (`src/index.css`)**: Warm ivory paper light theme (`#FBF8F1`, card `#F4EFE4`, ink `#241E17`, border `#E4DAC8`, terracotta `#8C3B2B`) and low-glare warm charcoal dark theme (`#191714`, card `#221F1B`, ink `#ECE5D8`, border `#332E27`, accent `#D9826C`), Georgia/book serif typography for proofs/statements, small-caps `.textbook-label` headers, `44px+` touch targets, `env(safe-area-inset-bottom)` padding, **vertical-scroll-only layout** (zero `overflow-x: auto/scroll` anywhere in `src/`; `.math-prose .katex` allows inline wrapping while `.math-prose .katex-display` uses `overflow-x: clip; max-width: 100%;` with `display: inline-block; white-space: nowrap; max-width: none;` on its inner `.katex` child for exact natural-width measurement), and `prefers-reduced-motion: reduce` support.
- **Idempotent math rendering & auto-fit (`src/components/MathText.tsx`)**: Memoized `{ __html }` rendering via `renderMathTextToHtml` prevents redundant `innerHTML` writes when math strings are unchanged. When display math is present, a `useLayoutEffect` pass (plus loop-free `ResizeObserver` keyed to each `.katex-display`'s rounded `clientWidth` and a `gen++`-guarded `document.fonts?.ready` re-measure when fonts are still loading) applies proportional `fontSize` via `computeFitFontScale`—accounting for horizontal padding and executing an idempotent fast path when container width and scale are unchanged—so every `.katex-display` fits without horizontal scrolling, clipping, or observer loops.
- **Study Screen & Progressive Hint Ladder (`src/components/StudyScreen.tsx`, `src/components/HintLadder.tsx`)**:
  - Sticky calm header with section pill, Screen Wake Lock toggle, Light/Dark toggle, and Curriculum Map button.
  - Calm **Drill-Down Breadcrumb Bar** (`nav[aria-label="Proof drill-down breadcrumb"]`) rendered above the theorem card whenever `drillStack.length > 0`, featuring a primary `← Return to <Parent>` button (`min-h-[44px]`), a `Drilling down` context label, and (at depth `>= 2`) a `flex-wrap` ancestor trail allowing 1-tap jumps back to any ancestor without horizontal scrolling. Jumping via `CurriculumDrawer` (Curriculum Map / Review Queue) or successful backup import clears `drillStack`.
  - Theorem workspace keyed by `theorem.id` so `Definitions & Allowed Tools` and `HintLadder` reset (`hintTier = 0`, `collapsedHints = { 1: false, 2: false, 3: false }`, `fullProofVisible = false`, `examProofVisible = false`) on every theorem transition. Inside `Definitions & Allowed Tools`, **100%** of entries are clickable warm-paper cards (`min-h-[44px]`) routed via `resolveDefinitionTarget`: prior theorems show theorem label, status indicator, and chevron; canonical axioms/definitions show `AXIOM` or `DEFINITION` badges and open `AxiomView`; local definitions show `DEFINITION` and open a local bedrock view. Prerequisite chips display depth cues (`Base proof` or `<N> deeper`), status indicators, and push onto `drillStack`.
  - **Bedrocks & Axioms Reference View (`src/components/BedrocksView.tsx`)**: Full-page calm warm-paper textbook appendix launched from `Browse All Bedrocks & Axioms` at the top of the drawer's `Axioms` tab (`replaceFromDrawer` so Back skips the closed drawer). Features a `← Return to <Active Theorem Label>` breadcrumb and matching single-button bottom bar (no `Revisit | With Hints | Solved` controls), wrapping `>= 44px` category filter pills (`All (39)`, `Logic (8)`, `Integers (8)`, `Sets (5)`, `Analysis (11)`, `Structures (7)` with `aria-pressed` and `replaceState` updates), and grouped inline axiom/definition cards with `AXIOM`/`DEFINITION` badges, full KaTeX statements (auto-fitted `.katex-display`, zero horizontal scroll), `WHY IT'S BEDROCK` callouts, and `"Used in N theorems →"` / `"Inspect details →"` buttons that `pushState` into `AxiomView` with a `← Back to Bedrocks & Axioms` return path preserving the selected category filter. Bound to `externalNavGen` so cross-tab navigation or backup import clears the view cleanly while non-navigating progress updates keep it open.
  - **Axiom / Bedrock View (`src/components/AxiomView.tsx`)**: Renders canonical axioms/definitions and local bedrock definitions without overwriting persisted `currentTheoremId` or `drillStack`. Features a calm `flex-wrap` breadcrumb bar (multi-level trail when reached via proof drill-down, allowing long axiom titles to wrap cleanly; optional `returnLabel` override—e.g. `Back to Bedrocks & Axioms` when drilled from `BedrocksView`—or aligned `Return to <Active Theorem>` / `Return to Study`), formal KaTeX statement, `WHY IT'S BEDROCK` callout box, clickable `"Theorems Built on This"` chips (live-updated from `progress`), and a single full-width bottom-bar return button (`Back to Bedrocks & Axioms` / `Back to <Parent>` / `Return to <Active Theorem>`) replacing `Revisit | With Hints | Solved`. Bound to `{ externalNavGen, originTheoremId }` so cross-tab navigation or backup import dismisses stale overlays while non-navigating progress/theme updates keep the view live.
  - `HintLadder` renders revealed incremental hint cards (`1..3`) with accessible full-width collapsible headers (`aria-expanded`), keeps the incremental hint controls row (`Reveal Hint I / II / III` with `1/3..3/3` counter whenever `tier < 3`, plus a compact `Hide hints` button whenever `tier > 0` to reset back to tier `0`) directly below the hints even while Full Proof is unfolded, renders a header `Hide` control on the `FULL PROOF` card, and keeps the bottom Full Proof toggle button (`Reveal Full Proof & Takeaway` / `Hide Full Proof & Takeaway`, `aria-expanded`) always accessible below the card. Directly below the Full Proof button, when `hasExamProof(theorem)` is true, `HintLadder` renders an independently toggleable `Reveal Exam Proof (Symbolic)` / `Hide Exam Proof (Symbolic)` button (`min-h-[44px]`, `aria-expanded`) and warm-paper `EXAM PROOF · SYMBOLIC` card (with header `Hide` control and auto-fitted `.katex-display` final-exam chains—every top-level deduction arrow on its own newline and `\\[8pt]` paragraph breaks across all **475/475** theorems in all 12 packs, scaling `>= 0.712` at `360x740`). Folding hints, Full Proof, or Exam Proof is purely local view state and never reduces persisted `maxHintTier`; the paper-practice hidden-hints caption hides once either Full Proof or Exam Proof is open.
  - Fixed 1-tap bottom bar (`Revisit` | `With Hints` | `Solved`) commits optimistic status updates (`0 ms`); when `drillStack.length > 0` it pops back up to the parent theorem for bottom-up proof work, and when `drillStack.length === 0` it advances via `getNextTheorem`.
- **Curriculum Map, Axioms Index, Review Queue & Backup (`src/components/CurriculumDrawer.tsx`)**: Slide-over modal with `Escape` / backdrop close, body scroll lock, vertical-only scrolling (`overflow-x-hidden overflow-y-auto` so browsers never compute `overflow-x: auto`), and 3 compact mobile-safe tabs (`Curriculum`, `Axioms (N)`, `Review (N)` fitting cleanly at `360px` with `>= 44px` tap targets): all 8 Main Levels + 4 Side Tracks, a top `Browse All Bedrocks & Axioms` button plus categorized Axioms & Bedrock Definitions with `AXIOM`/`DEF` badges and theorem usage counts, optional manual `Review` queue, and 1-tap JSON Export / Import controls.
- **Browser History API Navigation (`src/core/history.ts`, `src/hooks/useAppHistory.ts`)**:
  - `src/core/history.ts` defines the pure, frozen, serializable `MathmateHistoryState` (`__mathmateHistory: 1`, `theoremId`, `drillStack`, `axiom`, `bedrocksCategory`, `drawerOpen`), fail-closed `createHistoryState` (returning a frozen empty state on `null`/non-object/throwing inputs and normalizing invalid `bedrocksCategory` or illegal `drilldown`/`local-definition` + `bedrocksCategory` combinations to `null`), fail-closed `parseHistoryState` / `isMathmateHistoryState` (defaulting omitted `bedrocksCategory` to `null` for backwards compatibility while rejecting invalid category values, illegal `drilldown`/`local-definition` + `bedrocksCategory` combinations, non-plain objects, missing version markers, prototype-polluting keys, invalid axiom kinds/modes, sparse arrays, and throwing getters/proxies, and deduplicating `drillStack` entries preserving first-seen order without throwing), and `areHistoryStatesEquivalent` for idempotency.
  - `createAppHistoryController` / `useAppHistory` wrap all `window.history` calls in `try/catch` and pass `''` with no URL argument (`pushState(next, '')` / `replaceState(next, '')`), preserving `window.location.pathname` and `/mathmate/` Service Worker scope.
  - Initial hydrated load calls `replaceState` once (zero dummy entry); opening the Curriculum Drawer, theorem/axiom/local-definition drill-down, drilling from `BedrocksView` into `AxiomView` (preserving `bedrocksCategory`), `"Theorems Built on This"` jumps, and bottom-bar theorem advances (`drillStack.length === 0`) call `pushState`; switching `BedrocksView` category filter pills calls `replaceState` (preventing Back-stack spam); selecting a theorem, axiom, or `Browse All Bedrocks & Axioms` from the open Drawer replaces the drawer entry (or pops `1` / `2` entries back to an existing `BedrocksView` when re-opening from filtered `BedrocksView` or a nested `AxiomView`, queueing `replaceState('all')` if the prior category differed) so Android Back skips the closed drawer and leaves zero phantom entries; cross-tab `externalNavGen` updates and backup imports call `replaceState`.
  - In-app `Close` / `Escape` / backdrop / `← Return to ...` / `← Back to ...` / `← Back to Bedrocks & Axioms` / multi-level breadcrumb jumps update React state synchronously (`0 ms`) while popping matching session entries via `history.back()` / `history.go(-delta)`. At most one programmatic traversal (`pendingTraversal`) is in flight at a time: any subsequent `pushState` / `replaceState` / `popToState` updates the logical shadow stack synchronously and queues in FIFO `deferredOps` until the expected `popstate` arrives (silently consumed, then flushed in order onto the settled browser history pointer) or a `150ms` fallback timer fires (armed after yielding one `0 ms` macrotask so heavy synchronous renders such as mounting 39 KaTeX cards cannot exhaust the fallback window before `popstate` runs; cleared on `popstate` or `destroy()`), eliminating both the Blink async `popstate` race and render-stall premature fallbacks while leaving zero phantom entries. `window.popstate` ignores `null`/corrupt payloads fail-closed, validates restored theorem/axiom/local-definition IDs against loaded indexes, skips scrolling when only `drawerOpen` changed, and restores views without re-pushing duplicate entries.
- **Screen Wake Lock (`src/hooks/useWakeLock.ts`)**: `createWakeLockController` guards `navigator.wakeLock.request('screen')` with `gen++` so rapid toggle-offs or superseded requests immediately release stale sentinels; automatically re-acquires on `visibilitychange` (`visible`) and degrades gracefully when unsupported or denied.
- **PWA assets & end-to-end audit (`public/`, `vite.config.ts`, `scripts/verify-pwa.mjs`, `scripts/verify-pwa-browser.py`)**: Standalone manifest (`display: 'standalone'`, `orientation: 'portrait-primary'`) with `icon.svg`, `pwa-192x192.png`, `pwa-512x512.png`, and `apple-touch-icon.png` precached offline by Workbox (`68` unique entries), verified in real headless Chrome at mobile viewport (`390x844`, DPR 2) across online, `offline: true` reload, and Android Back/Forward history navigation scenarios.

## 9. Reproducible Docker & Docker Compose Workflow

Static hosting on GitHub Pages (`.github/workflows/deploy.yml`) and Cloudflare Pages (`public/_headers`) remains unchanged; Docker provides an optional reproducible container workflow for local serving, HMR development, and isolated verification:

- **`.dockerignore`**: Excludes `node_modules`, `dist`, `.git`, `.github`, `coverage`, `playwright-report`, `test-results`, `.vite`, `*.local`, and `.DS_Store` from the Docker build context.
- **Multi-stage [`Dockerfile`](../Dockerfile)**:
  - `deps` (`node:22-alpine`): installs exact locked dependencies (`npm ci`) in `/app`.
  - `dev`: exposes Vite HMR dev server on port `5173` (`--host 0.0.0.0 --port 5173`).
  - `test`: installs `bash`, `git`, and `python3` (for shell auto-deploy script/git fixture tests and `scripts/verify-pwa.mjs` signal-handling tests) and runs `npm run typecheck && npm run validate:packs && npm run test && npm run build`.
  - `builder`: validates packs and runs `npm run build` with configurable `ARG VITE_BASE_PATH=./`.
  - `prod` (`nginx:1.27-alpine`): serves `/app/dist` from `/usr/share/nginx/html` on port `8080` with `HEALTHCHECK` polling `http://127.0.0.1:8080/healthz` via `wget -qO-`.
- **Nginx configuration (`docker/nginx.conf`)**:
  - Listens on port `8080` (compatible with both `nginx:1.27-alpine` and unprivileged Nginx) with `absolute_redirect off;` so redirects remain relative behind HTTPS reverse proxies such as Tailscale Funnel.
  - Serves identical PWA files, MIME types, and headers at **both** `/mathmate/` (direct access and path-preserving reverse proxies) and `/` (path-stripping proxies such as `tailscale funnel --bg --set-path=/mathmate http://127.0.0.1:5445`), enabling gzip across text/CSS/JS/JSON/SVG/webmanifest assets and exposing both `/healthz` and `/mathmate/healthz` (`200 ok\n`, `text/plain`, `Cache-Control: no-store`).
  - Redirects `= /mathmate` (`301 /mathmate/`), serves `/mathmate/sw.js`, `/mathmate/registerSW.js`, `/mathmate/manifest.webmanifest` (`application/manifest+json`), and `/mathmate/index.html` via `alias` with `Cache-Control: no-cache`, serves `/mathmate/assets/` via `alias` + `try_files $uri =404;` (returning `404` without `immutable` on missing assets), and provides `/mathmate/` SPA fallback via `alias` + `@spa_fallback` (`rewrite ^ /index.html break;`, `Cache-Control: no-cache`) alongside identical root locations (`/sw.js`, `/registerSW.js`, `/manifest.webmanifest`, `/index.html`, `/assets/`, `/`).
  - Maintains exact PWA cache-header parity with `public/_headers` while repeating `X-Content-Type-Options: nosniff` and `Referrer-Policy: strict-origin-when-cross-origin` inside every `location` block that sets `add_header`.
- **Compose orchestration (`docker-compose.yml`)**:
  - `app` (default service): builds `target: prod` with `build.args.VITE_BASE_PATH: ${VITE_BASE_PATH:-/mathmate/}` (overrideable via `VITE_BASE_PATH=./`), binds `127.0.0.1:${MATHMATE_PORT:-5445}:8080` (`5445 = 1000 + (0xc74f0c2d % 9000)` from `sha256("mathmate")`, loopback-bound for reliable Colima SSH port-forwarding on macOS), and defines the `/healthz` healthcheck (`docker compose up -d --build --wait`).
  - `dev` (`profiles: ["dev"]`): builds `target: dev` with `environment.VITE_BASE_PATH: ${VITE_BASE_PATH:-/mathmate/}`, binds `127.0.0.1:${MATHMATE_DEV_PORT:-5173}:5173`, and bind-mounts `.:/app` alongside an isolated `/app/node_modules` volume (`docker compose --profile dev up`).
  - `test` (`profiles: ["test"]`): builds `target: test` and executes the full verification suite (`docker compose run --rm --build test` or `docker compose --profile test run --rm test`).
- **macOS `launchd` auto-deploy & standing shipping discipline (`scripts/mac-auto-deploy.sh`, `scripts/install-mac-autodeploy.sh`, `AGENTS.md` §6)**:
  - `scripts/mac-auto-deploy.sh`: unsets `CDPATH`, preserves any caller-provided `docker` on `PATH` before exporting `/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin:${PATH:-}` for `launchd`, acquires a non-blocking `mkdir` lockdir (`/tmp/mathmate-autodeploy.lock`, overrideable via `MATHMATE_LOCK_DIR`) with strict `^[1-9][0-9]*$` PID validation, `0.2s` missing-PID grace period, reclaim-mutex-serialized atomic `mv` stale-lock takeover (preventing TOCTOU/ABA races and deadlocks on missing/empty/corrupt/`0` PIDs), and ownership-checked `EXIT`/`INT`/`TERM` trap cleanup. Exits `0` gracefully with UTC logs if `MATHMATE_DIR` (default `~/projects/mathmate`) is missing or `docker info` is not yet ready, tracks the last successfully deployed SHA atomically in `.git/mathmate-last-deployed-sha` (initialized on first run to `HEAD`) so transient `docker compose` failures retry automatically on the next `60s` tick, exits `0` quietly when `HEAD == origin/main == deployed`, and runs `git pull --ff-only origin main` + `docker compose up -d --build --force-recreate` with UTC old → new SHA logs otherwise.
  - `scripts/install-mac-autodeploy.sh`: unsets `CDPATH`, preserves caller-provided `launchctl` while exporting standard Homebrew/system `PATH` for minimal environments, idempotently generates and installs `~/Library/LaunchAgents/com.mathmate.autodeploy.plist` (`RunAtLoad = true`, `StartInterval = 60`, `WorkingDirectory` + `EnvironmentVariables.MATHMATE_DIR`, logs to `~/Library/Logs/mathmate-autodeploy.log`) with Bash 3.2/5.2+-portable XML escaping, atomic temp-file write + `plutil -lint` (when present), `launchctl bootout` (with `gui/<uid>/<label>` fallback) + `launchctl bootstrap`, plus `--dry-run` and `--uninstall`.
  - Operational discipline (`AGENTS.md` §6): Local verification → PR & auto-merge (CI green + Reviewer + Adversarial QA) → mandatory post-merge live-site polling every `60s` up to `30 min` until HTTP `200` + change-specific check confirm the new build → report only once live.
