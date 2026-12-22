# Mathmate

An offline-first, mobile-first Progressive Web App (PWA) designed as a calm **paper-companion** for practicing mathematical theorem proving daily on an Android phone.

- **Paper-first philosophy:** Read one theorem at a time in warm book typography, work out the proof on physical paper, and only reveal progressive hints (Direction → Key Idea → Proof Outline → Full Proof & Takeaway) when genuinely stuck.
- **100% offline & zero backend:** Bundled KaTeX math typesetting + fonts, local IndexedDB progress storage (`mathmate-db`), instant `0 ms` startup, Screen Wake Lock support, live cross-tab synchronization, and one-tap JSON backup export/import.
- **6 curated textbook & blackboard themes + Reading Size:** Light family (`Paper` `#FBF8F1` default, `Sepia` `#F2E8D5`, `Crisp` `#FAFBFD`) and dark family (`Charcoal` `#191714` default, `Chalkboard` `#14211C`, `Midnight` `#11151E`) selectable from the Curriculum Drawer **Theme** swatch picker (with the header toggle switching smoothly between light and dark families), plus a calm Reading Size control (`Compact A−` / `Standard A` / `Large A+` in the drawer and a quick-cycle `Aa` header button), with a synchronous `<head>` pre-paint script to eliminate reload flashes.
- **Strict non-blocking progression:** 1-tap `Revisit`, `With Hints`, and `Solved` controls advance cleanly through the sequence while collecting review items in a separate Review Queue.

See [AGENTS.md](./AGENTS.md), [docs/architecture.md](./docs/architecture.md), and [docs/TESTING.md](./docs/TESTING.md) for architecture and testing details.

---

## Curriculum Overview (12 Packs · 475 Theorems)

### Main Spine (8 Levels · 305 Theorems)

| Level | Pack File | Title | Theorems | Key Topics |
| --- | --- | --- | ---: | --- |
| Main · Lv. 1 | `packs/main-lv1.json` | Proof Foundations | 35 | Direct proof, parity, divisibility, contrapositive, contradiction, sets/functions, weak & strong induction |
| Main · Lv. 2 | `packs/main-lv2.json` | Inequalities & Combinatorics | 35 | AM-GM, Cauchy–Schwarz, triangle inequality, telescoping sums, binomial identities, pigeonhole principle |
| Main · Lv. 3 | `packs/main-lv3.json` | Calculus I: Sequences, Limits & Continuity | 40 | $\varepsilon$-$N$ limits, $\varepsilon$-$\delta$ limits, limit laws, Squeeze Theorem, algebraic & sequential continuity |
| Main · Lv. 4 | `packs/main-lv4.json` | Calculus II: Differentiation & Integration | 45 | IVT, EVT, Rolle's, Mean Value Theorem, monotonicity & convexity, L'Hôpital's Rule, Darboux/Riemann sums, FTC |
| Main · Lv. 5 | `packs/main-lv5.json` | Infinite Series & Taylor Approximations | 35 | Comparison, ratio/root, alternating & integral tests, absolute vs. conditional convergence, Taylor remainder |
| Main · Lv. 6 | `packs/main-lv6.json` | Undergrad Real Analysis | 45 | Completeness ($\sup$/$\inf$), Bolzano–Weierstrass, Cauchy sequences, Heine–Borel, uniform continuity & convergence |
| Main · Lv. 7 | `packs/main-lv7.json` | Multivariable Analysis & Metric Spaces | 35 | Metric topologies, completeness, Banach Fixed-Point Theorem, total derivative & chain rule in $\mathbb{R}^n$, Arzelà–Ascoli |
| Main · Lv. 8 | `packs/main-lv8.json` | Entry-Level Grad Analysis | 35 | $\sigma$-algebras, outer measure, Fatou's Lemma, Monotone & Dominated Convergence, $L^p$ inequalities, Stone–Weierstrass |

### Self-Contained Side Tracks (4 Tracks · 170 Theorems)

| Code | Pack File | Track | Theorems | Key Topics |
| --- | --- | --- | ---: | --- |
| `LA` | `packs/side-linear-algebra.json` | Linear Algebra | 45 | Vector spaces, basis, Rank-Nullity, determinants, eigenvalues, inner products, Spectral Theorem & SVD |
| `NT` | `packs/side-number-theory.json` | Number Theory | 40 | Euclidean algorithm, unique factorization, modular arithmetic & CRT, Fermat/Euler/Wilson, primitive roots, quadratic reciprocity |
| `AA` | `packs/side-abstract-algebra.json` | Abstract Algebra | 45 | Groups, Lagrange & Cayley, Isomorphism Theorems, Sylow theorems, rings, ideals, PIDs/UFDs, fields & Galois intro |
| `TOP` | `packs/side-topology.json` | General Topology | 40 | Topologies & bases, subspace/product/quotient spaces, continuity, connectedness, compactness, Urysohn & Tietze |

**Total:** **475 theorems** (305 Main Spine + 170 Side Tracks)—with **475/475** complete university-exam symbolic `examProof` derivations alongside full prose proofs across all 12 packs—plus **60 Primitive Axioms & Bedrock Definitions** (`packs/axioms.json` across Logic & Proof Rules, Integers & Arithmetic, Sets/Functions/Relations, Real Analysis & Ordered Field, and Algebra/Metric/Topology), strictly verified for schema completeness, acyclic prerequisites, zero raw Markdown, and strict-mode KaTeX syntax. Every `Definitions & Allowed Tools` item drills down to its underlying prior theorem, canonical axiom/definition, or local bedrock definition view, includes a calm collapsed-by-default **Proof Lineage** mini-tree mapping shortest-path ancestor depth levels down to canonical bedrock axioms (`464/475` theorems), and all 60 foundations are directly browsable from the `Axioms` tab inside the drawer—or in the calm full-page **Bedrocks & Axioms** reference view grouped by category with filter pills (`All`, `Logic`, `Integers`, `Sets`, `Analysis`, `Structures`). An instant offline search bar inside the **Mathmate Index** drawer (`<1 ms` pure-core, diacritic-insensitive) searches all 475 theorems and 60 bedrock axioms by number (`4.10`, `LA 19`, `NT 35`, `AA 16`, `TOP 23`), title, tag, alias, or category.

---

## Local Development & Verification

Prerequisites: Node.js 22+ and npm. For the real-browser Playwright PWA audit (`npm run verify:pwa`), Python 3 with `playwright` (`pip install playwright`) and Chromium/Google Chrome are used.

```bash
# Install dependencies
npm ci

# Start local dev server
npm run dev

# Strict TypeScript check
npm run typecheck

# Validate all 12 curriculum packs + packs/axioms.json (schema, DAG prerequisites, strict KaTeX)
npm run validate:packs

# Run the 3-tier Vitest suite (unit, integration, real-runtime KaTeX/IndexedDB/PWA build)
npm run test

# Production build (default relative './' base, outputs to dist/)
npm run build

# Subpath production build (e.g. GitHub Pages at /mathmate/)
VITE_BASE_PATH=/mathmate/ npm run build

# Full real-browser Android mobile (390x844) & true-offline PWA audit
npm run verify:pwa
```

### Docker Compose (Reproducible Local Bring-Up & Isolated Tests)

Static GitHub Pages and Cloudflare Pages deployments are unchanged. By default, Docker Compose builds and serves Mathmate under the `/mathmate/` subpath (`VITE_BASE_PATH=/mathmate/`), while Nginx serves identical files and headers at both `/mathmate/` and `/` so both direct access and path-stripping reverse proxies work out of the box:

```bash
# Serve the production offline-capable PWA via Nginx at http://localhost:5445/mathmate/
# (maps host port 5445 -> container port 8080; override host port via MATHMATE_PORT=9090 or base path via VITE_BASE_PATH=./)
docker compose up -d --build --wait

# Run the isolated test + pack validation + build container
docker compose run --rm --build test
# (equivalent with explicit profile: docker compose --profile test run --rm test)

# Run the Vite HMR dev server at http://localhost:5173/mathmate/
# (override host port via MATHMATE_DEV_PORT=5174 docker compose --profile dev up)
docker compose --profile dev up
```

### Self-Hosting via Tailscale Funnel (`/mathmate/`)

If your host's root `/` or default Funnel port is already occupied by another service, you can expose Mathmate cleanly under `/mathmate/` from any machine running Docker and Tailscale:

```bash
# 1. Clone and start the production container on 127.0.0.1:5445 (container port 8080)
git clone https://github.com/sweetestsj/mathmate.git
cd mathmate
docker compose up -d --build --wait

# 2. Publish /mathmate via Tailscale Funnel (strips /mathmate before forwarding to 127.0.0.1:5445)
tailscale funnel --bg --set-path=/mathmate http://127.0.0.1:5445

# 3. Verify Funnel routing
tailscale funnel status
```

Open `https://<your-node>.<tailnet>.ts.net/mathmate/` in Android Chrome (wait 1–2 seconds for the Service Worker to precache all assets under scope `/mathmate/`, then install to your Home Screen). To stop Funnel later:

```bash
tailscale funnel --set-path=/mathmate off
```

### macOS Auto-Deploy (Colima + LaunchAgent)

`docker-compose.yml` binds host ports explicitly to `127.0.0.1` (`127.0.0.1:${MATHMATE_PORT:-5445}:8080` and `127.0.0.1:${MATHMATE_DEV_PORT:-5173}:5173`) so Colima SSH port-forwarding on macOS stays reliable.

Install the `launchd` LaunchAgent (`com.mathmate.autodeploy`) on a Mac mini to poll `origin/main` every `60s` (`RunAtLoad = true`, `StartInterval = 60`), skip quietly when unchanged, skip gracefully before Colima/Docker finishes starting or if a build already holds `/tmp/mathmate-autodeploy.lock`, and run `git pull --ff-only origin main && docker compose up -d --build --force-recreate` when `origin/main` advances:

```bash
cd ~/projects/mathmate && git pull && bash scripts/install-mac-autodeploy.sh
```

Useful commands:

```bash
# Inspect auto-deploy logs (UTC timestamps + old -> new SHAs)
tail -f ~/Library/Logs/mathmate-autodeploy.log

# Preview generated LaunchAgent plist without modifying launchd or disk
bash scripts/install-mac-autodeploy.sh --dry-run

# Uninstall LaunchAgent and remove ~/Library/LaunchAgents/com.mathmate.autodeploy.plist
bash scripts/install-mac-autodeploy.sh --uninstall
```

Override the checkout path via `MATHMATE_DIR=/path/to/mathmate` if not using `~/projects/mathmate` (the installer also detects its own parent repo automatically). See [AGENTS.md](./AGENTS.md) §6 for the standing **Auto-Deploy + Auto-Merge + Live-Verification Discipline** (local verification → PR & auto-merge → live-site polling every `60s` up to `30 min` → report only once live).

---

## Install on Android Home Screen (PWA)

1. Open the deployed Mathmate URL in **Google Chrome** on Android.
2. Wait 1–2 seconds for the initial load so the Service Worker finishes precaching the app bundle, all 475 theorems, and all KaTeX math fonts.
3. Tap the Chrome menu (`⋮`) → **Add to Home screen** → **Install** (or tap the install prompt banner if shown).
4. Launch **Mathmate** from your Home Screen. It opens full-screen (`standalone`, portrait) and continues working identically in Airplane Mode.
5. Use **Export JSON** inside the **Mathmate Index** drawer periodically to back up your local IndexedDB progress.

---

## Static Deployment

Mathmate is a 100% static bundle (`dist/`) with no backend or environment secrets required.

### Option 1 — GitHub Pages (Included Workflow)

This repository includes [`.github/workflows/deploy.yml`](./.github/workflows/deploy.yml), which validates packs, builds with `VITE_BASE_PATH=/mathmate/`, uploads `dist/`, and deploys via GitHub Actions on every push to `main` (or manual `workflow_dispatch`).

To enable it in your fork/repository:
1. Open **Settings → Pages** on GitHub.
2. Under **Build and deployment → Source**, select **GitHub Actions**.
3. Push to `main` (or trigger **Deploy to GitHub Pages** from the **Actions** tab). Your site will publish at `https://<username>.github.io/mathmate/`.

> **Note:** If you rename the repository from `mathmate` to `<repo>`, update `VITE_BASE_PATH: /<repo>/` in [`.github/workflows/deploy.yml`](./.github/workflows/deploy.yml).

### Option 2 — Cloudflare Pages

1. Connect the repository in **Cloudflare Dashboard → Workers & Pages → Create → Pages**.
2. Configure build settings:
   - **Build command:** `npm run build`
   - **Build output directory:** `dist`
   - **Environment variables:** `NODE_VERSION=22` (leave `VITE_BASE_PATH` unset so Vite defaults to `./` for root hosting)
3. [`public/_headers`](./public/_headers) is automatically copied to `dist/_headers`, configuring `Cache-Control: no-cache` on `/sw.js`, `/registerSW.js`, `/manifest.webmanifest`, and `/index.html`, while caching hashed `/assets/*` (JS, CSS, KaTeX fonts) as `immutable`.
