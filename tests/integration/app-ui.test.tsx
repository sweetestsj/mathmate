// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MathText } from '../../src/components/MathText';
import { StudyScreen } from '../../src/components/StudyScreen';
import { getSectionsSummary, getSectionTheorems, getTheoremNumberLabel } from '../../src/core/curriculum';
import { loadAllTheorems } from '../../src/data/packs';
import { createMathmateStore, type MathmateStore } from '../../src/state/store';
import { createMathmateDb } from '../../src/storage/db';
import type { StorageLike } from '../../src/storage/sync';

function createMemoryStorage(): StorageLike {
  const map = new Map<string, string>();
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => {
      map.set(key, value);
    },
  };
}

function createTestStore(): MathmateStore {
  return createMathmateStore({
    db: createMathmateDb({ indexedDB: new IDBFactory() }),
    storage: createMemoryStorage(),
    document,
    createSync: () => ({
      tabId: 'ui-test-tab',
      publish: () => {},
      close: () => {},
    }),
    now: () => 1700000000000,
  });
}

describe('Warm-Paper Textbook StudyScreen & CurriculumDrawer UI integration', () => {
  const theorems = loadAllTheorems();
  const lv1Count = getSectionTheorems(theorems, 'main-1').length;
  const emptySectionCount = getSectionsSummary(theorems).filter((s) => s.total === 0).length;
  const storesToCleanup: MathmateStore[] = [];

  beforeEach(() => {
    vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    document.body.style.overflow = '';
    document.documentElement.dataset.theme = 'light';
    document.documentElement.classList.remove('dark');
    while (storesToCleanup.length > 0) {
      storesToCleanup.pop()?.destroy();
    }
  });

  it('renders theorem with KaTeX, toggles Definitions & Allowed Tools, and resets on theorem switch', async () => {
    const store = createTestStore();
    storesToCleanup.push(store);
    await store.hydrate();

    const { container } = render(<StudyScreen theorems={theorems} store={store} />);

    expect(screen.getByText('THEOREM 1.1')).toBeInTheDocument();
    expect(screen.getByText(`Main · Lv. 1 · 1/${lv1Count}`)).toBeInTheDocument();
    expect(container.querySelectorAll('.katex').length).toBeGreaterThan(0);
    expect(container.querySelectorAll('.katex-error')).toHaveLength(0);

    // Definitions drawer starts collapsed
    const defButton = screen.getByRole('button', { name: /definitions & allowed tools/i });
    expect(defButton).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByText('Integer Closure under Addition')).not.toBeInTheDocument();

    // Open definitions drawer
    fireEvent.click(defButton);
    expect(defButton).toHaveAttribute('aria-expanded', 'true');
    const panel = document.getElementById('definitions-drawer-panel')!;
    expect(within(panel).getByText('Even Integer')).toBeInTheDocument();
    expect(within(panel).getByText('Integer Closure under Addition')).toBeInTheDocument();

    // Tap Solved -> advances to Theorem 1.2 and resets Definitions to collapsed
    fireEvent.click(screen.getByRole('button', { name: 'Solved' }));
    expect(screen.getByText('THEOREM 1.2')).toBeInTheDocument();
    expect(screen.getByText(`Main · Lv. 1 · 2/${lv1Count}`)).toBeInTheDocument();

    const defButton2 = screen.getByRole('button', { name: /definitions & allowed tools/i });
    expect(defButton2).toHaveAttribute('aria-expanded', 'false');

    // Open definitions on 1.2 and jump via clickable prerequisite chip back to 1.1
    fireEvent.click(defButton2);
    const prereqChip = screen.getByRole('button', { name: /THEOREM 1\.1\b.*Sum of Two Even Integers/i });
    fireEvent.click(prereqChip);
    expect(screen.getByText('THEOREM 1.1')).toBeInTheDocument();
  });

  it('reveals progressive Hint Ladder tiers 1 -> 2 -> 3 -> 4 and resets on next theorem', async () => {
    const store = createTestStore();
    storesToCleanup.push(store);
    await store.hydrate();

    render(<StudyScreen theorems={theorems} store={store} />);

    expect(screen.queryByText('HINT I — DIRECTION')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Reveal Hint I/i }));
    expect(screen.getByText('HINT I — DIRECTION')).toBeInTheDocument();
    expect(screen.queryByText('HINT II — KEY IDEA')).not.toBeInTheDocument();
    expect(store.getSnapshot().progress['main-lv1-01']?.maxHintTier).toBe(1);

    fireEvent.click(screen.getByRole('button', { name: /Reveal Hint II/i }));
    expect(screen.getByText('HINT II — KEY IDEA')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Reveal Hint III/i }));
    expect(screen.getByText('HINT III — PROOF OUTLINE')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Reveal Full Proof/i }));
    expect(screen.getByText('FULL PROOF')).toBeInTheDocument();
    expect(screen.getByText('TAKEAWAY')).toBeInTheDocument();
    expect(store.getSnapshot().progress['main-lv1-01']?.maxHintTier).toBe(4);
    expect(screen.queryByRole('button', { name: /Reveal/i })).not.toBeInTheDocument();

    // Advance via With Hints -> Theorem 1.2 starts cleanly at tier 0
    fireEvent.click(screen.getByRole('button', { name: 'With Hints' }));
    expect(screen.getByText('THEOREM 1.2')).toBeInTheDocument();
    expect(screen.queryByText('HINT I — DIRECTION')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Reveal Hint I/i })).toBeInTheDocument();
  });

  it('persists Revisit / With Hints / Solved via bottom bar and shows Curriculum Map & Review Queue', async () => {
    const store = createTestStore();
    storesToCleanup.push(store);
    await store.hydrate();

    render(<StudyScreen theorems={theorems} store={store} />);

    // 1.1 Solved -> 1.2 Revisit -> 1.3 With Hints -> 1.4
    fireEvent.click(screen.getByRole('button', { name: 'Solved' }));
    expect(screen.getByText('THEOREM 1.2')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Revisit' }));
    expect(screen.getByText('THEOREM 1.3')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'With Hints' }));
    expect(screen.getByText('THEOREM 1.4')).toBeInTheDocument();

    // Jump to final theorem and tap Solved to verify end-of-sequence notice
    const lastTheorem = theorems[theorems.length - 1]!;
    await store.setCurrentTheorem(lastTheorem.id);
    await waitFor(() => {
      expect(screen.getByText(getTheoremNumberLabel(lastTheorem))).toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole('button', { name: 'Solved' }));
    expect(screen.getByRole('status')).toHaveTextContent(/end of the currently loaded sequence/i);

    expect(store.getSnapshot().progress['main-lv1-01']?.status).toBe('solved');
    expect(store.getSnapshot().progress['main-lv1-02']?.status).toBe('revisit');
    expect(store.getSnapshot().progress['main-lv1-03']?.status).toBe('with-hints');

    // Open Curriculum Map drawer
    fireEvent.click(screen.getByRole('button', { name: 'Open curriculum map and review queue' }));
    const dialog = screen.getByRole('dialog');
    expect(document.body.style.overflow).toBe('hidden');

    // All 8 Main Levels + 4 Side Tracks are visible and fully populated (0 empty sections)
    expect(emptySectionCount).toBe(0);
    expect(within(dialog).getByText('Proof Foundations')).toBeInTheDocument();
    expect(within(dialog).getByText('Inequalities & Combinatorics')).toBeInTheDocument();
    expect(within(dialog).getByText('Entry-Level Grad Analysis')).toBeInTheDocument();
    expect(within(dialog).getByText('Linear Algebra')).toBeInTheDocument();
    expect(within(dialog).getByText('Number Theory')).toBeInTheDocument();
    expect(within(dialog).getByText('Abstract Algebra')).toBeInTheDocument();
    expect(within(dialog).getByText('General Topology')).toBeInTheDocument();
    expect(within(dialog).queryAllByText(/Coming soon · 0 theorems/)).toHaveLength(emptySectionCount);

    // Jump to Theorem 1.1 directly from Curriculum Map (expand Lv. 1 if not expanded)
    fireEvent.click(within(dialog).getByRole('button', { name: /Proof Foundations/i }));
    fireEvent.click(within(dialog).getByRole('button', { name: /THEOREM 1\.1\s+Sum of Two Even Integers/i }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.getByText('THEOREM 1.1')).toBeInTheDocument();

    // Reopen drawer and switch to Review Queue tab -> lists 1.2 and 1.3, excludes 1.1 (Solved)
    fireEvent.click(screen.getByRole('button', { name: 'Open curriculum map and review queue' }));
    const dialog2 = screen.getByRole('dialog');
    fireEvent.click(within(dialog2).getByRole('tab', { name: /Review Queue \(2\)/i }));
    expect(within(dialog2).getByText(/Main · Lv\. 1 · THEOREM 1\.2/)).toBeInTheDocument();
    expect(within(dialog2).getByText(/Main · Lv\. 1 · THEOREM 1\.3/)).toBeInTheDocument();
    expect(within(dialog2).queryByText(/THEOREM 1\.1/)).not.toBeInTheDocument();

    // Jump from Review Queue to 1.2 -> closes drawer and unlocks scroll
    fireEvent.click(within(dialog2).getByRole('button', { name: /THEOREM 1\.2/i }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(document.body.style.overflow).toBe('');
    expect(screen.getByText('THEOREM 1.2')).toBeInTheDocument();

    // Reopen drawer via header section pill and close via Escape key
    fireEvent.click(screen.getByRole('button', { name: 'Current section, open curriculum map' }));
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('toggles theme, wake lock, and executes JSON Export / Import roundtrip', async () => {
    const store = createTestStore();
    storesToCleanup.push(store);
    await store.hydrate();

    render(<StudyScreen theorems={theorems} store={store} />);

    // Theme toggle
    const themeBtn = screen.getByRole('button', { name: /switch to dark charcoal theme/i });
    expect(themeBtn).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(themeBtn);
    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(document.documentElement.classList.contains('dark')).toBe(true);
    expect(
      screen.getByRole('button', { name: /switch to light paper theme/i }),
    ).toHaveAttribute('aria-pressed', 'true');

    // Wake Lock toggle
    const wakeBtn = screen.getByRole('button', { name: /keep screen awake/i });
    expect(wakeBtn).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(wakeBtn);
    expect(wakeBtn).toHaveAttribute('aria-pressed', 'true');
    expect(store.getSnapshot().settings.wakeLockPreferred).toBe(true);

    // Open drawer and test JSON Export + Import
    fireEvent.click(screen.getByRole('button', { name: 'Open curriculum map and review queue' }));
    const dialog = screen.getByRole('dialog');

    const anchorClickSpy = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => {});
    const createObjectUrlSpy = vi.fn(() => 'blob:mock-backup');
    const revokeObjectUrlSpy = vi.fn();
    const prevCreateUrl = URL.createObjectURL;
    const prevRevokeUrl = URL.revokeObjectURL;
    URL.createObjectURL = createObjectUrlSpy;
    URL.revokeObjectURL = revokeObjectUrlSpy;

    try {
      fireEvent.click(within(dialog).getByRole('button', { name: 'Export JSON' }));
      expect(createObjectUrlSpy).toHaveBeenCalledTimes(1);
      expect(anchorClickSpy).toHaveBeenCalledTimes(1);
      expect(within(dialog).getByRole('status')).toHaveTextContent(/Exported backup/i);
    } finally {
      URL.createObjectURL = prevCreateUrl;
      URL.revokeObjectURL = prevRevokeUrl;
    }

    const importInput = within(dialog).getByLabelText('Import backup JSON file') as HTMLInputElement;
    const validBackupPayload = JSON.stringify({
      version: 1,
      exportedAt: 5000,
      settings: { theme: 'light', currentTheoremId: 'main-lv1-03', wakeLockPreferred: false },
      progress: {
        'main-lv1-01': { status: 'solved', maxHintTier: 0, updatedAt: 5000 },
        'main-lv1-02': { status: 'revisit', maxHintTier: 2, updatedAt: 5000 },
      },
    });
    const validFile = {
      name: 'backup.json',
      text: async () => validBackupPayload,
    } as unknown as File;

    fireEvent.change(importInput, { target: { files: [validFile] } });
    await waitFor(() => {
      expect(within(dialog).getByRole('status')).toHaveTextContent(/Imported 2 theorem record/i);
    });
    expect(document.documentElement.dataset.theme).toBe('light');
    expect(store.getSnapshot().settings.currentTheoremId).toBe('main-lv1-03');

    // Invalid JSON backup shows clean error status without overwriting state
    const badFile = {
      name: 'corrupt.json',
      text: async () => '{bad json',
    } as unknown as File;
    fireEvent.change(importInput, { target: { files: [badFile] } });
    await waitFor(() => {
      expect(within(dialog).getByRole('status')).toHaveTextContent(/Invalid JSON/i);
    });
    expect(store.getSnapshot().progress['main-lv1-01']?.status).toBe('solved');
  });

  it('renders MathText idempotently without replacing DOM nodes when text is unchanged', () => {
    const { container, rerender } = render(<MathText text="Let $n = 2k$." className="a" />);
    const firstKatexNode = container.querySelector('.katex');
    expect(firstKatexNode).not.toBeNull();

    // Re-render with identical text but different className -> DOM KaTeX subtree stays untouched
    rerender(<MathText text="Let $n = 2k$." className="b" />);
    const secondKatexNode = container.querySelector('.katex');
    expect(secondKatexNode).toBe(firstKatexNode);
  });
});
