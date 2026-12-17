# Mathmate Architecture

Mathmate is an offline-first, mobile-first Progressive Web App (PWA) designed as a calm paper-companion for daily theorem-proving practice. It is structured around a **pure deterministic core** (`src/core/`) and a **thin shell** (`src/data/`, `src/App.tsx`, and upcoming persistence/UI layers).

## 1. Layer Boundaries

```
packs/*.json        Static offline curriculum packs (JSON)
     │
     ▼
src/data/packs.ts   Eager Vite glob importer (`import.meta.glob`)
     │
     ▼
src/core/           Pure, deterministic, side-effect-free domain engine
 ├── types.ts       Schema, section metadata (8 Main + 4 Side), progress, backup types
 ├── curriculum.ts  Ordering, section summaries, non-blocking progression, review queue
 ├── hints.ts       Progressive 0 -> 4 hint ladder state machine & monotonic max tier
 ├── math.ts        Inline `$...$` / display `$$...$$` parser + KaTeX renderer/validator
 ├── backup.ts      JSON backup serializer & fail-closed v0/v1 parser/migrator
 └── validator.ts   Schema, contiguous order, DAG prerequisite, and strict KaTeX checks
     │
     ▼
scripts/validate-packs.ts   Build-time CLI running `src/core/validator.ts` on `packs/*.json`
src/App.tsx / src/main.tsx  Minimal React + Tailwind CSS v4 + bundled KaTeX shell
```

### Pure Core Invariant (`src/core/`)

Modules under `src/core/` contain **zero** DOM (`window`, `document`), storage (`localStorage`, `sessionStorage`, `indexedDB`), network (`fetch`, `XMLHttpRequest`), or Node (`node:fs`, `node:path`) dependencies. Every helper fails closed on invalid or untrusted input without throwing—except `validateMathTextStrict`, which is explicitly designated for build-time/authoring validation and throws `MathValidationError` with exact character offsets.

## 2. Curriculum & Section Structure

- **8 Main Spine Levels (`track: "main"`, `level: 1..8`)**:
  1. Proof Foundations (target 35)
  2. Inequalities & Combinatorics (target 35)
  3. Calculus I (target 40)
  4. Calculus II (target 45)
  5. Infinite Series & Taylor (target 35)
  6. Undergrad Real Analysis (target 45)
  7. Multivariable & Metric Spaces (target 35)
  8. Entry-Level Grad Analysis (target 35)
- **4 Side Tracks (`level: 1`)**:
  - Linear Algebra (`linear-algebra`, target 45)
  - Number Theory (`number-theory`, target 40)
  - Abstract Algebra (`abstract-algebra`, target 45)
  - General Topology (`topology`, target 40)

### Ordering & Progression (`src/core/curriculum.ts`)

- Theorems are strictly ordered by track (`main`, `linear-algebra`, `number-theory`, `abstract-algebra`, `topology`), then `level`, then 1-based `order`, with `id` tie-breaking.
- `getNextTheorem(theorems, progress, currentId)` advances one step in strict structured order (`idx + 1`), staying cleanly at the final theorem at the end of the curriculum, or resuming via `getNextUnfinishedTheorem` when `currentId` is missing/invalid.
- `getNextUnfinishedTheorem` prefers `'unseen'` theorems (searching forward from `afterId` and wrapping around) before falling back to `'revisit'` / `'with-hints'`, ensuring review items never block forward progression.
- `getReviewQueue` returns `'revisit'` and `'with-hints'` theorems in strict structured order.

## 3. Hint Ladder (`src/core/hints.ts`)

The hint state machine operates over discrete tiers `HintTier = 0 | 1 | 2 | 3 | 4`:

- `0`: No Hints
- `1`: Hint I · Direction
- `2`: Hint II · Key Idea
- `3`: Hint III · Proof Outline
- `4`: Full Proof & Takeaway

`revealNextHint` steps deterministically (`0 → 1 → 2 → 3 → 4 → 4`), and `computeMaxHintTier` enforces monotonic persistence so the deepest hint tier ever viewed for a theorem is preserved.

## 4. Math Parsing, Rendering & Strict Validation (`src/core/math.ts`)

- `parseMathSegmentsWithDiagnostics` scans inline `$...$` and display `$$...$$` expressions in linear time while tracking consecutive preceding backslashes (`\$` literal outside math mode, preserved inside math mode) and text-mode brace frames (`\text{...}`, `\textbf{...}`, `\textit{...}`, `\textrm{...}`, `\textsf{...}`, `\texttt{...}`, `\textnormal{...}`, etc.) so nested `$...$` expressions inside text commands stay within a single math segment while unclosed braces fail closed.
- **Runtime path (`renderMathTextToHtml`)**: Fails closed—unclosed delimiters degrade to escaped plain text and KaTeX parse errors fall back to HTML-escaped source text rather than throwing or rendering `katex-error` nodes.
- **Validation path (`getMathValidationIssues` / `validateMathTextStrict`)**: Rejects unclosed delimiters, empty math blocks (`$ $`, `$$$$`), and any KaTeX `strict: 'error'` violation, reporting exact character offsets.

## 5. Backup Serialization & Migration (`src/core/backup.ts`)

- `serializeBackup` emits deterministic schema `version: 1` JSON with sorted theorem IDs.
- `parseBackup` parses JSON strings or objects fail-closed without throwing:
  - Rejects invalid JSON, non-plain objects, and unsupported schema versions (`version > 1` or `< 0`).
  - Migrates legacy `version: 0` / unversioned payloads (`records` → `progress`, `darkMode` → `theme`, `hintTier` → `maxHintTier`, string status shorthands).
  - Strips unknown or corrupt progress entries, skips `Object.prototype` / prototype-pollution keys (`__proto__`, `constructor`, `prototype`, `toString`, `valueOf`, etc.), prevents untrimmed progress keys from overwriting exact keys, normalizes `-0` to `+0`, and clamps hint tiers/timestamps cleanly.

## 6. Pack Validation & Offline PWA Build

- `src/core/validator.ts` verifies pack-level and theorem-level schema completeness, safe slug IDs (`[A-Za-z0-9][A-Za-z0-9_-]*`, disallowing reserved `Object.prototype` keys), globally unique theorem IDs, contiguous 1-based `order` per pack, existence of all `prerequisites`, strictly preceding same-pack prerequisite order, global cycle freedom (3-color DFS), and strict KaTeX correctness across every math-bearing field (`title`, `statement`, `definitions[].term`, `definitions[].body`, `hints[0..2]`, `proof`, `takeaway`).
- `vite.config.ts` supports configurable `VITE_BASE_PATH` (defaulting to `'./'` for relative static hosting on GitHub Pages or Cloudflare Pages), bundles KaTeX CSS and all `.woff2`/`.woff`/`.ttf` math fonts into `dist/assets/`, and configures Workbox precaching via `vite-plugin-pwa`.
