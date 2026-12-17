# Mathmate — Engineering Principles & Operating Disciplines

## 1. Core Engineering & Architecture Principles
- **Pure core, thin shell:** Keep domain logic, curriculum indexing/ordering, hint ladder state machines, backup parsing/validation, and math rendering helpers in pure, deterministic, side-effect-free modules under `src/core/` (no DOM, network, or storage calls inside) so they run in `<1 ms` and are exhaustively testable.
- **Instant deterministic baseline, async enhancement:** Deliver immediate deterministic results first (`0 ms`, zero extra compute/API calls); treat async persistence, wake lock, or service worker updates as cancellable, non-blocking enhancements with graceful fallbacks.
- **Concurrency & race safety:** Guard every async flow with monotonic generation counters (`gen++`)—including cache-hit fast paths—so stale or superseded promises can never overwrite or clear newer state.
- **Idempotent UI & clean layering:** Never emit redundant DOM/render writes on unchanged state (signature/equality checks to prevent observer loops); isolate visual layers cleanly, keep overlays non-blocking (`pointer-events: none` where appropriate), respect `prefers-reduced-motion`, and clamp layouts to the viewport.
- **Anti-flash startup & live sync:** Guard async-loaded settings so defaults never flash before storage resolves, sync live setting/progress changes across tabs with zero extra compute calls, and migrate legacy persisted values cleanly for backwards compatibility.
- **Preserve defaults & contracts:** Never change user-facing defaults or break existing behavior unless explicitly requested. Fail closed on invalid/untrusted inputs—never throw from parsers or helpers.

## 2. Testing & Quality Bar
- **Three-tier test coverage:** Every feature/fix ships with (1) fast pure unit tests, (2) integration/E2E wiring tests, and (3) real-runtime tests (real KaTeX, real IndexedDB/browser runtime—do not mock away the core engine).
- **CI determinism:** Avoid fragile timing or speed-dependent assertions; tests must pass reliably across both local and CI runners.
- **Regression lock-in:** Every bug found in QA or production gets a dedicated regression test reproducing the exact failure before merging.
- **Docs in the same PR:** Keep `docs/architecture.md` and `docs/TESTING.md` updated in the same PR as the code change.

## 3. Workflow, Roles & Model Routing
- **GitHub as shared state:** Track work in GitHub Issues (`status:ready` → `status:in-progress` → `status:in-review` → `status:done`). Never push directly to `main`; use small, focused feature branches (`issue-<n>-<slug>`) and non-draft PRs with `Closes #<n>`.
- **Role separation + Adversarial QA:** Separate **Dev**, **Reviewer**, **Adversarial QA**, and **Merger**. Adversarial QA actively probes edge cases, symmetry, concurrency/cache races, and real-runtime behavior. Both Reviewer (`reviewer:approved`) and QA (`qa:approved`) must explicitly approve on the PR before merge.
- **Model routing:**
  - `pro` for Dev and Adversarial QA on core logic, algorithms, state machines, storage/concurrency, and curriculum packs.
  - `flash` for Reviewer (all PRs), Merger, and pure UI/polish PRs.

## 4. Merge Governance
- **Human-on-the-loop (default):** `merger` (`flash`) squash-merges and deletes the branch only when all 5 gates pass: (1) `OPEN` & non-draft, (2) `reviewer:approved` AND `qa:approved`, (3) zero `:changes` labels, (4) mergeable, (5) all required CI checks green. Then closes/labels linked issues `status:done` and syncs local `main`.
- **Opt-in human-in-the-loop:** If requested ("hold for review" / "don't auto-merge"), stop before merge and present the approved green-CI PR.

## 5. Curriculum Pack Schema
All theorem packs live in `packs/` (`packs/main-lv1.json` … `packs/main-lv8.json`, `packs/side-linear-algebra.json`, `packs/side-number-theory.json`, `packs/side-abstract-algebra.json`, `packs/side-topology.json`).
Each theorem entry contains:
- `id` (string, globally unique, e.g. `main-lv1-01`)
- `track` (`"main"` | `"linear-algebra"` | `"number-theory"` | `"abstract-algebra"` | `"topology"`)
- `level` (integer `1..8` for `main`, `1` for side tracks)
- `order` (1-based contiguous integer within the pack)
- `title` (string)
- `tags` (non-empty `string[]`)
- `prerequisites` (`string[]` of valid prior theorem `id`s; acyclic)
- `statement` (string with `$...$` / `$$...$$` KaTeX-valid math)
- `definitions` (`Array<{ term: string; body: string }>`)
- `hints` (tuple of 3 strings: `[direction, keyIdea, proofOutline]`)
- `proof` (string, complete rigorous proof)
- `takeaway` (string, 1–2 sentence reusable technique)
