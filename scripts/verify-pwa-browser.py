import argparse
import json
import os
import re
import shutil
import signal
import sys
import tempfile
import time
import traceback
from pathlib import Path
from playwright.sync_api import sync_playwright


def find_browser_executable():
    candidates = [
        os.environ.get("CHROME_BIN"),
        shutil.which("google-chrome"),
        shutil.which("chromium"),
        shutil.which("chromium-browser"),
    ]
    for candidate in candidates:
        if candidate and Path(candidate).exists():
            return candidate
    return None


def attach_strict_listeners(page, label):
    errors = []

    def on_console(msg):
        if msg.type == "error":
            errors.append(f"[{label}] console.error: {msg.text}")

    def on_pageerror(err):
        errors.append(f"[{label}] pageerror: {err}")

    def on_response(res):
        if res.status >= 400:
            errors.append(f"[{label}] HTTP {res.status}: {res.url}")

    def on_requestfailed(req):
        failure = req.failure
        errors.append(f"[{label}] requestfailed ({failure}): {req.url}")

    page.on("console", on_console)
    page.on("pageerror", on_pageerror)
    page.on("response", on_response)
    page.on("requestfailed", on_requestfailed)
    return errors


def read_indexeddb_state(page):
    return page.evaluate(
        """async () => {
            return await new Promise((resolve, reject) => {
                const req = indexedDB.open('mathmate-db');
                req.onerror = () => reject(String(req.error));
                req.onsuccess = () => {
                    const db = req.result;
                    if (!db.objectStoreNames.contains('progress') || !db.objectStoreNames.contains('settings')) {
                        db.close();
                        resolve({ progress: [], settings: null });
                        return;
                    }
                    const tx = db.transaction(['progress', 'settings'], 'readonly');
                    const pReq = tx.objectStore('progress').getAll();
                    const sReq = tx.objectStore('settings').get('app');
                    tx.oncomplete = () => {
                        db.close();
                        resolve({
                            progress: pReq.result || [],
                            settings: sReq.result || null,
                        });
                    };
                    tx.onerror = () => {
                        db.close();
                        reject(String(tx.error));
                    };
                };
            });
        }"""
    )


def wait_for_indexeddb(page, predicate, description, timeout_s=10.0):
    deadline = time.monotonic() + timeout_s
    last_state = None
    while time.monotonic() < deadline:
        last_state = read_indexeddb_state(page)
        if predicate(last_state):
            return last_state
        time.sleep(0.025)
    raise AssertionError(
        f"Timed out after {timeout_s}s waiting for IndexedDB ({description}); last state={last_state}"
    )


def wait_for_sw_activated(page, timeout_ms=20000):
    result = page.evaluate(
        """async (timeoutMs) => {
            if (!('serviceWorker' in navigator)) {
                return { ok: false, reason: 'navigator.serviceWorker unavailable' };
            }
            const timer = new Promise((resolve) =>
                setTimeout(() => resolve({ ok: false, reason: 'SW activation timeout' }), timeoutMs),
            );
            const waitSw = (async () => {
                const reg = await navigator.serviceWorker.ready;
                const sw = reg.active || reg.waiting || reg.installing;
                if (!sw) {
                    return { ok: false, reason: 'No active/waiting/installing worker on registration' };
                }
                if (sw.state !== 'activated') {
                    await new Promise((resolve) => {
                        const onState = () => {
                            if (sw.state === 'activated' || sw.state === 'redundant') {
                                sw.removeEventListener('statechange', onState);
                                resolve();
                            }
                        };
                        sw.addEventListener('statechange', onState);
                        if (sw.state === 'activated' || sw.state === 'redundant') {
                            sw.removeEventListener('statechange', onState);
                            resolve();
                        }
                    });
                }
                if (!navigator.serviceWorker.controller) {
                    await new Promise((resolve) => {
                        navigator.serviceWorker.addEventListener(
                            'controllerchange',
                            () => resolve(),
                            { once: true },
                        );
                        if (navigator.serviceWorker.controller) {
                            resolve();
                        }
                    });
                }
                return {
                    ok: Boolean(reg.active && reg.active.state === 'activated' && navigator.serviceWorker.controller),
                    scope: reg.scope,
                    state: reg.active ? reg.active.state : null,
                    hasController: Boolean(navigator.serviceWorker.controller),
                };
            })();
            return await Promise.race([waitSw, timer]);
        }""",
        timeout_ms,
    )
    assert result and result.get("ok"), f"Service Worker did not activate cleanly: {result}"
    return result


def assert_vertical_scroll_only(page, label):
    metrics = page.evaluate(
        """async () => {
            if (document.fonts && document.fonts.ready) {
                await document.fonts.ready;
            }
            await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
            const innerWidth = window.innerWidth;
            const docScrollWidth = document.documentElement.scrollWidth;
            const badOverflowX = [];
            const badKatexDisplay = [];
            const allEls = document.querySelectorAll('*');
            for (const el of allEls) {
                const style = window.getComputedStyle(el);
                const rect = el.getBoundingClientRect();
                const isVisible =
                    style.display !== 'none' &&
                    style.visibility !== 'hidden' &&
                    rect.width > 0 &&
                    rect.height > 0;
                if (!isVisible) continue;
                if (style.overflowX === 'auto' || style.overflowX === 'scroll') {
                    badOverflowX.push({
                        tag: el.tagName,
                        cls: String(el.className || '').slice(0, 80),
                        overflowX: style.overflowX,
                    });
                }
                if (el.classList.contains('katex-display')) {
                    if (el.scrollWidth > el.clientWidth + 1) {
                        const inner = el.querySelector('.katex');
                        badKatexDisplay.push({
                            scrollWidth: el.scrollWidth,
                            clientWidth: el.clientWidth,
                            innerWidth: inner ? inner.scrollWidth : null,
                            fitScale: inner ? inner.dataset.fitScale || null : null,
                            snippet: (el.textContent || '').trim().slice(0, 60),
                        });
                    }
                }
            }
            return { innerWidth, docScrollWidth, badOverflowX, badKatexDisplay };
        }"""
    )
    assert metrics["docScrollWidth"] <= metrics["innerWidth"], (
        f"[{label}] Horizontal page overflow detected: {metrics}"
    )
    assert not metrics["badOverflowX"], (
        f"[{label}] Visible elements with overflow-x auto/scroll detected: {metrics['badOverflowX'][:10]}"
    )
    assert not metrics["badKatexDisplay"], (
        f"[{label}] .katex-display overflows container (clipping/scroll): {metrics['badKatexDisplay'][:10]}"
    )
    return metrics


def assert_katex_and_viewport(page, expected_theorem_label, label):
    page.locator("article").get_by_text(expected_theorem_label, exact=True).wait_for(
        state="visible", timeout=10000
    )
    vmetrics = assert_vertical_scroll_only(page, label)
    metrics = page.evaluate(
        """() => {
            const katexCount = document.querySelectorAll('.katex').length;
            const katexErrorCount = document.querySelectorAll('.katex-error').length;
            const scrollWidth = document.documentElement.scrollWidth;
            const innerWidth = window.innerWidth;
            return { katexCount, katexErrorCount, scrollWidth, innerWidth };
        }"""
    )
    assert metrics["katexCount"] > 0, f"[{label}] Expected .katex nodes > 0, got {metrics}"
    assert metrics["katexErrorCount"] == 0, f"[{label}] Expected 0 .katex-error nodes, got {metrics}"
    assert vmetrics["docScrollWidth"] <= vmetrics["innerWidth"], f"[{label}] Horizontal overflow detected: {metrics}"
    return metrics


def run_root_audit(browser, root_url):
    context = browser.new_context(
        viewport={"width": 390, "height": 844},
        device_scale_factor=2,
        is_mobile=True,
        has_touch=True,
    )
    # Observe theme before and during page boot to prove zero pre-paint flash
    context.add_init_script(
        """(() => {
            window.__themeHistory = [];
            const record = (phase) => {
                const root = document.documentElement;
                if (!root) return;
                window.__themeHistory.push({
                    phase,
                    theme: root.dataset.theme || null,
                    hasDarkClass: root.classList.contains('dark'),
                });
            };
            document.addEventListener('DOMContentLoaded', () => record('dom-content-loaded'));
            if (document.documentElement) {
                record('init-script');
                const obs = new MutationObserver(() => record('mutation'));
                obs.observe(document.documentElement, {
                    attributes: true,
                    attributeFilter: ['data-theme', 'class'],
                });
            }
        })();"""
    )

    page = context.new_page()
    errors = attach_strict_listeners(page, "root-pwa")

    try:
        # (a) Initial render at 390x844 mobile viewport
        page.goto(root_url, wait_until="load")
        assert_katex_and_viewport(page, "THEOREM 1.1", "initial-render")
        page.get_by_text("Main · Lv. 1 · 1/35", exact=True).wait_for(state="visible")
        print("[audit a] Initial render (THEOREM 1.1, KaTeX, 390px viewport, 0 errors): PASS")

        # (b) Light (#FBF8F1) & Dark (#191714) mode toggle + zero-flash reload
        light_bg = page.evaluate("getComputedStyle(document.body).backgroundColor")
        assert light_bg == "rgb(251, 248, 241)", f"Expected light bg rgb(251, 248, 241), got {light_bg}"

        page.get_by_role("button", name="Switch to dark charcoal theme").click()
        page.wait_for_function("document.documentElement.dataset.theme === 'dark'")
        dark_bg = page.evaluate("getComputedStyle(document.body).backgroundColor")
        assert dark_bg == "rgb(25, 23, 20)", f"Expected dark bg rgb(25, 23, 20), got {dark_bg}"
        meta_dark = page.locator('meta[name="theme-color"]').get_attribute("content")
        assert meta_dark == "#191714", f"Expected dark meta theme-color #191714, got {meta_dark}"

        # Wait for IndexedDB settings write before reloading
        wait_for_indexeddb(
            page,
            lambda s: bool(s.get("settings") and s["settings"].get("theme") == "dark"),
            "theme='dark'",
        )

        page.reload(wait_until="load")
        assert_katex_and_viewport(page, "THEOREM 1.1", "dark-reload")
        theme_history = page.evaluate("window.__themeHistory")
        post_head_themes = [
            entry["theme"]
            for entry in theme_history
            if entry["phase"] in ("mutation", "dom-content-loaded")
        ]
        assert post_head_themes and all(t == "dark" for t in post_head_themes), (
            f"Dark mode flash detected during reload: {theme_history}"
        )
        assert page.evaluate("getComputedStyle(document.body).backgroundColor") == "rgb(25, 23, 20)"

        # Switch back to light and reload cleanly
        page.get_by_role("button", name="Switch to light paper theme").click()
        page.wait_for_function("document.documentElement.dataset.theme === 'light'")
        wait_for_indexeddb(
            page,
            lambda s: bool(s.get("settings") and s["settings"].get("theme") == "light"),
            "theme='light'",
        )
        page.reload(wait_until="load")
        assert page.evaluate("getComputedStyle(document.body).backgroundColor") == "rgb(251, 248, 241)"
        print("[audit b] Light/Dark toggle (#FBF8F1 <-> #191714) & anti-flash reload: PASS")

        # (c) Definitions drawer, Hint Ladder 1->2->3->4, Takeaway clears fixed bottom bar
        def_btn = page.get_by_role("button", name=re.compile(r"Definitions & Allowed Tools", re.I))
        assert def_btn.get_attribute("aria-expanded") == "false"
        def_btn.click()
        assert def_btn.get_attribute("aria-expanded") == "true"
        page.locator("#definitions-drawer-panel").get_by_text("Integer Closure under Addition").wait_for(
            state="visible"
        )
        def_btn.click()
        assert def_btn.get_attribute("aria-expanded") == "false"

        # Unfold Full Proof from tier 0 -> Hide Full Proof & Takeaway visible, Reveal Hint I still clickable
        assert page.get_by_role("button", name=re.compile(r"Reveal Full Proof & Takeaway", re.I)).count() == 1
        page.get_by_role("button", name="Reveal Full Proof & Takeaway", exact=True).click()
        page.get_by_text("FULL PROOF", exact=True).wait_for(state="visible")
        page.get_by_text("TAKEAWAY", exact=True).wait_for(state="visible")
        hide_bottom_btn = page.get_by_role("button", name="Hide Full Proof & Takeaway", exact=True)
        assert hide_bottom_btn.get_attribute("aria-expanded") == "true"
        assert page.get_by_role("button", name="Hide Full Proof", exact=True).is_visible()

        # Reveal Hint I while Full Proof is unfolded -> collapses/expands individually -> Hide all hints
        page.get_by_role("button", name=re.compile(r"Reveal Hint I", re.I)).click()
        page.get_by_text("HINT I — DIRECTION", exact=True).wait_for(state="visible")
        hint1_toggle = page.get_by_role("button", name=re.compile(r"HINT I — DIRECTION", re.I))
        assert hint1_toggle.get_attribute("aria-expanded") == "true"
        hint1_toggle.click()
        assert hint1_toggle.get_attribute("aria-expanded") == "false"
        hint1_toggle.click()
        assert hint1_toggle.get_attribute("aria-expanded") == "true"
        page.get_by_role("button", name="Hide all hints", exact=True).click()
        page.get_by_text("HINT I — DIRECTION", exact=True).wait_for(state="hidden")
        assert page.get_by_text("FULL PROOF", exact=True).is_visible()

        # Fold Full Proof back via bottom toggle, re-open, and fold via header Hide button
        hide_bottom_btn.click()
        page.get_by_text("FULL PROOF", exact=True).wait_for(state="hidden")
        reveal_bottom_btn = page.get_by_role("button", name="Reveal Full Proof & Takeaway", exact=True)
        assert reveal_bottom_btn.get_attribute("aria-expanded") == "false"
        page.get_by_text(re.compile(r"previously reached tier 4/4", re.I)).wait_for(state="visible")

        reveal_bottom_btn.click()
        page.get_by_text("FULL PROOF", exact=True).wait_for(state="visible")
        page.get_by_role("button", name="Hide Full Proof", exact=True).click()
        page.get_by_text("FULL PROOF", exact=True).wait_for(state="hidden")

        # Walk incremental hints 1 -> 2 -> 3 -> Full Proof and verify 390px layout & Takeaway clearance
        page.get_by_role("button", name=re.compile(r"Reveal Hint I", re.I)).click()
        page.get_by_text("HINT I — DIRECTION", exact=True).wait_for(state="visible")
        assert page.get_by_role("button", name="Reveal Full Proof & Takeaway", exact=True).count() == 1
        page.get_by_role("button", name=re.compile(r"Reveal Hint II", re.I)).click()
        page.get_by_text("HINT II — KEY IDEA", exact=True).wait_for(state="visible")
        assert_katex_and_viewport(page, "THEOREM 1.1", "hint-tier-2")
        assert page.get_by_role("button", name="Reveal Full Proof & Takeaway", exact=True).count() == 1
        page.get_by_role("button", name=re.compile(r"Reveal Hint III", re.I)).click()
        page.get_by_text("HINT III — PROOF OUTLINE", exact=True).wait_for(state="visible")
        assert page.get_by_role("button", name="Reveal Full Proof & Takeaway", exact=True).count() == 1
        page.get_by_role("button", name="Reveal Full Proof & Takeaway", exact=True).click()
        page.get_by_text("FULL PROOF", exact=True).wait_for(state="visible")
        page.get_by_text("TAKEAWAY", exact=True).wait_for(state="visible")
        assert page.get_by_role("button", name=re.compile(r"Reveal ", re.I)).count() == 1
        assert page.get_by_role("button", name="Reveal Exam Proof (Symbolic)", exact=True).is_visible()
        assert page.get_by_role("button", name="Hide Full Proof & Takeaway", exact=True).is_visible()

        # Verify Exam Proof (Symbolic) unfolds/folds independently at 390px with zero horizontal page overflow
        exam_reveal_btn = page.get_by_role("button", name="Reveal Exam Proof (Symbolic)", exact=True)
        assert exam_reveal_btn.get_attribute("aria-expanded") == "false"
        exam_reveal_btn.click()
        page.get_by_text("EXAM PROOF · SYMBOLIC", exact=True).wait_for(state="visible")
        assert_katex_and_viewport(page, "THEOREM 1.1", "exam-proof-open")
        page.get_by_role("button", name="Hide Exam Proof", exact=True).click()
        page.get_by_text("EXAM PROOF · SYMBOLIC", exact=True).wait_for(state="hidden")
        exam_reveal_btn.click()
        page.get_by_text("EXAM PROOF · SYMBOLIC", exact=True).wait_for(state="visible")
        exam_hide_btn = page.get_by_role("button", name="Hide Exam Proof (Symbolic)", exact=True)
        assert exam_hide_btn.get_attribute("aria-expanded") == "true"
        assert page.get_by_text("FULL PROOF", exact=True).is_visible()
        exam_hide_btn.click()
        page.get_by_text("EXAM PROOF · SYMBOLIC", exact=True).wait_for(state="hidden")

        assert_katex_and_viewport(page, "THEOREM 1.1", "hint-tier-4")
        clearance = page.evaluate(
            """() => {
                window.scrollTo(0, document.documentElement.scrollHeight);
                const nav = document.querySelector('nav[aria-label="Theorem completion controls"]');
                const takeawayLabel = Array.from(document.querySelectorAll('div'))
                    .find((el) => el.textContent && el.textContent.trim() === 'TAKEAWAY');
                const takeawayCard = takeawayLabel ? takeawayLabel.parentElement : null;
                if (!nav || !takeawayCard) return null;
                const navRect = nav.getBoundingClientRect();
                const cardRect = takeawayCard.getBoundingClientRect();
                return {
                    takeawayBottom: cardRect.bottom,
                    navTop: navRect.top,
                    gap: navRect.top - cardRect.bottom,
                };
            }"""
        )
        assert clearance and clearance["takeawayBottom"] <= clearance["navTop"], (
            f"Takeaway card overlapped by fixed bottom bar: {clearance}"
        )
        print(f"[audit c] Definitions, Foldable Proof, Exam Proof (Symbolic) & Hints 1->4, Takeaway clearance (gap={clearance['gap']:.1f}px): PASS")

        # (d) 1-tap Bottom Bar (With Hints, Revisit, Solved) persists to real IndexedDB & advances
        page.get_by_role("button", name="With Hints", exact=True).click()
        assert_katex_and_viewport(page, "THEOREM 1.2", "after-with-hints")

        page.get_by_role("button", name="Revisit", exact=True).click()
        assert_katex_and_viewport(page, "THEOREM 1.3", "after-revisit")

        page.get_by_role("button", name="Solved", exact=True).click()
        assert_katex_and_viewport(page, "THEOREM 1.4", "after-solved")

        wait_for_indexeddb(
            page,
            lambda s: len(s.get("progress", [])) == 3
            and bool(s.get("settings") and s["settings"].get("currentTheoremId") == "main-lv1-04"),
            "3 progress records and currentTheoremId='main-lv1-04'",
        )

        page.reload(wait_until="load")
        assert_katex_and_viewport(page, "THEOREM 1.4", "idb-reload")
        idb_state = read_indexeddb_state(page)
        by_id = {rec["theoremId"]: rec for rec in idb_state["progress"]}
        assert by_id["main-lv1-01"]["status"] == "with-hints" and by_id["main-lv1-01"]["maxHintTier"] == 4
        assert by_id["main-lv1-02"]["status"] == "revisit"
        assert by_id["main-lv1-03"]["status"] == "solved"
        assert idb_state["settings"]["currentTheoremId"] == "main-lv1-04"
        print("[audit d] 1-tap Bottom Bar & real IndexedDB persistence across reload: PASS")

        # (e) Curriculum Map (12 sections, 475 theorems, 0 Coming soon), Side Track jump, Review Queue
        # Also verify Wake Lock toggle degrades gracefully without errors
        wake_btn = page.get_by_role("button", name=re.compile(r"Keep screen awake", re.I))
        wake_btn.click()
        wake_btn.click()

        page.get_by_role("button", name="Open curriculum map and review queue").click()
        dialog = page.get_by_role("dialog")
        dialog.wait_for(state="visible")

        coming_soon_count = dialog.get_by_text(re.compile(r"Coming soon", re.I)).count()
        assert coming_soon_count == 0, f"Found {coming_soon_count} 'Coming soon' placeholders"

        section_texts = dialog.locator("div.space-y-2\\.5 > div > button").all_inner_texts()
        assert len(section_texts) == 12, f"Expected 12 sections, got {len(section_texts)}"
        total_theorems = 0
        for txt in section_texts:
            m = re.search(r"(\d+)/(\d+)\s+solved", txt)
            assert m, f"Section missing solved/total count: {txt}"
            total_theorems += int(m.group(2))
        assert total_theorems == 475, f"Expected 475 theorems across 12 sections, got {total_theorems}"

        # Jump to Side Track theorem side-la-45
        dialog.get_by_role("button", name=re.compile(r"Linear Algebra", re.I)).click()
        dialog.get_by_role("button", name=re.compile(r"LA · 45\b")).click()
        dialog.wait_for(state="hidden")
        assert_katex_and_viewport(page, "LA · 45", "side-la-45")
        page.get_by_text("Linear Algebra · 45/45", exact=True).wait_for(state="visible")

        # Check Review Queue shows Revisit & With Hints items (1.1 & 1.2) and excludes 1.3 (Solved)
        page.get_by_role("button", name="Open curriculum map and review queue").click()
        dialog = page.get_by_role("dialog")
        dialog.get_by_role("tab", name=re.compile(r"Review \(2\)")).click()
        dialog.get_by_text(re.compile(r"THEOREM 1\.1")).wait_for(state="visible")
        dialog.get_by_text(re.compile(r"THEOREM 1\.2")).wait_for(state="visible")
        assert dialog.get_by_text(re.compile(r"THEOREM 1\.3")).count() == 0

        # Switch back to Curriculum Map tab for Export/Import
        dialog.get_by_role("tab", name="Curriculum").click()
        print("[audit e] Curriculum Map (12 sections / 475 theorems), Side Track jump (LA · 45), Review Queue: PASS")

        # (f) JSON Backup Export & Import roundtrip
        with tempfile.TemporaryDirectory() as tmpdir:
            with page.expect_download() as download_info:
                dialog.get_by_role("button", name="Export JSON").click()
            download = download_info.value
            backup_path = Path(tmpdir) / download.suggested_filename
            download.save_as(str(backup_path))

            exported = json.loads(backup_path.read_text(encoding="utf-8"))
            assert exported["version"] == 1
            assert len(exported["progress"]) == 3
            assert exported["settings"]["currentTheoremId"] == "side-la-45"

            # Close drawer, record one extra Solved state on LA · 45, then restore backup
            page.keyboard.press("Escape")
            dialog.wait_for(state="hidden")
            page.get_by_role("button", name="Solved", exact=True).click()
            wait_for_indexeddb(
                page,
                lambda s: len(s.get("progress", [])) == 4,
                "4 progress records after marking LA · 45 solved",
            )

            # Reopen drawer and import original 3-record backup
            page.get_by_role("button", name="Open curriculum map and review queue").click()
            dialog = page.get_by_role("dialog")
            file_input = dialog.get_by_label("Import backup JSON file")
            file_input.set_input_files(str(backup_path))
            dialog.get_by_role("status").get_by_text(re.compile(r"Imported 3 theorem record")).wait_for(
                state="visible"
            )

            # Corrupt backup fails closed without overwriting state
            bad_path = Path(tmpdir) / "corrupt.json"
            bad_path.write_text("{not valid json", encoding="utf-8")
            file_input.set_input_files(str(bad_path))
            dialog.get_by_role("status").get_by_text(re.compile(r"Invalid JSON")).wait_for(
                state="visible"
            )

            restored_idb = wait_for_indexeddb(
                page,
                lambda s: len(s.get("progress", [])) == 3
                and bool(s.get("settings") and s["settings"].get("currentTheoremId") == "side-la-45"),
                "restored 3 records after backup import",
            )
            assert len(restored_idb["progress"]) == 3
            assert restored_idb["settings"]["currentTheoremId"] == "side-la-45"
            page.keyboard.press("Escape")
            dialog.wait_for(state="hidden")
        print("[audit f] JSON Backup Export & Import roundtrip (+ fail-closed invalid file): PASS")

        # (g) True Offline Mode: wait for SW activated + controller + precached fonts, go offline, reload & jump across tracks
        wait_for_sw_activated(page, timeout_ms=20000)

        cache_summary = page.evaluate(
            """async () => {
                const names = await caches.keys();
                const urls = [];
                for (const name of names) {
                    const cache = await caches.open(name);
                    const keys = await cache.keys();
                    for (const req of keys) {
                        urls.push(new URL(req.url).pathname);
                    }
                }
                return {
                    cacheNames: names,
                    totalCached: urls.length,
                    hasMainJs: urls.some((u) => /\\/assets\\/index-.*\\.js$/.test(u)),
                    hasMainCss: urls.some((u) => /\\/assets\\/index-.*\\.css$/.test(u)),
                    hasManifest: urls.some((u) => u.endsWith('/manifest.webmanifest')),
                    hasIcon: urls.some((u) => u.endsWith('/pwa-192x192.png')),
                    woff2Count: urls.filter((u) => u.endsWith('.woff2')).length,
                };
            }"""
        )
        assert cache_summary["hasMainJs"], f"Main JS missing in browser CacheStorage: {cache_summary}"
        assert cache_summary["hasMainCss"], f"Main CSS missing in browser CacheStorage: {cache_summary}"
        assert cache_summary["hasManifest"], f"Manifest missing in browser CacheStorage: {cache_summary}"
        assert cache_summary["hasIcon"], f"Icons missing in browser CacheStorage: {cache_summary}"
        assert cache_summary["woff2Count"] >= 19, f"Expected >=19 cached .woff2 fonts, got {cache_summary}"

        # Go genuinely offline
        context.set_offline(True)
        page.reload(wait_until="domcontentloaded")
        assert page.evaluate("navigator.onLine") is False
        assert_katex_and_viewport(page, "LA · 45", "offline-reload")

        loaded_katex_fonts = page.evaluate(
            """async () => {
                await document.fonts.ready;
                return Array.from(document.fonts)
                    .filter((f) => f.family.startsWith('KaTeX') && f.status === 'loaded')
                    .map((f) => f.family);
            }"""
        )
        assert len(loaded_katex_fonts) > 0, "Expected KaTeX fonts loaded from offline SW cache"

        # Jump offline to Main Lv. 8 (THEOREM 8.35 — now includes Exam Proof)
        page.get_by_role("button", name="Open curriculum map and review queue").click()
        dialog = page.get_by_role("dialog")
        dialog.get_by_role("button", name=re.compile(r"Entry-Level Grad Analysis", re.I)).click()
        dialog.get_by_role("button", name=re.compile(r"THEOREM 8\.35\b")).click()
        dialog.wait_for(state="hidden")
        assert_katex_and_viewport(page, "THEOREM 8.35", "offline-main-lv8")
        page.get_by_text("Main · Lv. 8 · 35/35", exact=True).wait_for(state="visible")
        page.get_by_role("button", name="Reveal Exam Proof (Symbolic)", exact=True).click()
        page.get_by_text("EXAM PROOF · SYMBOLIC", exact=True).wait_for(state="visible")
        assert_katex_and_viewport(page, "THEOREM 8.35", "offline-main-lv8-exam-proof")
        page.get_by_role("button", name="Hide Exam Proof (Symbolic)", exact=True).click()

        # Jump offline to General Topology (TOP · 40 — now includes Exam Proof)
        page.get_by_role("button", name="Open curriculum map and review queue").click()
        dialog = page.get_by_role("dialog")
        dialog.get_by_role("button", name=re.compile(r"General Topology", re.I)).click()
        dialog.get_by_role("button", name=re.compile(r"TOP · 40\b")).click()
        dialog.wait_for(state="hidden")
        assert_katex_and_viewport(page, "TOP · 40", "offline-topology")
        page.get_by_text("General Topology · 40/40", exact=True).wait_for(state="visible")
        page.get_by_role("button", name="Reveal Exam Proof (Symbolic)", exact=True).click()
        page.get_by_text("EXAM PROOF · SYMBOLIC", exact=True).wait_for(state="visible")
        assert_katex_and_viewport(page, "TOP · 40", "offline-topology-exam-proof")
        page.get_by_role("button", name="Hide Exam Proof (Symbolic)", exact=True).click()

        print(
            f"[audit g] True Offline Mode (cached={cache_summary['totalCached']}, woff2={cache_summary['woff2Count']}, "
            f"loadedFonts={len(set(loaded_katex_fonts))}, offline Lv.8 + Topology Exam Proofs, 0 errors): PASS"
        )

        # (h) Proof drill-down flow offline at 390x844 mobile viewport
        page.get_by_role("button", name="Open curriculum map and review queue").click()
        dialog = page.get_by_role("dialog")
        dialog.get_by_role("button", name=re.compile(r"Proof Foundations", re.I)).click()
        dialog.get_by_role("button", name=re.compile(r"THEOREM 1\.16\b")).click()
        dialog.wait_for(state="hidden")
        assert_katex_and_viewport(page, "THEOREM 1.16", "drilldown-root")

        page.get_by_role("button", name=re.compile(r"Definitions & Allowed Tools", re.I)).click()
        linked_def = page.locator("#definitions-drawer-panel").get_by_role(
            "button", name=re.compile(r"Practice underlying proof: THEOREM 1\.10\b")
        )
        linked_def.wait_for(state="visible")
        assert_katex_and_viewport(page, "THEOREM 1.16", "drilldown-root-defs")
        linked_def.click()

        assert_katex_and_viewport(page, "THEOREM 1.10", "drilldown-depth-1")
        crumb_nav = page.get_by_role("navigation", name="Proof drill-down breadcrumb")
        crumb_nav.get_by_role("button", name=re.compile(r"Return to THEOREM 1\.16\b")).wait_for(
            state="visible"
        )

        # Drill down second level via prerequisite chip showing Base proof & prior With Hints status
        page.get_by_role("button", name=re.compile(r"Definitions & Allowed Tools", re.I)).click()
        prereq_1_1 = page.locator("#definitions-drawer-panel").get_by_role(
            "button", name=re.compile(r"THEOREM 1\.1\b")
        )
        prereq_1_1.wait_for(state="visible")
        prereq_1_1_text = prereq_1_1.inner_text()
        assert "Base proof" in prereq_1_1_text, f"Expected 'Base proof' on THEOREM 1.1 chip: {prereq_1_1_text}"
        assert "With Hints" in prereq_1_1_text, f"Expected 'With Hints' status on THEOREM 1.1 chip: {prereq_1_1_text}"
        prereq_1_7_text = page.locator("#definitions-drawer-panel").get_by_role(
            "button", name=re.compile(r"THEOREM 1\.7\b")
        ).inner_text()
        assert "1 deeper" in prereq_1_7_text, f"Expected '1 deeper' on THEOREM 1.7 chip: {prereq_1_7_text}"
        prereq_1_1.click()

        assert_katex_and_viewport(page, "THEOREM 1.1", "drilldown-depth-2")
        crumb_nav = page.get_by_role("navigation", name="Proof drill-down breadcrumb")
        crumb_nav.get_by_role("button", name=re.compile(r"Jump back to THEOREM 1\.16\b")).wait_for(
            state="visible"
        )
        crumb_nav.get_by_role("button", name=re.compile(r"Jump back to THEOREM 1\.10\b")).wait_for(
            state="visible"
        )

        # Primitive definitions on THEOREM 1.1 drill down into canonical Axiom/Bedrock Views + collapsed Proof Lineage toggle
        page.get_by_role("button", name=re.compile(r"Definitions & Allowed Tools", re.I)).click()
        lv1_def_buttons = page.locator("#definitions-drawer-panel").get_by_role("button")
        lv1_def_count = lv1_def_buttons.count()
        assert lv1_def_count == 3, f"Expected 2 clickable bedrock buttons + 1 Proof Lineage toggle in THEOREM 1.1 definitions, got {lv1_def_count}"
        assert page.locator("#definitions-drawer-panel").get_by_role(
            "button", name=re.compile(r"Proof Lineage", re.I)
        ).get_attribute("aria-expanded") == "false"

        even_def_btn = page.locator("#definitions-drawer-panel").get_by_role(
            "button", name=re.compile(r"View bedrock definition: Even Integer", re.I)
        )
        even_def_btn.click()
        page.get_by_role("heading", name=re.compile(r"Even & Odd Integers", re.I)).wait_for(state="visible")
        page.get_by_text(re.compile(r"WHY IT'S BEDROCK", re.I)).wait_for(state="visible")
        assert page.get_by_role("button", name="Solved", exact=True).count() == 0, "Expected no Solved button on AxiomView"
        assert_katex_and_viewport(page, "Even & Odd Integers", "axiom-drilldown-view")

        page.get_by_role("button", name=re.compile(r"Back to THEOREM 1\.1\b")).click()
        assert_katex_and_viewport(page, "THEOREM 1.1", "axiom-drilldown-return")

        # Return cleanly up both levels
        page.get_by_role("navigation", name="Proof drill-down breadcrumb").get_by_role(
            "button", name=re.compile(r"Return to THEOREM 1\.10\b")
        ).click()
        assert_katex_and_viewport(page, "THEOREM 1.10", "drilldown-return-1")
        page.get_by_role("navigation", name="Proof drill-down breadcrumb").get_by_role(
            "button", name=re.compile(r"Return to THEOREM 1\.16\b")
        ).click()
        assert_katex_and_viewport(page, "THEOREM 1.16", "drilldown-return-root")
        assert page.get_by_role("navigation", name="Proof drill-down breadcrumb").count() == 0

        # Open Curriculum Drawer -> verify 3 tabs fit at 390px -> browse Axioms tab -> open Completeness Axiom
        page.get_by_role("button", name="Open curriculum map and review queue").click()
        dialog = page.get_by_role("dialog")
        tablist = dialog.get_by_role("tablist")
        tablist_metrics = tablist.evaluate(
            """(el) => ({
                scrollWidth: el.scrollWidth,
                clientWidth: el.clientWidth,
                tabHeights: Array.from(el.querySelectorAll('[role="tab"]')).map((b) => b.getBoundingClientRect().height),
            })"""
        )
        assert tablist_metrics["scrollWidth"] <= tablist_metrics["clientWidth"] + 1, (
            f"Drawer tablist overflows at 390px: {tablist_metrics}"
        )
        assert all(h >= 44 for h in tablist_metrics["tabHeights"]), (
            f"Drawer tab tap target < 44px: {tablist_metrics}"
        )

        dialog.get_by_role("tab", name=re.compile(r"Axioms \(60\)")).click()
        dialog.get_by_role("button", name=re.compile(r"Least Upper Bound Axiom \(Completeness\)", re.I)).click()
        dialog.wait_for(state="hidden")
        assert_katex_and_viewport(page, "Least Upper Bound Axiom (Completeness)", "axiom-drawer-browse")
        assert page.get_by_role("button", name="Solved", exact=True).count() == 0
        page.get_by_role("navigation", name="Axiom drill-down breadcrumb").get_by_role(
            "button", name=re.compile(r"Return to THEOREM 1\.16\b")
        ).wait_for(state="visible")
        page.get_by_role("navigation", name="Axiom navigation controls").get_by_role(
            "button", name="Return to THEOREM 1.16", exact=True
        ).click()
        assert_katex_and_viewport(page, "THEOREM 1.16", "axiom-drawer-return")

        assert not errors, f"Runtime errors detected during root PWA audit:\n" + "\n".join(errors)
        print("[audit h] Offline drill-down + AxiomView + 3-tab Axioms drawer (390px): PASS")
    finally:
        context.close()


def run_history_audit(browser, root_url):
    context = browser.new_context(
        viewport={"width": 390, "height": 844},
        device_scale_factor=2,
        is_mobile=True,
        has_touch=True,
    )
    page = context.new_page()
    errors = attach_strict_listeners(page, "history-back")

    try:
        # 1. Start on THEOREM 1.1 and record URL
        page.goto(root_url, wait_until="load")
        assert_katex_and_viewport(page, "THEOREM 1.1", "history-start")
        start_url = page.url

        # 2. Open Definitions -> Even Integer (AxiomView) -> page.go_back() stays on site & restores THEOREM 1.1
        page.get_by_role("button", name=re.compile(r"Definitions & Allowed Tools", re.I)).click()
        page.locator("#definitions-drawer-panel").get_by_role(
            "button", name=re.compile(r"View bedrock definition: Even Integer", re.I)
        ).click()
        page.get_by_role("heading", name=re.compile(r"Even & Odd Integers", re.I)).wait_for(
            state="visible"
        )
        assert page.url == start_url, f"AxiomView altered URL: {page.url} != {start_url}"

        page.go_back()
        assert page.url == start_url, f"Back from AxiomView exited site: {page.url} != {start_url}"
        assert_katex_and_viewport(page, "THEOREM 1.1", "history-back-from-axiom")
        assert page.get_by_text(re.compile(r"WHY IT'S BEDROCK", re.I)).count() == 0

        # Browser Forward restores AxiomView, Back returns again cleanly
        page.go_forward()
        assert page.url == start_url
        page.get_by_role("heading", name=re.compile(r"Even & Odd Integers", re.I)).wait_for(
            state="visible"
        )
        page.go_back()
        assert page.url == start_url
        assert_katex_and_viewport(page, "THEOREM 1.1", "history-back-after-forward")

        # 3. Open Curriculum Drawer -> page.go_back() closes drawer & stays on THEOREM 1.1
        page.get_by_role("button", name="Open curriculum map and review queue").click()
        dialog = page.get_by_role("dialog")
        dialog.wait_for(state="visible")
        page.go_back()
        dialog.wait_for(state="hidden")
        assert page.url == start_url, f"Back from Drawer exited site: {page.url} != {start_url}"
        assert_katex_and_viewport(page, "THEOREM 1.1", "history-back-from-drawer")

        # 4. Jump to 1.16 -> drill to 1.10 -> drill to 1.1 -> go_back() x3 -> 1.10 -> 1.16 -> 1.1
        page.get_by_role("button", name="Open curriculum map and review queue").click()
        dialog = page.get_by_role("dialog")
        dialog.get_by_role("button", name=re.compile(r"THEOREM 1\.16\b")).click()
        dialog.wait_for(state="hidden")
        assert_katex_and_viewport(page, "THEOREM 1.16", "history-jump-1-16")

        page.get_by_role("button", name=re.compile(r"Definitions & Allowed Tools", re.I)).click()
        page.locator("#definitions-drawer-panel").get_by_role(
            "button", name=re.compile(r"Practice underlying proof: THEOREM 1\.10\b")
        ).click()
        assert_katex_and_viewport(page, "THEOREM 1.10", "history-drill-1-10")

        page.get_by_role("button", name=re.compile(r"Definitions & Allowed Tools", re.I)).click()
        page.locator("#definitions-drawer-panel").get_by_role(
            "button", name=re.compile(r"THEOREM 1\.1\b")
        ).click()
        assert_katex_and_viewport(page, "THEOREM 1.1", "history-drill-1-1")

        page.go_back()
        assert page.url == start_url
        assert_katex_and_viewport(page, "THEOREM 1.10", "history-back-to-1-10")
        page.get_by_role("navigation", name="Proof drill-down breadcrumb").get_by_role(
            "button", name=re.compile(r"Return to THEOREM 1\.16\b")
        ).wait_for(state="visible")

        page.go_back()
        assert page.url == start_url
        assert_katex_and_viewport(page, "THEOREM 1.16", "history-back-to-1-16")
        assert page.get_by_role("navigation", name="Proof drill-down breadcrumb").count() == 0

        page.go_back()
        assert page.url == start_url
        assert_katex_and_viewport(page, "THEOREM 1.1", "history-back-skips-drawer")
        assert page.get_by_role("dialog").count() == 0

        # 5. In-app Back/Return & multi-level breadcrumb jump leave zero phantom history entries
        page.get_by_role("button", name="Open curriculum map and review queue").click()
        dialog = page.get_by_role("dialog")
        dialog.get_by_role("button", name=re.compile(r"THEOREM 1\.16\b")).click()
        dialog.wait_for(state="hidden")
        assert_katex_and_viewport(page, "THEOREM 1.16", "history-phantom-1-16")

        page.get_by_role("button", name=re.compile(r"Definitions & Allowed Tools", re.I)).click()
        page.locator("#definitions-drawer-panel").get_by_role(
            "button", name=re.compile(r"Practice underlying proof: THEOREM 1\.10\b")
        ).click()
        assert_katex_and_viewport(page, "THEOREM 1.10", "history-phantom-1-10")

        page.get_by_role("button", name=re.compile(r"Definitions & Allowed Tools", re.I)).click()
        page.locator("#definitions-drawer-panel").get_by_role(
            "button", name=re.compile(r"THEOREM 1\.1\b")
        ).click()
        assert_katex_and_viewport(page, "THEOREM 1.1", "history-phantom-1-1")

        page.get_by_role("button", name=re.compile(r"Definitions & Allowed Tools", re.I)).click()
        page.locator("#definitions-drawer-panel").get_by_role(
            "button", name=re.compile(r"View bedrock definition: Even Integer", re.I)
        ).click()
        page.get_by_role("heading", name=re.compile(r"Even & Odd Integers", re.I)).wait_for(
            state="visible"
        )

        # Tap in-app Back to THEOREM 1.1 -> next browser Back must go to 1.10 (NOT Even Integer)
        page.get_by_role("button", name=re.compile(r"Back to THEOREM 1\.1\b")).click()
        assert_katex_and_viewport(page, "THEOREM 1.1", "history-inapp-axiom-return")
        page.wait_for_function("window.history.state && window.history.state.theoremId === 'main-lv1-01' && window.history.state.axiom === null")
        page.go_back()
        assert page.url == start_url
        assert_katex_and_viewport(page, "THEOREM 1.10", "history-after-inapp-back-1-10")

        # Tap in-app Return to THEOREM 1.16 -> next browser Back must go directly to 1.1 (no phantom 1.10 or drawer)
        page.get_by_role("navigation", name="Proof drill-down breadcrumb").get_by_role(
            "button", name=re.compile(r"Return to THEOREM 1\.16\b")
        ).click()
        assert_katex_and_viewport(page, "THEOREM 1.16", "history-inapp-return-1-16")
        page.wait_for_function("window.history.state && window.history.state.theoremId === 'main-lv1-16' && window.history.state.drillStack.length === 0")
        page.go_back()
        assert page.url == start_url
        assert_katex_and_viewport(page, "THEOREM 1.1", "history-after-inapp-back-1-1")

        # Multi-level breadcrumb jump via history.go(-2) leaves zero phantom entries
        page.get_by_role("button", name="Open curriculum map and review queue").click()
        dialog = page.get_by_role("dialog")
        dialog.get_by_role("button", name=re.compile(r"THEOREM 1\.16\b")).click()
        dialog.wait_for(state="hidden")
        page.get_by_role("button", name=re.compile(r"Definitions & Allowed Tools", re.I)).click()
        page.locator("#definitions-drawer-panel").get_by_role(
            "button", name=re.compile(r"Practice underlying proof: THEOREM 1\.10\b")
        ).click()
        page.get_by_role("button", name=re.compile(r"Definitions & Allowed Tools", re.I)).click()
        page.locator("#definitions-drawer-panel").get_by_role(
            "button", name=re.compile(r"View bedrock definition: Congruence Modulo", re.I)
        ).click()
        page.get_by_role("navigation", name="Axiom drill-down breadcrumb").get_by_role(
            "button", name=re.compile(r"Jump back to THEOREM 1\.16\b")
        ).click()
        assert_katex_and_viewport(page, "THEOREM 1.16", "history-crumb-jump-1-16")
        page.wait_for_function("window.history.state && window.history.state.theoremId === 'main-lv1-16' && window.history.state.drillStack.length === 0 && window.history.state.axiom === null")
        page.go_back()
        assert page.url == start_url
        assert_katex_and_viewport(page, "THEOREM 1.1", "history-after-crumb-jump-back-1-1")

        # Browse axiom from Drawer -> page.go_back() skips closed drawer and returns to THEOREM 1.1
        page.get_by_role("button", name="Open curriculum map and review queue").click()
        dialog = page.get_by_role("dialog")
        dialog.get_by_role("tab", name=re.compile(r"Axioms \(60\)")).click()
        dialog.get_by_role("button", name=re.compile(r"Least Upper Bound Axiom \(Completeness\)", re.I)).click()
        dialog.wait_for(state="hidden")
        page.get_by_role("heading", name=re.compile(r"Least Upper Bound Axiom \(Completeness\)", re.I)).wait_for(
            state="visible"
        )
        page.go_back()
        assert page.url == start_url
        assert_katex_and_viewport(page, "THEOREM 1.1", "history-back-from-browsed-axiom")
        assert page.get_by_role("dialog").count() == 0

        # 6. Real-Chrome Blink async popstate race regressions
        # 6a. Close Drawer -> immediate Open Drawer in same JS turn must NOT revert to closed
        page.get_by_role("button", name="Open curriculum map and review queue").click()
        page.get_by_role("dialog").wait_for(state="visible")
        page.evaluate(
            """() => {
                const closeBtn = document.querySelector('button[aria-label="Close curriculum drawer"]');
                const openBtn = document.querySelector('button[aria-label="Open curriculum map and review queue"]');
                if (!closeBtn || !openBtn) throw new Error('Missing drawer buttons');
                closeBtn.click();
                openBtn.click();
            }"""
        )
        page.wait_for_function(
            "window.history.state && window.history.state.drawerOpen === true"
        )
        page.wait_for_timeout(120)
        assert page.get_by_role("dialog").is_visible(), "Drawer reverted to closed after Blink async popstate!"
        page.go_back()
        page.get_by_role("dialog").wait_for(state="hidden")
        assert_katex_and_viewport(page, "THEOREM 1.1", "history-race-after-drawer-back")

        # 6b. Drill 1.16 -> 1.10, then Return to 1.16 -> immediate Solved in same JS turn must stay on 1.17
        page.get_by_role("button", name="Open curriculum map and review queue").click()
        dialog = page.get_by_role("dialog")
        dialog.get_by_role("tab", name="Curriculum").click()
        dialog.get_by_role("button", name=re.compile(r"THEOREM 1\.16\b")).click()
        dialog.wait_for(state="hidden")
        assert_katex_and_viewport(page, "THEOREM 1.16", "history-race-1-16")
        page.get_by_role("button", name=re.compile(r"Definitions & Allowed Tools", re.I)).click()
        page.locator("#definitions-drawer-panel").get_by_role(
            "button", name=re.compile(r"Practice underlying proof: THEOREM 1\.10\b")
        ).click()
        assert_katex_and_viewport(page, "THEOREM 1.10", "history-race-1-10")
        page.wait_for_function(
            "window.history.state && window.history.state.theoremId === 'main-lv1-10'"
        )
        race_6b = page.evaluate(
            """async () => {
                const returnBtn = document.querySelector('nav[aria-label="Proof drill-down breadcrumb"] button');
                if (!returnBtn) throw new Error('Missing return button');
                returnBtn.click();
                for (let i = 0; i < 20 && !document.querySelector('article')?.textContent?.includes('THEOREM 1.16'); i += 1) {
                    await Promise.resolve();
                }
                if (!document.querySelector('article')?.textContent?.includes('THEOREM 1.16')) {
                    await new Promise((r) => setTimeout(r, 0));
                }
                const saw116Ui = Boolean(document.querySelector('article')?.textContent?.includes('THEOREM 1.16'));
                const navButtons = Array.from(document.querySelectorAll('nav[aria-label="Theorem completion controls"] button'));
                const solvedBtn = navButtons.find((b) => b.textContent && b.textContent.trim() === 'Solved');
                if (!solvedBtn) throw new Error('Missing solved button');
                solvedBtn.click();
                return { saw116Ui, stateDuringClick: window.history.state?.theoremId ?? null };
            }"""
        )
        assert race_6b["saw116Ui"], f"Expected React to render THEOREM 1.16 before Solved click: {race_6b}"
        page.wait_for_function(
            "window.history.state && window.history.state.theoremId === 'main-lv1-17' && window.history.state.drillStack.length === 0"
        )
        page.wait_for_timeout(120)
        assert_katex_and_viewport(page, "THEOREM 1.17", "history-race-stayed-on-1-17")
        page.go_back()
        assert page.url == start_url
        assert_katex_and_viewport(page, "THEOREM 1.16", "history-race-back-to-1-16")
        page.go_back()
        assert page.url == start_url
        assert_katex_and_viewport(page, "THEOREM 1.1", "history-race-back-to-1-1")

        # 7. Bedrocks & Axioms full-page reference view: drawer entry, 390px/360px overflow, filter pill, AxiomView, double go_back()
        page.get_by_role("button", name="Open curriculum map and review queue").click()
        dialog = page.get_by_role("dialog")
        dialog.get_by_role("tab", name=re.compile(r"Axioms \(60\)")).click()
        dialog.get_by_role("button", name="Browse All Bedrocks & Axioms", exact=True).click()
        dialog.wait_for(state="hidden")
        page.get_by_role("heading", level=1, name="Bedrocks & Axioms").wait_for(state="visible")
        assert page.get_by_role("button", name="Solved", exact=True).count() == 0
        assert page.url == start_url

        bedrocks_metrics = page.evaluate(
            """() => {
                const articles = document.querySelectorAll('article').length;
                const katexCount = document.querySelectorAll('.katex').length;
                const katexErrorCount = document.querySelectorAll('.katex-error').length;
                const pillGroup = document.querySelector('[aria-label="Filter bedrocks by category"]');
                const pillHeights = pillGroup
                    ? Array.from(pillGroup.querySelectorAll('button')).map((b) => b.getBoundingClientRect().height)
                    : [];
                return {
                    articles,
                    katexCount,
                    katexErrorCount,
                    pillHeights,
                    scrollWidth: document.documentElement.scrollWidth,
                };
            }"""
        )
        assert bedrocks_metrics["articles"] == 60, f"Expected 60 bedrock cards, got {bedrocks_metrics}"
        assert bedrocks_metrics["katexCount"] > 60, f"Expected inline KaTeX across bedrock cards: {bedrocks_metrics}"
        assert bedrocks_metrics["katexErrorCount"] == 0, f"KaTeX errors in BedrocksView: {bedrocks_metrics}"
        assert len(bedrocks_metrics["pillHeights"]) == 6 and all(h >= 44 for h in bedrocks_metrics["pillHeights"]), (
            f"Expected 6 filter pills >= 44px height: {bedrocks_metrics}"
        )
        assert_vertical_scroll_only(page, "bedrocks-390")

        # Also verify zero horizontal overflow at 360px narrow Android width
        page.set_viewport_size({"width": 360, "height": 800})
        assert_vertical_scroll_only(page, "bedrocks-360")
        page.set_viewport_size({"width": 390, "height": 844})

        # Filter by Integers (12) (replaceState) -> open Even & Odd Integers (pushState)
        integers_pill = page.get_by_role("button", name="Integers (12)", exact=True)
        integers_pill.click()
        assert integers_pill.get_attribute("aria-pressed") == "true"
        assert page.locator("article").count() == 12
        page.wait_for_function(
            "window.history.state && window.history.state.bedrocksCategory === 'integers' && window.history.state.axiom === null"
        )

        page.get_by_role("button", name=re.compile(r"Even & Odd Integers", re.I)).click()
        page.get_by_role("heading", level=1, name=re.compile(r"Even & Odd Integers", re.I)).wait_for(
            state="visible"
        )
        page.get_by_role("navigation", name="Axiom navigation controls").get_by_role(
            "button", name="Back to Bedrocks & Axioms", exact=True
        ).wait_for(state="visible")
        assert page.get_by_role("button", name="Solved", exact=True).count() == 0
        assert_katex_and_viewport(page, "Even & Odd Integers", "bedrocks-axiom-detail")

        # Double Back: AxiomView -> BedrocksView (Integers still active) -> StudyScreen (skipping drawer)
        page.go_back()
        assert page.url == start_url
        page.get_by_role("heading", level=1, name="Bedrocks & Axioms").wait_for(state="visible")
        assert page.get_by_role("button", name="Integers (12)", exact=True).get_attribute("aria-pressed") == "true"
        assert page.locator("article").count() == 12
        assert page.evaluate("document.documentElement.scrollWidth") <= 390

        page.go_back()
        assert page.url == start_url
        assert_katex_and_viewport(page, "THEOREM 1.1", "bedrocks-back-to-study")
        assert page.get_by_role("dialog").count() == 0

        # In-app Back to Bedrocks & Axioms leaves zero phantom history entries
        page.get_by_role("button", name="Open curriculum map and review queue").click()
        dialog = page.get_by_role("dialog")
        dialog.get_by_role("button", name="Browse All Bedrocks & Axioms", exact=True).click()
        dialog.wait_for(state="hidden")
        page.get_by_role("button", name="Integers (12)", exact=True).click()
        page.get_by_role("button", name=re.compile(r"Even & Odd Integers", re.I)).click()
        page.get_by_role("heading", level=1, name=re.compile(r"Even & Odd Integers", re.I)).wait_for(
            state="visible"
        )
        page.get_by_role("navigation", name="Axiom drill-down breadcrumb").get_by_role(
            "button", name="Back to Bedrocks & Axioms", exact=True
        ).click()
        page.get_by_role("heading", level=1, name="Bedrocks & Axioms").wait_for(state="visible")
        assert page.get_by_role("button", name="Integers (12)", exact=True).get_attribute("aria-pressed") == "true"
        page.wait_for_function(
            "window.history.state && window.history.state.bedrocksCategory === 'integers' && window.history.state.axiom === null"
        )
        page.go_back()
        assert page.url == start_url
        assert_katex_and_viewport(page, "THEOREM 1.1", "bedrocks-inapp-no-phantom")

        # 7b. Regression: Re-opening Browse All Bedrocks & Axioms from filtered BedrocksView or nested AxiomView leaves zero phantom entries
        page.get_by_role("button", name="Solved", exact=True).click()
        assert_katex_and_viewport(page, "THEOREM 1.2", "bedrocks-repro-base-1-2")

        # Repro 1: Study 1.2 -> Drawer -> Browse All -> Integers (12) -> Drawer -> Browse All -> Return to 1.2 -> Back must land on 1.1
        page.get_by_role("button", name="Open curriculum map and review queue").click()
        dialog = page.get_by_role("dialog")
        dialog.get_by_role("button", name="Browse All Bedrocks & Axioms", exact=True).click()
        dialog.wait_for(state="hidden")
        page.get_by_role("button", name="Integers (12)", exact=True).click()
        page.get_by_role("button", name="Open curriculum map and review queue").click()
        dialog = page.get_by_role("dialog")
        dialog.get_by_role("button", name="Browse All Bedrocks & Axioms", exact=True).click()
        dialog.wait_for(state="hidden")
        assert page.get_by_role("button", name="All (60)", exact=True).get_attribute("aria-pressed") == "true"
        page.wait_for_function(
            "window.history.state && window.history.state.bedrocksCategory === 'all' && window.history.state.axiom === null"
        )
        page.get_by_role("navigation", name="Bedrocks reference navigation controls").get_by_role(
            "button", name="Return to THEOREM 1.2", exact=True
        ).click()
        assert_katex_and_viewport(page, "THEOREM 1.2", "bedrocks-repro1-returned-1-2")
        page.wait_for_function(
            "window.history.state && window.history.state.theoremId === 'main-lv1-02' && window.history.state.bedrocksCategory === null"
        )
        page.go_back()
        assert page.url == start_url
        assert_katex_and_viewport(page, "THEOREM 1.1", "bedrocks-repro1-back-to-1-1")

        # Repro 2: Study 1.2 -> Drawer -> Browse All -> Integers (12) -> Even & Odd Integers -> Drawer -> Browse All -> Return to 1.2 -> Back must land on 1.1
        page.get_by_role("button", name="Solved", exact=True).click()
        assert_katex_and_viewport(page, "THEOREM 1.2", "bedrocks-repro2-base-1-2")
        page.get_by_role("button", name="Open curriculum map and review queue").click()
        dialog = page.get_by_role("dialog")
        dialog.get_by_role("button", name="Browse All Bedrocks & Axioms", exact=True).click()
        dialog.wait_for(state="hidden")
        page.get_by_role("button", name="Integers (12)", exact=True).click()
        page.get_by_role("button", name=re.compile(r"Even & Odd Integers", re.I)).click()
        page.get_by_role("heading", level=1, name=re.compile(r"Even & Odd Integers", re.I)).wait_for(
            state="visible"
        )
        page.get_by_role("button", name="Open curriculum map and review queue").click()
        dialog = page.get_by_role("dialog")
        dialog.get_by_role("button", name="Browse All Bedrocks & Axioms", exact=True).click()
        dialog.wait_for(state="hidden")
        page.get_by_role("heading", level=1, name="Bedrocks & Axioms").wait_for(state="visible")
        assert page.get_by_role("button", name="All (60)", exact=True).get_attribute("aria-pressed") == "true"
        page.wait_for_function(
            "window.history.state && window.history.state.bedrocksCategory === 'all' && window.history.state.axiom === null"
        )
        page.get_by_role("navigation", name="Bedrocks reference navigation controls").get_by_role(
            "button", name="Return to THEOREM 1.2", exact=True
        ).click()
        assert_katex_and_viewport(page, "THEOREM 1.2", "bedrocks-repro2-returned-1-2")
        page.wait_for_function(
            "window.history.state && window.history.state.theoremId === 'main-lv1-02' && window.history.state.bedrocksCategory === null"
        )
        page.go_back()
        assert page.url == start_url
        assert_katex_and_viewport(page, "THEOREM 1.1", "bedrocks-repro2-back-to-1-1")

        assert not errors, f"Runtime errors detected during history back-button audit:\n" + "\n".join(errors)
        print("[audit i] Real-Chrome Android Back/Forward navigation, BedrocksView (390px/360px), async popstate race & zero phantom history entries: PASS")
    finally:
        context.close()


def run_subpath_audit(browser, subpath_url):
    context = browser.new_context(
        viewport={"width": 390, "height": 844},
        device_scale_factor=2,
        is_mobile=True,
        has_touch=True,
    )
    page = context.new_page()
    errors = attach_strict_listeners(page, "ghpages-subpath")

    try:
        page.goto(subpath_url, wait_until="load")
        assert_katex_and_viewport(page, "THEOREM 1.1", "subpath-initial")
        initial_url = page.url

        # Verify Drawer + Back preserves /mathmate/ URL and does not break SW scope
        page.get_by_role("button", name="Open curriculum map and review queue").click()
        dialog = page.get_by_role("dialog")
        dialog.wait_for(state="visible")
        page.go_back()
        dialog.wait_for(state="hidden")
        assert page.url == initial_url, f"Subpath URL changed on history back: {page.url} != {initial_url}"

        sw_scope = wait_for_sw_activated(page, timeout_ms=20000)
        assert sw_scope["scope"].endswith("/mathmate/"), f"Unexpected subpath SW scope: {sw_scope}"
        assert sw_scope["state"] == "activated", f"Expected SW state activated, got {sw_scope}"
        assert sw_scope["hasController"] is True, f"Expected SW controller attached, got {sw_scope}"

        context.set_offline(True)
        page.reload(wait_until="domcontentloaded")
        online_val = page.evaluate("navigator.onLine")
        assert online_val is False, f"Expected navigator.onLine === False offline, got {online_val}"
        assert_katex_and_viewport(page, "THEOREM 1.1", "subpath-offline-reload")
        assert not errors, f"Runtime errors detected during /mathmate/ subpath audit:\n" + "\n".join(errors)
        print(f"[audit subpath] VITE_BASE_PATH=/mathmate/ online + offline SW scope ({sw_scope['scope']}): PASS")
    finally:
        context.close()


def run_vertical_scroll_audit(browser, root_url):
    sample_theorems = [
        ("Proof Foundations", r"THEOREM 1\.31\b", "THEOREM 1.31"),
        ("Proof Foundations", r"THEOREM 1\.17\b", "THEOREM 1.17"),
        ("Proof Foundations", r"THEOREM 1\.33\b", "THEOREM 1.33"),
        ("Inequalities & Combinatorics", r"THEOREM 2\.6\b", "THEOREM 2.6"),
        ("Inequalities & Combinatorics", r"THEOREM 2\.10\b", "THEOREM 2.10"),
        ("Inequalities & Combinatorics", r"THEOREM 2\.14\b", "THEOREM 2.14"),
        ("Inequalities & Combinatorics", r"THEOREM 2\.26\b", "THEOREM 2.26"),
        ("Abstract Algebra", r"AA · 44\b", "AA · 44"),
        ("General Topology", r"TOP · 17\b", "TOP · 17"),
        ("Inequalities & Combinatorics", r"THEOREM 2\.29\b", "THEOREM 2.29"),
    ]
    baseline_226 = {}
    baseline_26_proof = {}

    for vp in ({"width": 360, "height": 740}, {"width": 390, "height": 844}):
        vp_tag = f"{vp['width']}x{vp['height']}"
        context = browser.new_context(
            viewport=vp,
            device_scale_factor=2,
            is_mobile=True,
            has_touch=True,
        )
        page = context.new_page()
        errors = attach_strict_listeners(page, f"vscroll-{vp_tag}")
        try:
            page.goto(root_url, wait_until="load")
            assert_katex_and_viewport(page, "THEOREM 1.1", f"vscroll-{vp_tag}-start")

            # 1. Check widest Lv. 1-2 proofs & examProofs with both panels expanded
            for section_name, btn_regex, expected_label in sample_theorems:
                page.get_by_role("button", name="Open curriculum map and review queue").click()
                dialog = page.get_by_role("dialog")
                dialog.wait_for(state="visible")
                section_btn = dialog.get_by_role("button", name=re.compile(re.escape(section_name), re.I))
                if section_btn.get_attribute("aria-expanded") != "true":
                    section_btn.click()
                dialog.get_by_role("button", name=re.compile(btn_regex)).click()
                dialog.wait_for(state="hidden")
                assert_katex_and_viewport(page, expected_label, f"vscroll-{vp_tag}-{expected_label}-closed")

                page.get_by_role("button", name="Reveal Full Proof & Takeaway", exact=True).click()
                page.get_by_text("FULL PROOF", exact=True).wait_for(state="visible")
                page.get_by_role("button", name="Reveal Exam Proof (Symbolic)", exact=True).click()
                page.get_by_text("EXAM PROOF · SYMBOLIC", exact=True).wait_for(state="visible")

                assert_vertical_scroll_only(page, f"vscroll-{vp_tag}-{expected_label}-expanded")

                if expected_label == "THEOREM 2.26":
                    scales = page.evaluate(
                        """() => Array.from(document.querySelectorAll('#exam-proof-panel .katex-display > .katex'))
                            .map((el) => Number(el.dataset.fitScale || '1'))"""
                    )
                    assert scales and all(s >= 0.85 for s in scales), (
                        f"[vscroll-{vp_tag}-2.26] Expected tightened examProof scale >= 0.85, got {scales}"
                    )
                    baseline_226[vp["width"]] = scales

                if expected_label in ("AA · 44", "TOP · 17"):
                    scales = page.evaluate(
                        """() => Array.from(document.querySelectorAll('#exam-proof-panel .katex-display > .katex'))
                            .map((el) => Number(el.dataset.fitScale || '1'))"""
                    )
                    assert scales and all(s >= 0.75 for s in scales), (
                        f"[vscroll-{vp_tag}-{expected_label}] Expected tightened examProof scale >= 0.75, got {scales}"
                    )

                if expected_label == "THEOREM 2.6":
                    proof_scales = page.evaluate(
                        """() => Array.from(document.querySelectorAll('#full-proof-panel .katex-display > .katex'))
                            .map((el) => Number(el.dataset.fitScale || '1'))"""
                    )
                    baseline_26_proof[vp["width"]] = proof_scales
                    if vp["width"] == 360:
                        assert proof_scales and min(proof_scales) < 1.0 and min(proof_scales) >= 0.45, (
                            f"[vscroll-{vp_tag}-2.6] Expected auto-fit scaling in [0.45, 1), got {proof_scales}"
                        )

            # 2. Dynamic viewport resize test on open THEOREM 2.29 (360 <-> 390)
            alt_vp = {"width": 390, "height": 844} if vp["width"] == 360 else {"width": 360, "height": 740}
            page.set_viewport_size(alt_vp)
            assert_vertical_scroll_only(page, f"vscroll-{vp_tag}-resized-to-{alt_vp['width']}")
            page.set_viewport_size(vp)
            assert_vertical_scroll_only(page, f"vscroll-{vp_tag}-resized-back")

            # 3. Deep drill-down breadcrumbs (StudyScreen depth 2 + AxiomView depth 3)
            page.get_by_role("button", name="Open curriculum map and review queue").click()
            dialog = page.get_by_role("dialog")
            proof_found = dialog.get_by_role("button", name=re.compile(r"Proof Foundations", re.I))
            if proof_found.get_attribute("aria-expanded") != "true":
                proof_found.click()
            dialog.get_by_role("button", name=re.compile(r"THEOREM 1\.16\b")).click()
            dialog.wait_for(state="hidden")
            page.get_by_role("button", name=re.compile(r"Definitions & Allowed Tools", re.I)).click()
            page.locator("#definitions-drawer-panel").get_by_role(
                "button", name=re.compile(r"Practice underlying proof: THEOREM 1\.10\b")
            ).click()
            page.get_by_role("button", name=re.compile(r"Definitions & Allowed Tools", re.I)).click()
            page.locator("#definitions-drawer-panel").get_by_role(
                "button", name=re.compile(r"THEOREM 1\.1\b")
            ).click()
            assert_katex_and_viewport(page, "THEOREM 1.1", f"vscroll-{vp_tag}-study-breadcrumbs")

            study_wrap = page.locator('nav[aria-label="Proof drill-down breadcrumb"] ol').evaluate(
                "(el) => getComputedStyle(el).flexWrap"
            )
            assert study_wrap == "wrap", f"[{vp_tag}] Expected flex-wrap: wrap on StudyScreen breadcrumb, got {study_wrap}"

            page.get_by_role("button", name=re.compile(r"Definitions & Allowed Tools", re.I)).click()
            page.locator("#definitions-drawer-panel").get_by_role(
                "button", name=re.compile(r"View bedrock definition: Even Integer", re.I)
            ).click()
            page.get_by_role("heading", level=1, name=re.compile(r"Even & Odd Integers", re.I)).wait_for(
                state="visible"
            )
            assert_vertical_scroll_only(page, f"vscroll-{vp_tag}-axiom-breadcrumbs")

            axiom_wrap = page.locator('nav[aria-label="Axiom drill-down breadcrumb"] ol').evaluate(
                "(el) => getComputedStyle(el).flexWrap"
            )
            assert axiom_wrap == "wrap", f"[{vp_tag}] Expected flex-wrap: wrap on AxiomView breadcrumb, got {axiom_wrap}"

            # 4. CurriculumDrawer tabs + BedrocksView (all 60 cards)
            page.get_by_role("button", name="Open curriculum map and review queue").click()
            dialog = page.get_by_role("dialog")
            dialog.wait_for(state="visible")
            assert_vertical_scroll_only(page, f"vscroll-{vp_tag}-drawer-map")
            dialog.get_by_role("tab", name=re.compile(r"Axioms \(60\)")).click()
            assert_vertical_scroll_only(page, f"vscroll-{vp_tag}-drawer-axioms")
            dialog.get_by_role("tab", name=re.compile(r"Review")).click()
            assert_vertical_scroll_only(page, f"vscroll-{vp_tag}-drawer-review")
            dialog.get_by_role("tab", name=re.compile(r"Axioms \(60\)")).click()
            dialog.get_by_role("button", name="Browse All Bedrocks & Axioms", exact=True).click()
            dialog.wait_for(state="hidden")
            page.get_by_role("heading", level=1, name="Bedrocks & Axioms").wait_for(state="visible")
            assert page.locator("article").count() == 60
            assert page.locator(".katex-error").count() == 0
            assert_vertical_scroll_only(page, f"vscroll-{vp_tag}-bedrocks-all")

            assert not errors, f"Runtime errors during vertical-scroll audit ({vp_tag}):\n" + "\n".join(errors)
            print(f"[audit j] Vertical-scroll-only invariant ({vp_tag}, Lv. 1-2 proofs/examProofs, breadcrumbs, AxiomView, BedrocksView, Drawer, resize): PASS")
        finally:
            context.close()

    # 5. Regression: prefers-reduced-motion: reduce must NOT lag font-size transitions or square fit scales
    rm_context = browser.new_context(
        viewport={"width": 390, "height": 844},
        device_scale_factor=2,
        is_mobile=True,
        has_touch=True,
        reduced_motion="reduce",
    )
    rm_page = rm_context.new_page()
    rm_errors = attach_strict_listeners(rm_page, "vscroll-reduced-motion")
    try:
        rm_page.goto(root_url, wait_until="load")
        assert_katex_and_viewport(rm_page, "THEOREM 1.1", "vscroll-rm-start")

        # Verify THEOREM 2.26 under reduced motion matches no-preference baseline & survives 390->360->390
        rm_page.get_by_role("button", name="Open curriculum map and review queue").click()
        dialog = rm_page.get_by_role("dialog")
        dialog.wait_for(state="visible")
        sec_btn = dialog.get_by_role("button", name=re.compile(r"Inequalities & Combinatorics", re.I))
        if sec_btn.get_attribute("aria-expanded") != "true":
            sec_btn.click()
        dialog.get_by_role("button", name=re.compile(r"THEOREM 2\.26\b")).click()
        dialog.wait_for(state="hidden")
        rm_page.get_by_role("button", name="Reveal Exam Proof (Symbolic)", exact=True).click()
        rm_page.get_by_text("EXAM PROOF · SYMBOLIC", exact=True).wait_for(state="visible")
        assert_vertical_scroll_only(rm_page, "vscroll-rm-2.26-390")

        rm_226_390 = rm_page.evaluate(
            """() => Array.from(document.querySelectorAll('#exam-proof-panel .katex-display > .katex'))
                .map((el) => ({ scale: Number(el.dataset.fitScale || '1'), transition: getComputedStyle(el).transitionDuration }))"""
        )
        assert [x["scale"] for x in rm_226_390] == baseline_226[390], (
            f"[vscroll-rm-2.26-390] Reduced-motion scale mismatch vs no-preference: {rm_226_390} != {baseline_226[390]}"
        )
        assert all(x["transition"] == "0s" for x in rm_226_390), (
            f"[vscroll-rm-2.26-390] Expected 0s transition on .katex-display > .katex: {rm_226_390}"
        )

        rm_page.set_viewport_size({"width": 360, "height": 740})
        assert_vertical_scroll_only(rm_page, "vscroll-rm-2.26-360")
        rm_226_360 = rm_page.evaluate(
            """() => Array.from(document.querySelectorAll('#exam-proof-panel .katex-display > .katex'))
                .map((el) => Number(el.dataset.fitScale || '1'))"""
        )
        assert rm_226_360 == baseline_226[360] and all(s >= 0.85 for s in rm_226_360), (
            f"[vscroll-rm-2.26-360] Reduced-motion resize scale mismatch: {rm_226_360} != {baseline_226[360]}"
        )

        rm_page.set_viewport_size({"width": 390, "height": 844})
        assert_vertical_scroll_only(rm_page, "vscroll-rm-2.26-390-restored")
        rm_226_restored = rm_page.evaluate(
            """() => Array.from(document.querySelectorAll('#exam-proof-panel .katex-display > .katex'))
                .map((el) => Number(el.dataset.fitScale || '1'))"""
        )
        assert rm_226_restored == baseline_226[390], (
            f"[vscroll-rm-2.26-390-restored] Scale did not restore cleanly after 390->360->390: {rm_226_restored} != {baseline_226[390]}"
        )

        # Also verify THEOREM 2.6 Full Proof (which actively scales down on 390 & 360) is never squared on reveal or resize
        rm_page.get_by_role("button", name="Open curriculum map and review queue").click()
        dialog = rm_page.get_by_role("dialog")
        dialog.wait_for(state="visible")
        sec_btn = dialog.get_by_role("button", name=re.compile(r"Inequalities & Combinatorics", re.I))
        if sec_btn.get_attribute("aria-expanded") != "true":
            sec_btn.click()
        dialog.get_by_role("button", name=re.compile(r"THEOREM 2\.6\b")).click()
        dialog.wait_for(state="hidden")
        rm_page.get_by_role("button", name="Reveal Full Proof & Takeaway", exact=True).click()
        rm_page.get_by_text("FULL PROOF", exact=True).wait_for(state="visible")
        assert_vertical_scroll_only(rm_page, "vscroll-rm-2.6-390")

        rm_26_390 = rm_page.evaluate(
            """() => Array.from(document.querySelectorAll('#full-proof-panel .katex-display > .katex'))
                .map((el) => Number(el.dataset.fitScale || '1'))"""
        )
        assert rm_26_390 == baseline_26_proof[390], (
            f"[vscroll-rm-2.6-390] Reduced-motion proof scale mismatch: {rm_26_390} != {baseline_26_proof[390]}"
        )

        rm_page.set_viewport_size({"width": 360, "height": 740})
        assert_vertical_scroll_only(rm_page, "vscroll-rm-2.6-360")
        rm_26_360 = rm_page.evaluate(
            """() => Array.from(document.querySelectorAll('#full-proof-panel .katex-display > .katex'))
                .map((el) => Number(el.dataset.fitScale || '1'))"""
        )
        assert rm_26_360 == baseline_26_proof[360], (
            f"[vscroll-rm-2.6-360] Reduced-motion proof resize scale mismatch: {rm_26_360} != {baseline_26_proof[360]}"
        )

        rm_page.set_viewport_size({"width": 390, "height": 844})
        assert_vertical_scroll_only(rm_page, "vscroll-rm-2.6-390-restored")
        rm_26_restored = rm_page.evaluate(
            """() => Array.from(document.querySelectorAll('#full-proof-panel .katex-display > .katex'))
                .map((el) => Number(el.dataset.fitScale || '1'))"""
        )
        assert rm_26_restored == baseline_26_proof[390], (
            f"[vscroll-rm-2.6-390-restored] Proof scale did not restore after 390->360->390: {rm_26_restored} != {baseline_26_proof[390]}"
        )

        # Also verify all 60 BedrocksView cards at 360x740 under reduced motion in both standard and large reading sizes
        rm_page.set_viewport_size({"width": 360, "height": 740})
        rm_page.get_by_role("button", name="Open curriculum map and review queue").click()
        dialog = rm_page.get_by_role("dialog")
        dialog.wait_for(state="visible")
        dialog.get_by_role("tab", name=re.compile(r"Axioms \(60\)")).click()
        dialog.get_by_role("button", name="Browse All Bedrocks & Axioms", exact=True).click()
        dialog.wait_for(state="hidden")
        rm_page.get_by_role("heading", level=1, name="Bedrocks & Axioms").wait_for(state="visible")
        assert rm_page.locator("article").count() == 60
        assert rm_page.locator(".katex-error").count() == 0
        assert_vertical_scroll_only(rm_page, "vscroll-rm-360-bedrocks-std")

        rm_page.get_by_role("button", name="Reading size: Standard. Tap to switch size.", exact=True).click()
        rm_page.wait_for_function("document.documentElement.dataset.fontScale === 'large'")
        assert rm_page.locator("article").count() == 60
        assert rm_page.locator(".katex-error").count() == 0
        assert_vertical_scroll_only(rm_page, "vscroll-rm-360-bedrocks-large")
        bedrocks_rm_scales = rm_page.evaluate(
            """() => Array.from(document.querySelectorAll('article .katex-display > .katex'))
                .map((el) => ({
                    scale: Number(el.dataset.fitScale || '1'),
                    text: (el.textContent || '').trim().slice(0, 40),
                }))"""
        )
        min_scale = min((x["scale"] for x in bedrocks_rm_scales), default=1.0)
        assert min_scale >= 0.45, f"[vscroll-rm-360-bedrocks-large] Unexpectedly small fitScale: {bedrocks_rm_scales}"

        assert not rm_errors, "Runtime errors during reduced-motion vertical-scroll audit:\n" + "\n".join(rm_errors)
        print(
            f"[audit j] Reduced-motion (prefers-reduced-motion: reduce) exact scale parity & 390->360->390 resize "
            f"(2.26={rm_226_390}, 2.6={rm_26_390}, bedrocks60LargeMinScale={min_scale:.3f}): PASS"
        )
    finally:
        rm_context.close()


def run_reading_size_audit(browser, root_url):
    context = browser.new_context(
        viewport={"width": 360, "height": 740},
        device_scale_factor=2,
        is_mobile=True,
        has_touch=True,
    )
    context.add_init_script(
        """(() => {
            window.__fontScaleHistory = [];
            const record = (phase) => {
                const root = document.documentElement;
                if (!root) return;
                window.__fontScaleHistory.push({
                    phase,
                    fontScale: root.dataset.fontScale || null,
                });
            };
            document.addEventListener('DOMContentLoaded', () => record('dom-content-loaded'));
            if (document.documentElement) {
                record('init-script');
                const obs = new MutationObserver(() => record('mutation'));
                obs.observe(document.documentElement, {
                    attributes: true,
                    attributeFilter: ['data-font-scale'],
                });
            }
        })();"""
    )

    page = context.new_page()
    errors = attach_strict_listeners(page, "reading-size-360")

    try:
        page.goto(root_url, wait_until="load")
        assert_katex_and_viewport(page, "THEOREM 1.1", "fontscale-360-initial")

        # Verify header fits cleanly at 360px with zero overflow and >= 44px touch targets
        header_metrics = page.evaluate(
            """() => {
                const header = document.querySelector('header');
                const buttons = header ? Array.from(header.querySelectorAll('button')) : [];
                return {
                    headerScrollWidth: header ? header.scrollWidth : 0,
                    headerClientWidth: header ? header.clientWidth : 0,
                    buttonSizes: buttons.map((b) => {
                        const r = b.getBoundingClientRect();
                        return { w: r.width, h: r.height, label: b.getAttribute('aria-label') || '' };
                    }),
                };
            }"""
        )
        assert header_metrics["headerScrollWidth"] <= header_metrics["headerClientWidth"] + 1, (
            f"Header overflowed at 360px: {header_metrics}"
        )
        assert len(header_metrics["buttonSizes"]) == 5, (
            f"Expected 5 header buttons (section + Aa + wake + theme + drawer), got {header_metrics}"
        )
        for btn in header_metrics["buttonSizes"]:
            assert btn["h"] >= 44, f"Header button height < 44px at 360px: {btn}"
            if "Reading size" in btn["label"] or "Keep screen awake" in btn["label"] or "theme" in btn["label"] or "Open curriculum map" in btn["label"]:
                assert btn["w"] >= 44, f"Icon button width < 44px at 360px: {btn}"

        # Jump to THEOREM 2.6 and expand Full Proof so wide .katex-display exercises live re-fit
        page.get_by_role("button", name="Open curriculum map and review queue").click()
        dialog = page.get_by_role("dialog")
        dialog.wait_for(state="visible")
        sec_btn = dialog.get_by_role("button", name=re.compile(r"Inequalities & Combinatorics", re.I))
        if sec_btn.get_attribute("aria-expanded") != "true":
            sec_btn.click()
        dialog.get_by_role("button", name=re.compile(r"THEOREM 2\.6\b")).click()
        dialog.wait_for(state="hidden")
        assert_katex_and_viewport(page, "THEOREM 2.6", "fontscale-360-2.6-std")
        page.get_by_role("button", name="Reveal Full Proof & Takeaway", exact=True).click()
        page.get_by_text("FULL PROOF", exact=True).wait_for(state="visible")
        assert_vertical_scroll_only(page, "fontscale-360-2.6-std-proof")

        def measure_prose_and_katex():
            return page.evaluate(
                """async () => {
                    await document.fonts.ready;
                    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
                    const bodyEl = document.querySelector('article .reading-body');
                    const bodyFontSize = bodyEl ? parseFloat(getComputedStyle(bodyEl).fontSize) : 0;
                    const scales = Array.from(document.querySelectorAll('#full-proof-panel .katex-display > .katex'))
                        .map((el) => Number(el.dataset.fitScale || '1'));
                    return {
                        attr: document.documentElement.dataset.fontScale || null,
                        bodyFontSize,
                        scales,
                        scrollWidth: document.documentElement.scrollWidth,
                    };
                }"""
            )

        std_m = measure_prose_and_katex()
        assert std_m["attr"] == "standard"

        # Cycle Standard -> Large via header Aa button
        page.get_by_role("button", name="Reading size: Standard. Tap to switch size.", exact=True).click()
        page.wait_for_function("document.documentElement.dataset.fontScale === 'large'")
        assert_vertical_scroll_only(page, "fontscale-360-2.6-large")
        large_m = measure_prose_and_katex()
        assert large_m["bodyFontSize"] > std_m["bodyFontSize"], (
            f"Expected large bodyFontSize > standard: {large_m} vs {std_m}"
        )
        assert large_m["scrollWidth"] <= 360, f"Horizontal overflow at large 360px: {large_m}"
        assert min(large_m["scales"]) <= min(std_m["scales"]), (
            f"Expected KaTeX fitScale to tighten or hold at large: {large_m['scales']} vs {std_m['scales']}"
        )

        # Wait for IndexedDB persistence of 'large', reload, and prove zero flash
        wait_for_indexeddb(
            page,
            lambda s: bool(s.get("settings") and s["settings"].get("fontScale") == "large"),
            "fontScale='large'",
        )
        page.reload(wait_until="load")
        assert_katex_and_viewport(page, "THEOREM 2.6", "fontscale-360-large-reload")
        fs_history = page.evaluate("window.__fontScaleHistory")
        post_head_scales = [
            entry["fontScale"]
            for entry in fs_history
            if entry["phase"] in ("mutation", "dom-content-loaded")
        ]
        assert post_head_scales and all(s == "large" for s in post_head_scales), (
            f"Reading size flash detected during reload: {fs_history}"
        )
        assert page.evaluate("window.localStorage.getItem('mathmate:fontScale')") == "large"

        # Re-open Full Proof and cycle Large -> Compact via header Aa button
        page.get_by_role("button", name="Reveal Full Proof & Takeaway", exact=True).click()
        page.get_by_text("FULL PROOF", exact=True).wait_for(state="visible")
        page.get_by_role("button", name="Reading size: Large. Tap to switch size.", exact=True).click()
        page.wait_for_function("document.documentElement.dataset.fontScale === 'compact'")
        assert_vertical_scroll_only(page, "fontscale-360-2.6-compact")
        compact_m = measure_prose_and_katex()
        assert compact_m["bodyFontSize"] < std_m["bodyFontSize"], (
            f"Expected compact bodyFontSize < standard: {compact_m} vs {std_m}"
        )
        assert compact_m["scrollWidth"] <= 360

        # Open Curriculum Drawer -> verify Reading Size A- / A / A+ segmented bar (>= 44px) and switch back to Standard
        page.get_by_role("button", name="Open curriculum map and review queue").click()
        dialog = page.get_by_role("dialog")
        dialog.wait_for(state="visible")
        fs_group = dialog.get_by_role("group", name="Reading size")
        btn_compact = fs_group.get_by_role("button", name="Compact reading size (A-)", exact=True)
        btn_standard = fs_group.get_by_role("button", name="Standard reading size (A)", exact=True)
        btn_large = fs_group.get_by_role("button", name="Large reading size (A+)", exact=True)
        assert btn_compact.get_attribute("aria-pressed") == "true"
        assert btn_standard.get_attribute("aria-pressed") == "false"
        assert btn_large.get_attribute("aria-pressed") == "false"
        heights = fs_group.evaluate(
            "(el) => Array.from(el.querySelectorAll('button')).map((b) => b.getBoundingClientRect().height)"
        )
        assert len(heights) == 3 and all(h >= 44 for h in heights), (
            f"Reading size drawer buttons < 44px: {heights}"
        )
        btn_standard.click()
        page.wait_for_function("document.documentElement.dataset.fontScale === 'standard'")
        assert btn_standard.get_attribute("aria-pressed") == "true"
        wait_for_indexeddb(
            page,
            lambda s: bool(s.get("settings") and s["settings"].get("fontScale") == "standard"),
            "fontScale='standard'",
        )
        assert_vertical_scroll_only(page, "fontscale-360-drawer")
        page.keyboard.press("Escape")
        dialog.wait_for(state="hidden")

        # Also verify compact reload persists zero-flash
        page.get_by_role("button", name="Reading size: Standard. Tap to switch size.", exact=True).click()
        page.get_by_role("button", name="Reading size: Large. Tap to switch size.", exact=True).click()
        wait_for_indexeddb(
            page,
            lambda s: bool(s.get("settings") and s["settings"].get("fontScale") == "compact"),
            "fontScale='compact'",
        )
        page.reload(wait_until="load")
        assert_katex_and_viewport(page, "THEOREM 2.6", "fontscale-360-compact-reload")
        compact_history = page.evaluate("window.__fontScaleHistory")
        post_head_compact = [
            entry["fontScale"]
            for entry in compact_history
            if entry["phase"] in ("mutation", "dom-content-loaded")
        ]
        assert post_head_compact and all(s == "compact" for s in post_head_compact), (
            f"Compact reading size flash detected during reload: {compact_history}"
        )

        assert not errors, "Runtime errors during reading-size audit:\n" + "\n".join(errors)
        print(
            f"[audit k] Reading Size (360x740: compact={compact_m['bodyFontSize']:.2f}px < "
            f"standard={std_m['bodyFontSize']:.2f}px < large={large_m['bodyFontSize']:.2f}px, "
            f"KaTeX re-fit, zero-flash reload, drawer A-/A/A+ >=44px): PASS"
        )
    finally:
        context.close()


def run_proof_lineage_audit(browser, root_url):
    context = browser.new_context(
        viewport={"width": 360, "height": 740},
        device_scale_factor=2,
        is_mobile=True,
        has_touch=True,
        reduced_motion="reduce",
    )
    page = context.new_page()
    errors = attach_strict_listeners(page, "proof-lineage-360")

    try:
        page.goto(root_url, wait_until="load")
        assert_katex_and_viewport(page, "THEOREM 1.1", "lineage-360-start")
        start_url = page.url

        # Jump to THEOREM 1.16 (3 theorems · 4 axioms, 2 depth levels)
        page.get_by_role("button", name="Open curriculum map and review queue").click()
        dialog = page.get_by_role("dialog")
        dialog.wait_for(state="visible")
        pf_btn = dialog.get_by_role("button", name=re.compile(r"Proof Foundations", re.I))
        if pf_btn.get_attribute("aria-expanded") != "true":
            pf_btn.click()
        dialog.get_by_role("button", name=re.compile(r"THEOREM 1\.16\b")).click()
        dialog.wait_for(state="hidden")
        assert_katex_and_viewport(page, "THEOREM 1.16", "lineage-360-1-16")

        # Expand Definitions & Allowed Tools -> verify Proof Lineage collapsed by default & >= 44px
        page.get_by_role("button", name=re.compile(r"Definitions & Allowed Tools", re.I)).click()
        lineage_btn = page.locator("#definitions-drawer-panel").get_by_role(
            "button", name=re.compile(r"Proof Lineage", re.I)
        )
        assert lineage_btn.get_attribute("aria-expanded") == "false"
        toggle_h = lineage_btn.evaluate("(el) => el.getBoundingClientRect().height")
        assert toggle_h >= 44, f"Proof Lineage toggle height < 44px: {toggle_h}"

        lineage_btn.click()
        assert lineage_btn.get_attribute("aria-expanded") == "true"
        panel = page.locator("#proof-lineage-panel")
        panel.wait_for(state="visible")
        panel.get_by_text("Direct Prerequisites", exact=True).wait_for(state="visible")
        panel.get_by_text("Depth 2", exact=True).wait_for(state="visible")
        panel.get_by_text("Bedrock Axioms", exact=True).wait_for(state="visible")

        # Verify zero horizontal scroll & all buttons >= 44px at 360px standard
        std_metrics = assert_vertical_scroll_only(page, "lineage-360-1-16-std")
        assert std_metrics["docScrollWidth"] <= 360
        heights_std = panel.evaluate(
            "(el) => Array.from(el.querySelectorAll('button')).map((b) => b.getBoundingClientRect().height)"
        )
        assert heights_std and all(h >= 44 for h in heights_std), (
            f"Proof Lineage node button < 44px (standard): {heights_std}"
        )

        # Switch to Large reading size -> re-verify zero horizontal scroll & >= 44px
        page.get_by_role("button", name="Reading size: Standard. Tap to switch size.", exact=True).click()
        page.wait_for_function("document.documentElement.dataset.fontScale === 'large'")
        large_metrics = assert_vertical_scroll_only(page, "lineage-360-1-16-large")
        assert large_metrics["docScrollWidth"] <= 360
        heights_large = panel.evaluate(
            "(el) => Array.from(el.querySelectorAll('button')).map((b) => b.getBoundingClientRect().height)"
        )
        assert heights_large and all(h >= 44 for h in heights_large), (
            f"Proof Lineage node button < 44px (large): {heights_large}"
        )

        # Drill down into depth-2 theorem node THEOREM 1.1 -> verify breadcrumb -> go_back() returns cleanly
        panel.get_by_role("button", name=re.compile(r"Practice ancestor proof: THEOREM 1\.1\b")).click()
        assert_katex_and_viewport(page, "THEOREM 1.1", "lineage-360-drill-1-1")
        page.get_by_role("navigation", name="Proof drill-down breadcrumb").get_by_role(
            "button", name=re.compile(r"Return to THEOREM 1\.16\b")
        ).wait_for(state="visible")
        page.go_back()
        assert page.url == start_url
        assert_katex_and_viewport(page, "THEOREM 1.16", "lineage-360-back-from-1-1")

        # Re-open Definitions -> Proof Lineage resets collapsed -> expand -> click Bedrock Axiom -> go_back()
        page.get_by_role("button", name=re.compile(r"Definitions & Allowed Tools", re.I)).click()
        lineage_btn2 = page.locator("#definitions-drawer-panel").get_by_role(
            "button", name=re.compile(r"Proof Lineage", re.I)
        )
        assert lineage_btn2.get_attribute("aria-expanded") == "false"
        lineage_btn2.click()
        page.locator("#proof-lineage-panel").get_by_role(
            "button", name=re.compile(r"View bedrock definition: Divisibility", re.I)
        ).click()
        page.get_by_role("heading", level=1, name=re.compile(r"Divisibility", re.I)).wait_for(state="visible")
        assert_vertical_scroll_only(page, "lineage-360-drill-axiom")
        page.go_back()
        assert page.url == start_url
        assert_katex_and_viewport(page, "THEOREM 1.16", "lineage-360-back-from-axiom")

        # Stress-test deepest lineage in corpus: THEOREM 8.23 (11 depth levels, 33 theorems, 8 axioms) at 360px Large
        page.get_by_role("button", name="Open curriculum map and review queue").click()
        dialog = page.get_by_role("dialog")
        dialog.wait_for(state="visible")
        lv8_btn = dialog.get_by_role("button", name=re.compile(r"Entry-Level Grad Analysis", re.I))
        if lv8_btn.get_attribute("aria-expanded") != "true":
            lv8_btn.click()
        dialog.get_by_role("button", name=re.compile(r"THEOREM 8\.23\b")).click()
        dialog.wait_for(state="hidden")
        assert_katex_and_viewport(page, "THEOREM 8.23", "lineage-360-8-23-large")
        page.get_by_role("button", name=re.compile(r"Definitions & Allowed Tools", re.I)).click()
        deep_toggle = page.locator("#definitions-drawer-panel").get_by_role(
            "button", name=re.compile(r"Proof Lineage", re.I)
        )
        assert deep_toggle.get_attribute("aria-expanded") == "false"
        deep_toggle.click()
        page.locator("#proof-lineage-panel").get_by_text("Depth 11", exact=True).wait_for(state="visible")
        deep_metrics = assert_vertical_scroll_only(page, "lineage-360-8-23-depth11-large")
        assert deep_metrics["docScrollWidth"] <= 360
        deep_heights = page.locator("#proof-lineage-panel").evaluate(
            "(el) => Array.from(el.querySelectorAll('button')).map((b) => b.getBoundingClientRect().height)"
        )
        assert len(deep_heights) == 41 and all(h >= 44 for h in deep_heights), (
            f"Expected 33 theorem + 8 axiom buttons >= 44px on THEOREM 8.23, got len={len(deep_heights)} min={min(deep_heights)}"
        )

        # Switch back to Standard and verify THEOREM 8.23 at Standard too
        page.get_by_role("button", name="Reading size: Large. Tap to switch size.", exact=True).click()
        page.get_by_role("button", name="Reading size: Compact. Tap to switch size.", exact=True).click()
        page.wait_for_function("document.documentElement.dataset.fontScale === 'standard'")
        assert_vertical_scroll_only(page, "lineage-360-8-23-depth11-std")

        assert not errors, "Runtime errors during Proof Lineage audit:\n" + "\n".join(errors)
        print(
            "[audit l] Proof Lineage mini-tree (360x740 reduced-motion, standard & large, "
            "1.16 depth-2 & axiom drill-down + go_back, 8.23 depth-11 clamped 41 nodes >=44px): PASS"
        )
    finally:
        context.close()


def run_search_audit(browser, root_url):
    context = browser.new_context(
        viewport={"width": 360, "height": 740},
        device_scale_factor=2,
        is_mobile=True,
        has_touch=True,
        reduced_motion="reduce",
    )
    page = context.new_page()
    errors = attach_strict_listeners(page, "search-360")

    try:
        page.goto(root_url, wait_until="load")
        assert_katex_and_viewport(page, "THEOREM 1.1", "search-360-start")
        start_url = page.url

        # Open drawer -> verify search input >= 44px and zero horizontal scroll at 360px Standard
        page.get_by_role("button", name="Open curriculum map and review queue").click()
        dialog = page.get_by_role("dialog")
        dialog.wait_for(state="visible")
        search_box = dialog.get_by_role("searchbox", name="Search theorems and axioms")
        search_box.wait_for(state="visible")
        search_h = search_box.evaluate("(el) => el.getBoundingClientRect().height")
        assert search_h >= 44, f"Search input height < 44px: {search_h}"
        std_drawer_m = assert_vertical_scroll_only(page, "search-360-drawer-std")
        assert std_drawer_m["docScrollWidth"] <= 360

        # Search "Hopital" -> verify single outer pill focus ring (no inner outline slicing icon), diacritic folding, and Escape clears first
        search_box.click()
        input_outline = search_box.evaluate(
            "(el) => { const cs = getComputedStyle(el); return { style: cs.outlineStyle, width: cs.outlineWidth }; }"
        )
        assert input_outline["style"] == "none" or input_outline["width"] == "0px", (
            f"Expected inner search input outline suppressed, got {input_outline}"
        )
        search_box.fill("Hopital")
        dialog.get_by_role("heading", name="Theorems (2)").wait_for(state="visible")
        clear_icon_btn = dialog.get_by_role("button", name="Clear search")
        clear_rect = clear_icon_btn.evaluate(
            "(el) => { const r = el.getBoundingClientRect(); return { w: r.width, h: r.height }; }"
        )
        assert clear_rect["w"] >= 44 and clear_rect["h"] >= 44, (
            f"Clear search × button < 44x44: {clear_rect}"
        )
        assert dialog.locator(".katex-error").count() == 0
        assert assert_vertical_scroll_only(page, "search-360-hopital-std")["docScrollWidth"] <= 360

        page.keyboard.press("Escape")
        dialog.wait_for(state="visible")
        assert search_box.input_value() == "", "Expected Escape to clear non-empty search first"
        dialog.get_by_role("tablist").wait_for(state="visible")

        # Re-search "Hopital" -> jump to L'Hôpital's Rule (0/0 Form) -> go_back() skips closed drawer
        search_box.fill("Hopital")
        dialog.get_by_role("button", name=re.compile(r"THEOREM 4\.26\b")).click()
        dialog.wait_for(state="hidden")
        assert_katex_and_viewport(page, "THEOREM 4.26", "search-360-lhopital-open")
        page.go_back()
        assert page.url == start_url
        assert_katex_and_viewport(page, "THEOREM 1.1", "search-360-back-from-hopital")

        # Search "Cauchy" -> both Theorems & Bedrock Axioms render -> open Cauchy Sequence axiom -> go_back()
        page.get_by_role("button", name="Open curriculum map and review queue").click()
        dialog = page.get_by_role("dialog")
        dialog.wait_for(state="visible")
        search_box = dialog.get_by_role("searchbox", name="Search theorems and axioms")
        assert search_box.input_value() == "", "Expected search query reset on drawer reopen"
        search_box.fill("Cauchy")
        dialog.get_by_role("heading", name=re.compile(r"Theorems \(\d+\)")).wait_for(state="visible")
        dialog.get_by_role("heading", name=re.compile(r"Bedrock Axioms \(\d+\)")).wait_for(state="visible")
        assert dialog.locator(".katex-error").count() == 0
        assert assert_vertical_scroll_only(page, "search-360-cauchy-std")["docScrollWidth"] <= 360
        cauchy_heights = dialog.evaluate(
            "(el) => Array.from(el.querySelectorAll('section button')).map((b) => b.getBoundingClientRect().height)"
        )
        assert cauchy_heights and all(h >= 44 for h in cauchy_heights), (
            f"Search result button < 44px (standard): min={min(cauchy_heights)}"
        )

        dialog.get_by_role("button", name=re.compile(r"Cauchy Sequence & Complete Metric Space", re.I)).click()
        dialog.wait_for(state="hidden")
        page.get_by_role("heading", level=1, name=re.compile(r"Cauchy Sequence & Complete Metric Space", re.I)).wait_for(
            state="visible"
        )
        assert_vertical_scroll_only(page, "search-360-cauchy-axiom")
        page.go_back()
        assert page.url == start_url
        assert_katex_and_viewport(page, "THEOREM 1.1", "search-360-back-from-cauchy-axiom")

        # Switch to Large reading size -> verify empty state + Clear search + Cauchy results at 360px Large
        page.get_by_role("button", name="Reading size: Standard. Tap to switch size.", exact=True).click()
        page.wait_for_function("document.documentElement.dataset.fontScale === 'large'")
        page.get_by_role("button", name="Open curriculum map and review queue").click()
        dialog = page.get_by_role("dialog")
        dialog.wait_for(state="visible")
        search_box = dialog.get_by_role("searchbox", name="Search theorems and axioms")
        search_box.fill("zzzznotfound")
        dialog.get_by_text(re.compile(r"No matching theorems or axioms for", re.I)).wait_for(state="visible")
        clear_empty_btn = dialog.get_by_role("button", name="Clear search").last
        clear_empty_h = clear_empty_btn.evaluate("(el) => el.getBoundingClientRect().height")
        assert clear_empty_h >= 44, f"Empty-state Clear search height < 44px: {clear_empty_h}"
        assert assert_vertical_scroll_only(page, "search-360-empty-large")["docScrollWidth"] <= 360
        clear_empty_btn.click()
        assert search_box.input_value() == ""

        search_box.fill("Cauchy")
        dialog.get_by_role("heading", name=re.compile(r"Bedrock Axioms \(\d+\)")).wait_for(state="visible")
        assert dialog.locator(".katex-error").count() == 0
        assert assert_vertical_scroll_only(page, "search-360-cauchy-large")["docScrollWidth"] <= 360
        large_heights = dialog.evaluate(
            "(el) => Array.from(el.querySelectorAll('section button')).map((b) => b.getBoundingClientRect().height)"
        )
        assert large_heights and all(h >= 44 for h in large_heights), (
            f"Search result button < 44px (large): min={min(large_heights)}"
        )

        # Escape when empty closes drawer cleanly
        search_box.fill("")
        search_box.focus()
        page.keyboard.press("Escape")
        dialog.wait_for(state="hidden")

        assert not errors, "Runtime errors during Curriculum Search audit:\n" + "\n".join(errors)
        print(
            "[audit m] Curriculum Search (360x740 reduced-motion, standard & large, "
            "Hopital jump + go_back, Cauchy axiom + go_back, Escape clear, empty state, >=44px): PASS"
        )
    finally:
        context.close()


def run_themes_audit(browser, root_url):
    context = browser.new_context(
        viewport={"width": 360, "height": 740},
        device_scale_factor=2,
        is_mobile=True,
        has_touch=True,
        reduced_motion="reduce",
    )
    context.add_init_script(
        """(() => {
            window.__curatedThemeHistory = [];
            const record = (phase) => {
                const root = document.documentElement;
                if (!root) return;
                const meta = document.querySelector('meta[name="theme-color"]');
                window.__curatedThemeHistory.push({
                    phase,
                    theme: root.dataset.theme || null,
                    hasDarkClass: root.classList.contains('dark'),
                    metaColor: meta ? meta.getAttribute('content') : null,
                });
            };
            document.addEventListener('DOMContentLoaded', () => record('dom-content-loaded'));
            if (document.documentElement) {
                record('init-script');
                const obs = new MutationObserver(() => record('mutation'));
                obs.observe(document.documentElement, {
                    attributes: true,
                    attributeFilter: ['data-theme', 'class'],
                });
            }
        })();"""
    )

    page = context.new_page()
    errors = attach_strict_listeners(page, "themes-360")

    try:
        page.goto(root_url, wait_until="load")
        assert_katex_and_viewport(page, "THEOREM 1.1", "themes-360-initial")
        assert page.evaluate("getComputedStyle(document.body).backgroundColor") == "rgb(251, 248, 241)"

        # Open Curriculum Drawer -> verify 6 theme swatches >= 44px, zero horizontal scroll, labels fit
        page.get_by_role("button", name="Open curriculum map and review queue").click()
        dialog = page.get_by_role("dialog")
        dialog.wait_for(state="visible")
        theme_group = dialog.get_by_role("group", name="Theme")
        theme_group.wait_for(state="visible")

        swatch_metrics = theme_group.evaluate(
            """(el) => Array.from(el.querySelectorAll('button')).map((b) => {
                const r = b.getBoundingClientRect();
                const label = b.querySelector('span:last-child');
                return {
                    name: b.getAttribute('aria-label') || '',
                    pressed: b.getAttribute('aria-pressed'),
                    w: r.width,
                    h: r.height,
                    labelClipped: label ? label.scrollWidth > label.clientWidth + 1 : false,
                };
            })"""
        )
        assert len(swatch_metrics) == 6, f"Expected 6 theme swatches, got {swatch_metrics}"
        for m in swatch_metrics:
            assert m["h"] >= 44, f"Theme swatch height < 44px at 360px: {m}"
            assert not m["labelClipped"], f"Theme swatch label clipped at 360px: {m}"
        assert assert_vertical_scroll_only(page, "themes-360-drawer-light")["docScrollWidth"] <= 360

        # Ensure scrollable middle panel remains usable at 360x740
        scroll_h = dialog.locator("aside > div.flex-1").evaluate(
            "(el) => el.getBoundingClientRect().height"
        )
        assert scroll_h >= 160, f"Expected usable drawer scroll region >= 160px at 360x740, got {scroll_h}"

        # Switch to Chalkboard ('blackboard') -> verify dark class, bg, meta, Solved contrast, and zero-flash reload
        theme_group.get_by_role("button", name="Chalkboard theme", exact=True).click()
        page.wait_for_function("document.documentElement.dataset.theme === 'blackboard'")
        assert page.evaluate("document.documentElement.classList.contains('dark')") is True
        assert page.evaluate("getComputedStyle(document.body).backgroundColor") == "rgb(20, 33, 28)"
        assert page.locator('meta[name="theme-color"]').get_attribute("content") == "#14211C"
        assert (
            theme_group.get_by_role("button", name="Chalkboard theme", exact=True).get_attribute(
                "aria-pressed"
            )
            == "true"
        )
        assert assert_vertical_scroll_only(page, "themes-360-blackboard-drawer")["docScrollWidth"] <= 360

        page.keyboard.press("Escape")
        dialog.wait_for(state="hidden")
        solved_colors = page.get_by_role("button", name="Solved", exact=True).evaluate(
            "(el) => { const cs = getComputedStyle(el); return { color: cs.color, bg: cs.backgroundColor }; }"
        )
        assert solved_colors == {
            "color": "rgb(20, 33, 28)",
            "bg": "rgb(212, 180, 106)",
        }, f"Unexpected Solved button contrast on Chalkboard: {solved_colors}"

        wait_for_indexeddb(
            page,
            lambda s: bool(s.get("settings") and s["settings"].get("theme") == "blackboard"),
            "theme='blackboard'",
        )
        assert page.evaluate("window.localStorage.getItem('mathmate:theme')") == "blackboard"

        page.reload(wait_until="load")
        assert_katex_and_viewport(page, "THEOREM 1.1", "themes-360-blackboard-reload")
        bb_history = page.evaluate("window.__curatedThemeHistory")
        post_head_bb = [e for e in bb_history if e["phase"] in ("mutation", "dom-content-loaded")]
        assert post_head_bb and all(
            e["theme"] == "blackboard" and e["hasDarkClass"] is True and e["metaColor"] == "#14211C"
            for e in post_head_bb
        ), f"Chalkboard flash detected during reload: {bb_history}"
        assert page.evaluate("getComputedStyle(document.body).backgroundColor") == "rgb(20, 33, 28)"

        # Header toggle switches dark-family ('blackboard') -> light ('light')
        page.get_by_role("button", name="Switch to light paper theme", exact=True).click()
        page.wait_for_function("document.documentElement.dataset.theme === 'light'")
        assert page.evaluate("document.documentElement.classList.contains('dark')") is False
        assert page.locator('meta[name="theme-color"]').get_attribute("content") == "#FBF8F1"

        # Switch to Sepia ('sepia') -> verify light family, bg, meta, and zero-flash reload
        page.get_by_role("button", name="Open curriculum map and review queue").click()
        dialog = page.get_by_role("dialog")
        dialog.wait_for(state="visible")
        theme_group = dialog.get_by_role("group", name="Theme")
        theme_group.get_by_role("button", name="Sepia theme", exact=True).click()
        page.wait_for_function("document.documentElement.dataset.theme === 'sepia'")
        assert page.evaluate("document.documentElement.classList.contains('dark')") is False
        assert page.evaluate("getComputedStyle(document.body).backgroundColor") == "rgb(242, 232, 213)"
        assert page.locator('meta[name="theme-color"]').get_attribute("content") == "#F2E8D5"

        wait_for_indexeddb(
            page,
            lambda s: bool(s.get("settings") and s["settings"].get("theme") == "sepia"),
            "theme='sepia'",
        )
        page.reload(wait_until="load")
        assert_katex_and_viewport(page, "THEOREM 1.1", "themes-360-sepia-reload")
        sepia_history = page.evaluate("window.__curatedThemeHistory")
        post_head_sepia = [e for e in sepia_history if e["phase"] in ("mutation", "dom-content-loaded")]
        assert post_head_sepia and all(
            e["theme"] == "sepia" and e["hasDarkClass"] is False and e["metaColor"] == "#F2E8D5"
            for e in post_head_sepia
        ), f"Sepia flash detected during reload: {sepia_history}"
        assert page.evaluate("getComputedStyle(document.body).backgroundColor") == "rgb(242, 232, 213)"

        # Header toggle switches light-family ('sepia') -> dark ('dark')
        page.get_by_role("button", name="Switch to dark charcoal theme", exact=True).click()
        page.wait_for_function("document.documentElement.dataset.theme === 'dark'")
        assert page.evaluate("document.documentElement.classList.contains('dark')") is True
        assert page.locator('meta[name="theme-color"]').get_attribute("content") == "#191714"

        # Spot-check Crisp ('chalk') and Midnight ('midnight') CSS palettes + accent-ink contrast
        page.get_by_role("button", name="Open curriculum map and review queue").click()
        dialog = page.get_by_role("dialog")
        dialog.wait_for(state="visible")
        theme_group = dialog.get_by_role("group", name="Theme")
        theme_group.get_by_role("button", name="Crisp theme", exact=True).click()
        page.wait_for_function("document.documentElement.dataset.theme === 'chalk'")
        assert page.evaluate("document.documentElement.classList.contains('dark')") is False
        assert page.evaluate("getComputedStyle(document.body).backgroundColor") == "rgb(250, 251, 253)"
        assert page.locator('meta[name="theme-color"]').get_attribute("content") == "#FAFBFD"

        theme_group.get_by_role("button", name="Midnight theme", exact=True).click()
        page.wait_for_function("document.documentElement.dataset.theme === 'midnight'")
        assert page.evaluate("document.documentElement.classList.contains('dark')") is True
        assert page.evaluate("getComputedStyle(document.body).backgroundColor") == "rgb(17, 21, 30)"
        assert page.locator('meta[name="theme-color"]').get_attribute("content") == "#11151E"
        page.keyboard.press("Escape")
        dialog.wait_for(state="hidden")
        midnight_solved = page.get_by_role("button", name="Solved", exact=True).evaluate(
            "(el) => { const cs = getComputedStyle(el); return { color: cs.color, bg: cs.backgroundColor }; }"
        )
        assert midnight_solved == {
            "color": "rgb(17, 21, 30)",
            "bg": "rgb(126, 162, 214)",
        }, f"Unexpected Solved button contrast on Midnight: {midnight_solved}"

        assert not errors, "Runtime errors during Curated Themes audit:\n" + "\n".join(errors)
        print(
            f"[audit n] Curated Themes (360x740 reduced-motion: 6 swatches >=44px, scroll={scroll_h:.0f}px, "
            "Chalkboard & Sepia zero-flash reload, Crisp & Midnight palettes, WCAG accent-ink, family toggle): PASS"
        )
    finally:
        context.close()


def main():
    parser = argparse.ArgumentParser(description="Real-browser Android PWA & Offline Audit")
    parser.add_argument("--root-url", required=True)
    parser.add_argument("--subpath-url", required=True)
    args = parser.parse_args()

    executable_path = find_browser_executable()
    launch_kwargs = {
        "headless": True,
        "args": ["--no-sandbox", "--disable-dev-shm-usage"],
    }
    if executable_path:
        launch_kwargs["executable_path"] = executable_path
        print(f"[verify:pwa] Launching Chromium binary: {executable_path}")
    else:
        print("[verify:pwa] Launching Playwright bundled Chromium")

    with sync_playwright() as p:
        browser = p.chromium.launch(**launch_kwargs)
        try:
            run_root_audit(browser, args.root_url)
            run_history_audit(browser, args.root_url)
            run_vertical_scroll_audit(browser, args.root_url)
            run_reading_size_audit(browser, args.root_url)
            run_proof_lineage_audit(browser, args.root_url)
            run_search_audit(browser, args.root_url)
            run_themes_audit(browser, args.root_url)
            run_subpath_audit(browser, args.subpath_url)
        finally:
            browser.close()

    print("[verify:pwa] ALL real-browser Android PWA & offline audits PASSED.")


def _handle_termination_signal(signum, _frame):
    sys.exit(128 + signum)


if __name__ == "__main__":
    signal.signal(signal.SIGTERM, _handle_termination_signal)
    signal.signal(signal.SIGINT, _handle_termination_signal)
    try:
        main()
    except SystemExit:
        raise
    except Exception as exc:
        traceback.print_exc()
        print(f"[verify:pwa] FAILED: {type(exc).__name__}: {exc}", file=sys.stderr)
        sys.exit(1)
