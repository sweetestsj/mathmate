// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import fs from 'node:fs';
import path from 'node:path';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HintLadder } from '../../src/components/HintLadder';
import { MathText } from '../../src/components/MathText';
import { StudyScreen } from '../../src/components/StudyScreen';
import { getSectionsSummary, getSectionTheorems, getTheoremNumberLabel } from '../../src/core/curriculum';
import { createHistoryState, parseHistoryState } from '../../src/core/history';
import { loadAllAxioms } from '../../src/data/axioms';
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
  const axioms = loadAllAxioms();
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
    document.documentElement.dataset.fontScale = 'standard';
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

  it('reveals progressive Hint Ladder tiers 1 -> 2 -> 3 -> 4 with one non-duplicated Full Proof button and resets on next theorem', async () => {
    const store = createTestStore();
    storesToCleanup.push(store);
    await store.hydrate();

    render(<StudyScreen theorems={theorems} store={store} />);

    expect(screen.queryByText('HINT I — DIRECTION')).not.toBeInTheDocument();

    // Tier 0: incremental Hint I (1/3) + single Full Proof button below it
    const hint1Btn = screen.getByRole('button', { name: /Reveal Hint I · Direction/i });
    expect(hint1Btn).toHaveTextContent('1/3');
    const fullProofBtns0 = screen.getAllByRole('button', { name: /Reveal Full Proof & Takeaway/i });
    expect(fullProofBtns0).toHaveLength(1);
    expect(
      hint1Btn.compareDocumentPosition(fullProofBtns0[0]!) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();

    fireEvent.click(hint1Btn);
    expect(screen.getByText('HINT I — DIRECTION')).toBeInTheDocument();
    expect(screen.queryByText('HINT II — KEY IDEA')).not.toBeInTheDocument();
    expect(store.getSnapshot().progress['main-lv1-01']?.maxHintTier).toBe(1);

    // Tier 1: incremental Hint II (2/3) + single Full Proof button below it
    const hint2Btn = screen.getByRole('button', { name: /Reveal Hint II · Key Idea/i });
    expect(hint2Btn).toHaveTextContent('2/3');
    const fullProofBtns1 = screen.getAllByRole('button', { name: /Reveal Full Proof & Takeaway/i });
    expect(fullProofBtns1).toHaveLength(1);
    expect(
      hint2Btn.compareDocumentPosition(fullProofBtns1[0]!) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();

    fireEvent.click(hint2Btn);
    expect(screen.getByText('HINT II — KEY IDEA')).toBeInTheDocument();

    // Tier 2: incremental Hint III (3/3) + single Full Proof button below it
    const hint3Btn = screen.getByRole('button', { name: /Reveal Hint III · Proof Outline/i });
    expect(hint3Btn).toHaveTextContent('3/3');
    const fullProofBtns2 = screen.getAllByRole('button', { name: /Reveal Full Proof & Takeaway/i });
    expect(fullProofBtns2).toHaveLength(1);
    expect(
      hint3Btn.compareDocumentPosition(fullProofBtns2[0]!) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();

    fireEvent.click(hint3Btn);
    expect(screen.getByText('HINT III — PROOF OUTLINE')).toBeInTheDocument();

    // Tier 3: Reveal Full Proof appears right above Reveal Exam Proof (Symbolic), alongside Hide all hints
    const hintsRegion = screen.getByRole('region', { name: 'Progressive hints' });
    const tier3RevealButtons = within(hintsRegion).getAllByRole('button', { name: /Reveal/i });
    expect(tier3RevealButtons).toHaveLength(2);
    expect(tier3RevealButtons[0]).toHaveAccessibleName('Reveal Full Proof & Takeaway');
    expect(tier3RevealButtons[1]).toHaveAccessibleName('Reveal Exam Proof (Symbolic)');
    expect(within(hintsRegion).getByRole('button', { name: 'Hide all hints' })).toBeInTheDocument();

    fireEvent.click(tier3RevealButtons[0]!);
    expect(screen.getByText('FULL PROOF')).toBeInTheDocument();
    expect(screen.getByText('TAKEAWAY')).toBeInTheDocument();
    expect(store.getSnapshot().progress['main-lv1-01']?.maxHintTier).toBe(4);
    expect(screen.getAllByRole('button', { name: /Reveal/i })).toHaveLength(1);
    expect(screen.getByRole('button', { name: 'Reveal Exam Proof (Symbolic)' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Hide Full Proof' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Hide Full Proof & Takeaway' })).toHaveAttribute(
      'aria-expanded',
      'true',
    );
    expect(screen.getByRole('button', { name: 'Hide all hints' })).toBeInTheDocument();

    // Advance via With Hints -> Theorem 1.2 starts cleanly at tier 0 with both buttons visible
    fireEvent.click(screen.getByRole('button', { name: 'With Hints' }));
    expect(screen.getByText('THEOREM 1.2')).toBeInTheDocument();
    expect(screen.queryByText('HINT I — DIRECTION')).not.toBeInTheDocument();
    expect(screen.queryByText('FULL PROOF')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Reveal Hint I/i })).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: /Reveal Full Proof & Takeaway/i })).toHaveLength(1);
  });

  it('reveals Full Proof directly from tier 0 or partial hints while keeping incremental hints revealable and resets on theorem switch', async () => {
    const store = createTestStore();
    storesToCleanup.push(store);
    await store.hydrate();

    render(<StudyScreen theorems={theorems} store={store} />);

    // Jump straight to Full Proof from tier 0 on Theorem 1.1
    fireEvent.click(screen.getByRole('button', { name: /Reveal Full Proof & Takeaway/i }));
    expect(screen.getByText('FULL PROOF')).toBeInTheDocument();
    expect(screen.getByText('TAKEAWAY')).toBeInTheDocument();
    expect(screen.queryByText('HINT I — DIRECTION')).not.toBeInTheDocument();
    expect(screen.queryByText('HINT II — KEY IDEA')).not.toBeInTheDocument();
    expect(screen.queryByText('HINT III — PROOF OUTLINE')).not.toBeInTheDocument();
    expect(screen.queryByText(/Hints start hidden for paper practice/i)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Reveal Hint I · Direction/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Hide Full Proof & Takeaway' })).toHaveAttribute(
      'aria-expanded',
      'true',
    );
    expect(store.getSnapshot().progress['main-lv1-01']?.maxHintTier).toBe(4);

    // Switch to Theorem 1.2 -> resets both hintTier and fullProofVisible
    fireEvent.click(screen.getByRole('button', { name: 'With Hints' }));
    expect(screen.getByText('THEOREM 1.2')).toBeInTheDocument();
    expect(screen.queryByText('FULL PROOF')).not.toBeInTheDocument();
    expect(screen.queryByText('HINT I — DIRECTION')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Reveal Hint I/i })).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: /Reveal Full Proof & Takeaway/i })).toHaveLength(1);

    // Reveal Hint I then jump to Full Proof -> Hint I stays visible, Hints II-III stay hidden, Reveal Hint II stays available
    fireEvent.click(screen.getByRole('button', { name: /Reveal Hint I/i }));
    expect(screen.getByText('HINT I — DIRECTION')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Reveal Full Proof & Takeaway/i }));

    const hint1Heading = screen.getByText('HINT I — DIRECTION');
    const fullProofHeading = screen.getByText('FULL PROOF');
    expect(fullProofHeading).toBeInTheDocument();
    expect(screen.getByText('TAKEAWAY')).toBeInTheDocument();
    expect(
      hint1Heading.compareDocumentPosition(fullProofHeading) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(screen.queryByText('HINT II — KEY IDEA')).not.toBeInTheDocument();
    expect(screen.queryByText('HINT III — PROOF OUTLINE')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Reveal Hint II · Key Idea/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Hide all hints' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Hide Full Proof & Takeaway' })).toBeInTheDocument();
    expect(store.getSnapshot().progress['main-lv1-02']?.maxHintTier).toBe(4);

    // Switch back to Theorem 1.1 via Curriculum Map -> resets workspace and shows previously-reached tier 4/4 note
    fireEvent.click(screen.getByRole('button', { name: 'Open curriculum map and review queue' }));
    const dialog = screen.getByRole('dialog');
    const lv1Toggle = within(dialog).getByRole('button', { name: /Proof Foundations/i });
    if (lv1Toggle.getAttribute('aria-expanded') !== 'true') {
      fireEvent.click(lv1Toggle);
    }
    fireEvent.click(within(dialog).getByRole('button', { name: /THEOREM 1\.1\s+Sum of Two Even Integers/i }));

    expect(screen.getByText('THEOREM 1.1')).toBeInTheDocument();
    expect(screen.queryByText('FULL PROOF')).not.toBeInTheDocument();
    expect(screen.queryByText('HINT I — DIRECTION')).not.toBeInTheDocument();
    expect(screen.getByText(/previously reached tier 4\/4/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Reveal Hint I/i })).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: /Reveal Full Proof & Takeaway/i })).toHaveLength(1);
  });

  it('folds Full Proof cleanly via header or bottom toggle, reveals hints while open, toggles individual hints, and hides all hints monotonically', async () => {
    const store = createTestStore();
    storesToCleanup.push(store);
    await store.hydrate();

    render(<StudyScreen theorems={theorems} store={store} />);

    // Unfold Full Proof directly at tier 0
    const bottomReveal = screen.getByRole('button', { name: 'Reveal Full Proof & Takeaway' });
    expect(bottomReveal).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(bottomReveal);
    expect(screen.getByText('FULL PROOF')).toBeInTheDocument();
    expect(store.getSnapshot().progress['main-lv1-01']?.maxHintTier).toBe(4);

    // Fold back via bottom toggle -> returns to Reveal button, maxHintTier stays 4, caption returns
    const bottomHide = screen.getByRole('button', { name: 'Hide Full Proof & Takeaway' });
    expect(bottomHide).toHaveAttribute('aria-expanded', 'true');
    fireEvent.click(bottomHide);
    expect(screen.queryByText('FULL PROOF')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Reveal Full Proof & Takeaway' })).toHaveAttribute(
      'aria-expanded',
      'false',
    );
    expect(screen.getByText(/previously reached tier 4\/4/i)).toBeInTheDocument();
    expect(store.getSnapshot().progress['main-lv1-01']?.maxHintTier).toBe(4);

    // Re-open and fold via card header Hide button
    fireEvent.click(screen.getByRole('button', { name: 'Reveal Full Proof & Takeaway' }));
    fireEvent.click(screen.getByRole('button', { name: 'Hide Full Proof' }));
    expect(screen.queryByText('FULL PROOF')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Reveal Full Proof & Takeaway' })).toBeInTheDocument();

    // Re-open Full Proof at tier 0 and reveal Hint I & Hint II ABOVE Full Proof
    fireEvent.click(screen.getByRole('button', { name: 'Reveal Full Proof & Takeaway' }));
    const hint1Reveal = screen.getByRole('button', { name: /Reveal Hint I · Direction/i });
    fireEvent.click(hint1Reveal);
    const hint1Heading = screen.getByText('HINT I — DIRECTION');
    const fullProofHeading = screen.getByText('FULL PROOF');
    expect(
      hint1Heading.compareDocumentPosition(fullProofHeading) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(store.getSnapshot().progress['main-lv1-01']?.maxHintTier).toBe(4);

    fireEvent.click(screen.getByRole('button', { name: /Reveal Hint II · Key Idea/i }));

    // Individually collapse and expand HINT I and HINT II without affecting the other
    const hint1Header = screen.getByRole('button', { name: /HINT I — DIRECTION/i });
    const hint2Header = screen.getByRole('button', { name: /HINT II — KEY IDEA/i });
    expect(hint1Header).toHaveAttribute('aria-expanded', 'true');
    expect(hint2Header).toHaveAttribute('aria-expanded', 'true');
    expect(document.getElementById('hint-panel-1')).toBeInTheDocument();
    expect(document.getElementById('hint-panel-2')).toBeInTheDocument();

    fireEvent.click(hint1Header);
    expect(hint1Header).toHaveAttribute('aria-expanded', 'false');
    expect(document.getElementById('hint-panel-1')).not.toBeInTheDocument();
    expect(hint2Header).toHaveAttribute('aria-expanded', 'true');
    expect(document.getElementById('hint-panel-2')).toBeInTheDocument();

    fireEvent.click(hint1Header);
    expect(hint1Header).toHaveAttribute('aria-expanded', 'true');
    expect(document.getElementById('hint-panel-1')).toBeInTheDocument();

    // Collapse HINT I again, then click Hide hints -> resets to tier 0 while keeping Full Proof unfolded & maxHintTier=4
    fireEvent.click(hint1Header);
    expect(hint1Header).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(screen.getByRole('button', { name: 'Hide all hints' }));
    expect(screen.queryByText('HINT I — DIRECTION')).not.toBeInTheDocument();
    expect(screen.queryByText('HINT II — KEY IDEA')).not.toBeInTheDocument();
    expect(screen.getByText('FULL PROOF')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Reveal Hint I · Direction/i })).toBeInTheDocument();
    expect(store.getSnapshot().progress['main-lv1-01']?.maxHintTier).toBe(4);

    // Re-revealing Hint I expands it cleanly (collapsed state was cleared)
    fireEvent.click(screen.getByRole('button', { name: /Reveal Hint I · Direction/i }));
    expect(screen.getByRole('button', { name: /HINT I — DIRECTION/i })).toHaveAttribute(
      'aria-expanded',
      'true',
    );
    expect(document.getElementById('hint-panel-1')).toBeInTheDocument();

    // Switching theorem resets hintTier, collapsedHints, and fullProofVisible
    fireEvent.click(screen.getByRole('button', { name: /HINT I — DIRECTION/i }));
    fireEvent.click(screen.getByRole('button', { name: 'With Hints' }));
    expect(screen.getByText('THEOREM 1.2')).toBeInTheDocument();
    expect(screen.queryByText('HINT I — DIRECTION')).not.toBeInTheDocument();
    expect(screen.queryByText('FULL PROOF')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Reveal Full Proof & Takeaway' })).toHaveAttribute(
      'aria-expanded',
      'false',
    );
    fireEvent.click(screen.getByRole('button', { name: /Reveal Hint I · Direction/i }));
    expect(screen.getByRole('button', { name: /HINT I — DIRECTION/i })).toHaveAttribute(
      'aria-expanded',
      'true',
    );
  });

  it('preserves backwards compatibility for standalone HintLadder when optional handlers/props are omitted', () => {
    const onRevealNext = vi.fn();
    const { rerender } = render(
      <HintLadder
        theorem={theorems[0]!}
        tier={1}
        maxReachedTier={1}
        onRevealNext={onRevealNext}
      />,
    );

    expect(screen.getByText('HINT I — DIRECTION')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Hide all hints' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Reveal Full Proof & Takeaway/i }));
    expect(onRevealNext).toHaveBeenCalledTimes(1);
    expect(onRevealNext).toHaveBeenCalledWith(4);

    // Omitting fullProofVisible at tier 4 falls back to visible; omitting onToggleFullProof disables hide without calling onRevealNext(4)
    rerender(
      <HintLadder
        theorem={theorems[0]!}
        tier={4}
        maxReachedTier={4}
        onRevealNext={onRevealNext}
      />,
    );
    expect(screen.getByText('FULL PROOF')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Hide Full Proof' })).not.toBeInTheDocument();
    const bottomHide = screen.getByRole('button', { name: 'Hide Full Proof & Takeaway' });
    expect(bottomHide).toBeDisabled();
    fireEvent.click(bottomHide);
    expect(onRevealNext).toHaveBeenCalledTimes(1);

    // Standalone HintLadder disables Exam Proof toggle when onToggleExamProof is omitted and hides header Hide button
    const examBtn = screen.getByRole('button', { name: 'Reveal Exam Proof (Symbolic)' });
    expect(examBtn).toBeDisabled();
    rerender(
      <HintLadder
        theorem={theorems[0]!}
        tier={0}
        maxReachedTier={4}
        examProofVisible
        onRevealNext={onRevealNext}
      />,
    );
    expect(screen.getByText('EXAM PROOF · SYMBOLIC')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Hide Exam Proof' })).not.toBeInTheDocument();
    expect(screen.queryByText(/previously reached tier 4\/4/i)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Hide Exam Proof (Symbolic)' })).toBeDisabled();

    // Omitting examProof removes the section and toggle cleanly
    const withoutExam = { ...theorems[0]!, examProof: undefined };
    rerender(
      <HintLadder
        theorem={withoutExam}
        tier={0}
        maxReachedTier={0}
        examProofVisible
        onRevealNext={onRevealNext}
      />,
    );
    expect(screen.queryByText('EXAM PROOF · SYMBOLIC')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Exam Proof/i })).not.toBeInTheDocument();
  });

  it('toggles Exam Proof (Symbolic) independently of Full Proof & hints, persists maxHintTier=4 monotonically, resets on switch, and omits when absent', async () => {
    const store = createTestStore();
    storesToCleanup.push(store);
    await store.hydrate();

    const { container } = render(<StudyScreen theorems={theorems} store={store} />);

    // Positioned directly below the Full Proof button
    const fullBtn = screen.getByRole('button', { name: 'Reveal Full Proof & Takeaway' });
    const examBtn = screen.getByRole('button', { name: 'Reveal Exam Proof (Symbolic)' });
    expect(examBtn).toHaveAttribute('aria-expanded', 'false');
    expect(fullBtn.compareDocumentPosition(examBtn) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    // Unfold Exam Proof straight from tier 0 -> KaTeX renders cleanly, maxHintTier becomes 4, Full Proof & hints stay hidden
    fireEvent.click(examBtn);
    expect(screen.getByText('EXAM PROOF · SYMBOLIC')).toBeInTheDocument();
    expect(screen.queryByText('FULL PROOF')).not.toBeInTheDocument();
    expect(screen.queryByText('HINT I — DIRECTION')).not.toBeInTheDocument();
    expect(screen.queryByText(/previously reached tier 4\/4/i)).not.toBeInTheDocument();
    expect(document.getElementById('exam-proof-panel')?.querySelectorAll('.katex').length).toBeGreaterThan(0);
    expect(container.querySelectorAll('.katex-error')).toHaveLength(0);
    expect(store.getSnapshot().progress['main-lv1-01']?.maxHintTier).toBe(4);
    expect(screen.getByRole('button', { name: 'Hide Exam Proof (Symbolic)' })).toHaveAttribute(
      'aria-expanded',
      'true',
    );

    // Reveal Hint I and Full Proof independently while Exam Proof stays unfolded
    fireEvent.click(screen.getByRole('button', { name: /Reveal Hint I · Direction/i }));
    fireEvent.click(screen.getByRole('button', { name: 'Reveal Full Proof & Takeaway' }));
    expect(screen.getByText('HINT I — DIRECTION')).toBeInTheDocument();
    expect(screen.getByText('FULL PROOF')).toBeInTheDocument();
    expect(screen.getByText('EXAM PROOF · SYMBOLIC')).toBeInTheDocument();

    // Fold Full Proof & Hide all hints -> Exam Proof remains open and maxHintTier stays 4
    fireEvent.click(screen.getByRole('button', { name: 'Hide Full Proof & Takeaway' }));
    fireEvent.click(screen.getByRole('button', { name: 'Hide all hints' }));
    expect(screen.queryByText('FULL PROOF')).not.toBeInTheDocument();
    expect(screen.queryByText('HINT I — DIRECTION')).not.toBeInTheDocument();
    expect(screen.getByText('EXAM PROOF · SYMBOLIC')).toBeInTheDocument();
    expect(screen.queryByText(/previously reached tier 4\/4/i)).not.toBeInTheDocument();
    expect(store.getSnapshot().progress['main-lv1-01']?.maxHintTier).toBe(4);

    // Fold via header Hide button -> paper-practice caption returns, maxHintTier stays 4
    fireEvent.click(screen.getByRole('button', { name: 'Hide Exam Proof' }));
    expect(screen.queryByText('EXAM PROOF · SYMBOLIC')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Reveal Exam Proof (Symbolic)' })).toHaveAttribute(
      'aria-expanded',
      'false',
    );
    expect(screen.getByText(/previously reached tier 4\/4/i)).toBeInTheDocument();
    expect(store.getSnapshot().progress['main-lv1-01']?.maxHintTier).toBe(4);

    // Re-open and fold via bottom toggle
    fireEvent.click(screen.getByRole('button', { name: 'Reveal Exam Proof (Symbolic)' }));
    expect(screen.getByText('EXAM PROOF · SYMBOLIC')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Hide Exam Proof (Symbolic)' }));
    expect(screen.queryByText('EXAM PROOF · SYMBOLIC')).not.toBeInTheDocument();

    // Re-open and advance theorem -> resets cleanly to collapsed
    fireEvent.click(screen.getByRole('button', { name: 'Reveal Exam Proof (Symbolic)' }));
    fireEvent.click(screen.getByRole('button', { name: 'With Hints' }));
    expect(screen.getByText('THEOREM 1.2')).toBeInTheDocument();
    expect(screen.queryByText('EXAM PROOF · SYMBOLIC')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Reveal Exam Proof (Symbolic)' })).toHaveAttribute(
      'aria-expanded',
      'false',
    );

    // Jump to TOP · 40 (now includes Exam Proof) and verify it renders cleanly
    fireEvent.click(screen.getByRole('button', { name: 'Open curriculum map and review queue' }));
    const dialog = screen.getByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: /General Topology\b/i }));
    fireEvent.click(within(dialog).getByRole('button', { name: /TOP · 40\b/i }));
    expect(screen.getByText('TOP · 40')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Reveal Exam Proof (Symbolic)' }));
    expect(screen.getByText('EXAM PROOF · SYMBOLIC')).toBeInTheDocument();
    expect(document.getElementById('exam-proof-panel')?.querySelectorAll('.katex').length).toBeGreaterThan(0);

    // Graceful omission when a theorem has no examProof (verified via synthetic fixture)
    const syntheticStore = createTestStore();
    storesToCleanup.push(syntheticStore);
    await syntheticStore.hydrate();
    const fixtureWithoutExam = { ...theorems[0]!, id: 'synthetic-no-exam', examProof: undefined };
    const { container: syntheticContainer, unmount } = render(
      <StudyScreen theorems={[fixtureWithoutExam]} store={syntheticStore} />,
    );
    expect(within(syntheticContainer).queryByRole('button', { name: /Exam Proof/i })).not.toBeInTheDocument();
    expect(within(syntheticContainer).queryByText('EXAM PROOF · SYMBOLIC')).not.toBeInTheDocument();
    unmount();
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

    // Reopen drawer and switch to Review tab -> lists 1.2 and 1.3, excludes 1.1 (Solved)
    fireEvent.click(screen.getByRole('button', { name: 'Open curriculum map and review queue' }));
    const dialog2 = screen.getByRole('dialog');
    fireEvent.click(within(dialog2).getByRole('tab', { name: /Review \(2\)/i }));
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
      settings: {
        theme: 'light',
        currentTheoremId: 'main-lv1-03',
        wakeLockPreferred: false,
        fontScale: 'large',
      },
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
    expect(document.documentElement.dataset.fontScale).toBe('large');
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

  it('supports multi-level proof drill-down from linked definitions & prerequisites with breadcrumb return stack and bottom-bar pop', async () => {
    const store = createTestStore();
    storesToCleanup.push(store);
    await store.hydrate();

    render(<StudyScreen theorems={theorems} axioms={axioms} store={store} />);

    // Primitive definitions on THEOREM 1.1 are clickable canonical axiom/bedrock cards + collapsed Proof Lineage toggle
    fireEvent.click(screen.getByRole('button', { name: /definitions & allowed tools/i }));
    const lv1Panel = document.getElementById('definitions-drawer-panel')!;
    expect(within(lv1Panel).getByText('Even Integer')).toBeInTheDocument();
    expect(within(lv1Panel).getByText('Integer Closure under Addition')).toBeInTheDocument();
    expect(within(lv1Panel).getByRole('button', { name: /Proof Lineage/i })).toHaveAttribute(
      'aria-expanded',
      'false',
    );
    expect(within(lv1Panel).getAllByRole('button')).toHaveLength(3);
    expect(screen.queryByRole('navigation', { name: 'Proof drill-down breadcrumb' })).not.toBeInTheDocument();

    // Jump via Curriculum Map to THEOREM 1.16 (definition cites Theorem 1.10)
    fireEvent.click(screen.getByRole('button', { name: 'Open curriculum map and review queue' }));
    const mapDialog = screen.getByRole('dialog');
    fireEvent.click(within(mapDialog).getByRole('button', { name: /THEOREM 1\.16\b/i }));
    expect(screen.getByText('THEOREM 1.16')).toBeInTheDocument();
    expect(screen.queryByRole('navigation', { name: 'Proof drill-down breadcrumb' })).not.toBeInTheDocument();

    // Level 1 drill-down via clickable linked definition card (Quadratic Residues Modulo 4 -> THEOREM 1.10)
    fireEvent.click(screen.getByRole('button', { name: /definitions & allowed tools/i }));
    const lv16Panel = document.getElementById('definitions-drawer-panel')!;
    const linkedDefBtn = within(lv16Panel).getByRole('button', {
      name: /Practice underlying proof: THEOREM 1\.10/i,
    });
    expect(linkedDefBtn).toHaveTextContent(/THEOREM 1\.10/);
    fireEvent.click(linkedDefBtn);

    expect(screen.getByText('THEOREM 1.10')).toBeInTheDocument();
    const crumb1 = screen.getByRole('navigation', { name: 'Proof drill-down breadcrumb' });
    expect(within(crumb1).getByText('Drilling down')).toBeInTheDocument();
    expect(within(crumb1).getByRole('button', { name: /Return to THEOREM 1\.16/i })).toBeInTheDocument();
    expect(within(crumb1).queryByRole('list')).not.toBeInTheDocument();

    // Level 2 drill-down via Prerequisite chip (THEOREM 1.1 shows "Base proof")
    fireEvent.click(screen.getByRole('button', { name: /definitions & allowed tools/i }));
    const lv10Panel = document.getElementById('definitions-drawer-panel')!;
    const basePrereqBtn = within(lv10Panel).getByRole('button', { name: /THEOREM 1\.1\b/i });
    expect(basePrereqBtn).toHaveTextContent('Base proof');
    expect(within(lv10Panel).getByRole('button', { name: /THEOREM 1\.7\b/i })).toHaveTextContent(
      '1 deeper',
    );
    fireEvent.click(basePrereqBtn);

    expect(within(screen.getByRole('article')).getByText('THEOREM 1.1')).toBeInTheDocument();
    const crumb2 = screen.getByRole('navigation', { name: 'Proof drill-down breadcrumb' });
    expect(within(crumb2).getByRole('button', { name: /Return to THEOREM 1\.10/i })).toBeInTheDocument();
    const trailList = within(crumb2).getByRole('list');
    expect(within(trailList).getByRole('button', { name: /Jump back to THEOREM 1\.16/i })).toBeInTheDocument();
    expect(within(trailList).getByRole('button', { name: /Jump back to THEOREM 1\.10/i })).toBeInTheDocument();
    expect(within(trailList).getByText('THEOREM 1.1')).toHaveAttribute('aria-current', 'page');

    // Bottom bar "Solved" while drilled down persists status AND pops back to THEOREM 1.10
    fireEvent.click(screen.getByRole('button', { name: 'Solved' }));
    expect(store.getSnapshot().progress['main-lv1-01']?.status).toBe('solved');
    expect(screen.getByText('THEOREM 1.10')).toBeInTheDocument();
    expect(
      within(screen.getByRole('navigation', { name: 'Proof drill-down breadcrumb' })).getByRole(
        'button',
        { name: /Return to THEOREM 1\.16/i },
      ),
    ).toBeInTheDocument();

    // Reopen definitions on 1.10 -> THEOREM 1.1 prerequisite chip now reflects Solved status
    fireEvent.click(screen.getByRole('button', { name: /definitions & allowed tools/i }));
    expect(
      within(document.getElementById('definitions-drawer-panel')!).getByRole('button', {
        name: /THEOREM 1\.1\b/i,
      }),
    ).toHaveTextContent('Solved');

    // Click Return to go back to THEOREM 1.16 -> breadcrumb disappears
    fireEvent.click(screen.getByRole('button', { name: /Return to THEOREM 1\.16/i }));
    expect(screen.getByText('THEOREM 1.16')).toBeInTheDocument();
    expect(screen.queryByRole('navigation', { name: 'Proof drill-down breadcrumb' })).not.toBeInTheDocument();

    // Drill down 2 levels again and jump directly to root ancestor via breadcrumb trail
    fireEvent.click(screen.getByRole('button', { name: /definitions & allowed tools/i }));
    fireEvent.click(screen.getByRole('button', { name: /Practice underlying proof: THEOREM 1\.10/i }));
    fireEvent.click(screen.getByRole('button', { name: /definitions & allowed tools/i }));
    fireEvent.click(screen.getByRole('button', { name: /THEOREM 1\.1\b/i }));
    fireEvent.click(screen.getByRole('button', { name: /Jump back to THEOREM 1\.16/i }));
    expect(screen.getByText('THEOREM 1.16')).toBeInTheDocument();
    expect(screen.queryByRole('navigation', { name: 'Proof drill-down breadcrumb' })).not.toBeInTheDocument();

    // Jumping via Curriculum Map clears any active drillStack
    fireEvent.click(screen.getByRole('button', { name: /definitions & allowed tools/i }));
    fireEvent.click(screen.getByRole('button', { name: /Practice underlying proof: THEOREM 1\.10/i }));
    expect(screen.getByRole('navigation', { name: 'Proof drill-down breadcrumb' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Open curriculum map and review queue' }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: /THEOREM 1\.2\b/i }));
    expect(screen.getByText('THEOREM 1.2')).toBeInTheDocument();
    expect(screen.queryByRole('navigation', { name: 'Proof drill-down breadcrumb' })).not.toBeInTheDocument();
  });

  it('invalidates drillStack on cross-tab settings-updated and state-replaced without resurrecting stale breadcrumbs', async () => {
    const store = createTestStore();
    storesToCleanup.push(store);
    await store.hydrate();

    render(<StudyScreen theorems={theorems} store={store} />);

    const drill116To110 = () => {
      fireEvent.click(screen.getByRole('button', { name: 'Open curriculum map and review queue' }));
      fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: /THEOREM 1\.16\b/i }));
      fireEvent.click(screen.getByRole('button', { name: /definitions & allowed tools/i }));
      fireEvent.click(screen.getByRole('button', { name: /Practice underlying proof: THEOREM 1\.10/i }));
      expect(within(screen.getByRole('article')).getByText('THEOREM 1.10')).toBeInTheDocument();
      expect(screen.getByRole('navigation', { name: 'Proof drill-down breadcrumb' })).toBeInTheDocument();
    };

    // 1. Cross-tab settings-updated to unrelated theorem clears breadcrumb and Solved advances forward
    drill116To110();
    act(() => {
      store.handleCrossTabMessage({
        tabId: 'other-tab',
        type: 'settings-updated',
        settings: { theme: 'light', currentTheoremId: 'main-lv1-03', wakeLockPreferred: false },
        timestamp: 1700000000010,
      });
    });
    expect(within(screen.getByRole('article')).getByText('THEOREM 1.3')).toBeInTheDocument();
    expect(screen.queryByRole('navigation', { name: 'Proof drill-down breadcrumb' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Solved' }));
    expect(within(screen.getByRole('article')).getByText('THEOREM 1.4')).toBeInTheDocument();

    // 2. Cross-tab settings-updated to parent avoids self-return AND round-trip back never resurrects breadcrumb
    drill116To110();
    act(() => {
      store.handleCrossTabMessage({
        tabId: 'other-tab',
        type: 'settings-updated',
        settings: { theme: 'light', currentTheoremId: 'main-lv1-16', wakeLockPreferred: false },
        timestamp: 1700000000020,
      });
    });
    expect(within(screen.getByRole('article')).getByText('THEOREM 1.16')).toBeInTheDocument();
    expect(screen.queryByRole('navigation', { name: 'Proof drill-down breadcrumb' })).not.toBeInTheDocument();
    act(() => {
      store.handleCrossTabMessage({
        tabId: 'other-tab',
        type: 'settings-updated',
        settings: { theme: 'light', currentTheoremId: 'main-lv1-10', wakeLockPreferred: false },
        timestamp: 1700000000030,
      });
    });
    expect(within(screen.getByRole('article')).getByText('THEOREM 1.10')).toBeInTheDocument();
    expect(screen.queryByRole('navigation', { name: 'Proof drill-down breadcrumb' })).not.toBeInTheDocument();

    // 3. Cross-tab state-replaced to a different theorem clears breadcrumb
    drill116To110();
    act(() => {
      store.handleCrossTabMessage({
        tabId: 'other-tab',
        type: 'state-replaced',
        settings: { theme: 'light', currentTheoremId: 'main-lv1-08', wakeLockPreferred: false },
        progress: {},
        timestamp: 1700000000040,
      });
    });
    expect(within(screen.getByRole('article')).getByText('THEOREM 1.8')).toBeInTheDocument();
    expect(screen.queryByRole('navigation', { name: 'Proof drill-down breadcrumb' })).not.toBeInTheDocument();

    // 4. Cross-tab state-replaced landing on the exact same theorem still clears breadcrumb
    drill116To110();
    act(() => {
      store.handleCrossTabMessage({
        tabId: 'other-tab',
        type: 'state-replaced',
        settings: { theme: 'light', currentTheoremId: 'main-lv1-10', wakeLockPreferred: false },
        progress: {},
        timestamp: 1700000000050,
      });
    });
    expect(within(screen.getByRole('article')).getByText('THEOREM 1.10')).toBeInTheDocument();
    expect(screen.queryByRole('navigation', { name: 'Proof drill-down breadcrumb' })).not.toBeInTheDocument();

    // 5. Non-navigating cross-tab progress/theme updates preserve active drill-down session
    drill116To110();
    act(() => {
      store.handleCrossTabMessage({
        tabId: 'other-tab',
        type: 'progress-updated',
        theoremId: 'main-lv1-01',
        record: { status: 'solved', maxHintTier: 0, updatedAt: 1700000000060 },
        timestamp: 1700000000060,
      });
      store.handleCrossTabMessage({
        tabId: 'other-tab',
        type: 'settings-updated',
        settings: { theme: 'dark', currentTheoremId: 'main-lv1-10', wakeLockPreferred: false },
        timestamp: 1700000000070,
      });
    });
    expect(screen.getByRole('navigation', { name: 'Proof drill-down breadcrumb' })).toBeInTheDocument();
    expect(document.documentElement.dataset.theme).toBe('dark');
  });

  it('opens canonical Axiom View and local definition view from Definitions & Allowed Tools with calm return footer', async () => {
    const store = createTestStore();
    storesToCleanup.push(store);
    await store.hydrate();

    const { container } = render(<StudyScreen theorems={theorems} axioms={axioms} store={store} />);

    // Click Even Integer on THEOREM 1.1 -> opens canonical Axiom View
    fireEvent.click(screen.getByRole('button', { name: /definitions & allowed tools/i }));
    const evenBtn = screen.getByRole('button', { name: /View bedrock definition: Even Integer/i });
    fireEvent.click(evenBtn);

    expect(screen.getByRole('heading', { name: /Even & Odd Integers/i })).toBeInTheDocument();
    expect(screen.getByText(/WHY IT'S BEDROCK/i)).toBeInTheDocument();
    expect(container.querySelectorAll('.katex-error')).toHaveLength(0);
    expect(screen.getByRole('button', { name: /Back to THEOREM 1\.1/i })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Solved' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Revisit' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'With Hints' })).not.toBeInTheDocument();

    const usedSection = screen.getByRole('region', { name: 'Theorems built on this axiom' });
    expect(within(usedSection).getByRole('button', { name: /THEOREM 1\.1\b/i })).toBeInTheDocument();

    // Return via calm bottom bar button
    fireEvent.click(screen.getByRole('button', { name: /Back to THEOREM 1\.1/i }));
    expect(within(screen.getByRole('article')).getByText('THEOREM 1.1')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Solved' })).toBeInTheDocument();

    // Jump to THEOREM 1.8 and open a local bedrock definition (Zero-Product Property)
    fireEvent.click(screen.getByRole('button', { name: 'Open curriculum map and review queue' }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: /THEOREM 1\.8\b/i }));
    fireEvent.click(screen.getByRole('button', { name: /definitions & allowed tools/i }));
    fireEvent.click(screen.getByRole('button', { name: /View bedrock definition: Zero-Product Property/i }));

    expect(screen.getByText(/BEDROCK DEFINITION · THEOREM 1\.8/i)).toBeInTheDocument();
    expect(screen.getByText(/WHY IT'S BEDROCK/i)).toBeInTheDocument();
    expect(screen.getByText(/introduced locally for THEOREM 1\.8/i)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Solved' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Back to THEOREM 1\.8/i }));
    expect(within(screen.getByRole('article')).getByText('THEOREM 1.8')).toBeInTheDocument();
  });

  it('supports multi-level drill-down to an axiom, Axioms drawer tab browsing, jumping to dependent theorem, and cross-tab invalidation', async () => {
    const store = createTestStore();
    storesToCleanup.push(store);
    await store.hydrate();

    render(<StudyScreen theorems={theorems} axioms={axioms} store={store} />);

    // Multi-level trail: THEOREM 1.16 -> THEOREM 1.10 -> Congruence Modulo m
    fireEvent.click(screen.getByRole('button', { name: 'Open curriculum map and review queue' }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: /THEOREM 1\.16\b/i }));
    fireEvent.click(screen.getByRole('button', { name: /definitions & allowed tools/i }));
    fireEvent.click(screen.getByRole('button', { name: /Practice underlying proof: THEOREM 1\.10/i }));
    fireEvent.click(screen.getByRole('button', { name: /definitions & allowed tools/i }));
    fireEvent.click(screen.getByRole('button', { name: /View bedrock definition: Congruence Modulo/i }));

    const axiomCrumb = screen.getByRole('navigation', { name: 'Axiom drill-down breadcrumb' });
    const trail = within(axiomCrumb).getByRole('list');
    expect(within(trail).getByRole('button', { name: /Jump back to THEOREM 1\.16/i })).toBeInTheDocument();
    expect(within(trail).getByRole('button', { name: /Jump back to THEOREM 1\.10/i })).toBeInTheDocument();
    fireEvent.click(within(trail).getByRole('button', { name: /Jump back to THEOREM 1\.16/i }));
    expect(within(screen.getByRole('article')).getByText('THEOREM 1.16')).toBeInTheDocument();

    // Open Curriculum Drawer -> Axioms (60) tab -> all 5 categories rendered -> select Completeness Axiom
    fireEvent.click(screen.getByRole('button', { name: 'Open curriculum map and review queue' }));
    const dialog = screen.getByRole('dialog');
    fireEvent.click(within(dialog).getByRole('tab', { name: /Axioms \(60\)/i }));
    expect(within(dialog).getByText('Logic & Proof Rules')).toBeInTheDocument();
    expect(within(dialog).getByText('Integers & Arithmetic')).toBeInTheDocument();
    expect(within(dialog).getByText('Sets, Functions & Relations')).toBeInTheDocument();
    expect(within(dialog).getByText('Real Analysis & Ordered Field')).toBeInTheDocument();
    expect(within(dialog).getByText('Algebra, Metric & Topology')).toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole('button', { name: /Least Upper Bound Axiom \(Completeness\)/i }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: /Least Upper Bound Axiom \(Completeness\)/i })).toBeInTheDocument();
    const browseCrumb = screen.getByRole('navigation', { name: 'Axiom drill-down breadcrumb' });
    const browseFooter = screen.getByRole('navigation', { name: 'Axiom navigation controls' });
    expect(within(browseCrumb).getByRole('button', { name: /Return to THEOREM 1\.16/i })).toBeInTheDocument();
    expect(within(browseFooter).getByRole('button', { name: /Return to THEOREM 1\.16/i })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Solved' })).not.toBeInTheDocument();

    // Non-navigating cross-tab progress update keeps Axiom View open & live-updates theorem chip status
    act(() => {
      store.handleCrossTabMessage({
        tabId: 'other-tab',
        type: 'progress-updated',
        theoremId: 'main-lv3-17',
        record: { status: 'solved', maxHintTier: 0, updatedAt: 1700000000090 },
        timestamp: 1700000000090,
      });
    });
    const usedRegion = screen.getByRole('region', { name: 'Theorems built on this axiom' });
    const lv317Chip = within(usedRegion).getByRole('button', { name: /THEOREM 3\.17\b/i });
    expect(lv317Chip).toHaveTextContent('Solved');

    // Clicking dependent theorem jumps directly there and closes Axiom View
    fireEvent.click(lv317Chip);
    expect(within(screen.getByRole('article')).getByText('THEOREM 3.17')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Solved' })).toBeInTheDocument();

    // Cross-tab navigation clears active Axiom View cleanly
    fireEvent.click(screen.getByRole('button', { name: 'Open curriculum map and review queue' }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: /Even & Odd Integers/i }));
    expect(screen.getByRole('heading', { name: /Even & Odd Integers/i })).toBeInTheDocument();

    act(() => {
      store.handleCrossTabMessage({
        tabId: 'other-tab',
        type: 'settings-updated',
        settings: { theme: 'light', currentTheoremId: 'main-lv1-05', wakeLockPreferred: false },
        timestamp: 1700000000100,
      });
    });
    expect(within(screen.getByRole('article')).getByText('THEOREM 1.5')).toBeInTheDocument();
    expect(screen.queryByRole('navigation', { name: 'Axiom drill-down breadcrumb' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Solved' })).toBeInTheDocument();
  });

  it('pushes history entries on navigation, skips closed drawer on Back, and restores views on popstate', async () => {
    const startPathname = window.location.pathname;
    window.history.replaceState(null, '');
    const pushSpy = vi.spyOn(window.history, 'pushState');
    const replaceSpy = vi.spyOn(window.history, 'replaceState');

    const store = createTestStore();
    storesToCleanup.push(store);
    await store.hydrate();

    render(<StudyScreen theorems={theorems} axioms={axioms} store={store} />);

    // Initial hydrated load records base entry via replaceState without pushing or changing pathname
    expect(replaceSpy).toHaveBeenCalledTimes(1);
    expect(pushSpy).toHaveBeenCalledTimes(0);
    expect(window.location.pathname).toBe(startPathname);
    const s101 = parseHistoryState(window.history.state);
    expect(s101).toEqual(createHistoryState({ theoremId: 'main-lv1-01' }));

    // 1. Open Curriculum Drawer -> pushState; popstate back closes drawer
    fireEvent.click(screen.getByRole('button', { name: 'Open curriculum map and review queue' }));
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(pushSpy).toHaveBeenCalledTimes(1);
    const sDrawer = parseHistoryState(window.history.state);
    expect(sDrawer).toEqual(createHistoryState({ theoremId: 'main-lv1-01', drawerOpen: true }));

    act(() => {
      window.dispatchEvent(new PopStateEvent('popstate', { state: s101 }));
    });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(within(screen.getByRole('article')).getByText('THEOREM 1.1')).toBeInTheDocument();

    // 2. Drill into Even Integer (AxiomView) -> pushState; popstate back restores THEOREM 1.1
    fireEvent.click(screen.getByRole('button', { name: /definitions & allowed tools/i }));
    fireEvent.click(screen.getByRole('button', { name: /View bedrock definition: Even Integer/i }));
    expect(screen.getByRole('heading', { name: /Even & Odd Integers/i })).toBeInTheDocument();
    const sEven = parseHistoryState(window.history.state);
    expect(sEven).toEqual(
      createHistoryState({
        theoremId: 'main-lv1-01',
        axiom: { kind: 'axiom', axiomId: 'axiom-even-odd', mode: 'drilldown' },
      }),
    );

    act(() => {
      window.dispatchEvent(new PopStateEvent('popstate', { state: s101 }));
    });
    expect(within(screen.getByRole('article')).getByText('THEOREM 1.1')).toBeInTheDocument();
    expect(screen.queryByText(/WHY IT'S BEDROCK/i)).not.toBeInTheDocument();

    // 3. Open Drawer -> jump to THEOREM 4.10 replaces drawer entry so Back returns directly to 1.1
    const pushCountBeforeJump = pushSpy.mock.calls.length;
    const replaceCountBeforeJump = replaceSpy.mock.calls.length;
    fireEvent.click(screen.getByRole('button', { name: 'Open curriculum map and review queue' }));
    expect(pushSpy.mock.calls.length).toBe(pushCountBeforeJump + 1);
    const drawerDialog = screen.getByRole('dialog');
    fireEvent.click(within(drawerDialog).getByRole('button', { name: /Calculus II/i }));
    fireEvent.click(within(drawerDialog).getByRole('button', { name: /THEOREM 4\.10\b/i }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(within(screen.getByRole('article')).getByText('THEOREM 4.10')).toBeInTheDocument();
    expect(replaceSpy.mock.calls.length).toBe(replaceCountBeforeJump + 1);
    expect(pushSpy.mock.calls.length).toBe(pushCountBeforeJump + 1);
    expect(parseHistoryState(window.history.state)).toEqual(
      createHistoryState({ theoremId: 'main-lv4-10' }),
    );

    act(() => {
      window.dispatchEvent(new PopStateEvent('popstate', { state: s101 }));
    });
    expect(within(screen.getByRole('article')).getByText('THEOREM 1.1')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    // 4. Multi-level drill-down (1.16 -> 1.10 -> 1.1) -> popstate back twice restores 1.10 then 1.16
    fireEvent.click(screen.getByRole('button', { name: 'Open curriculum map and review queue' }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: /THEOREM 1\.16\b/i }));
    const s116 = parseHistoryState(window.history.state);
    expect(s116).toEqual(createHistoryState({ theoremId: 'main-lv1-16' }));

    fireEvent.click(screen.getByRole('button', { name: /definitions & allowed tools/i }));
    fireEvent.click(screen.getByRole('button', { name: /Practice underlying proof: THEOREM 1\.10/i }));
    const s110 = parseHistoryState(window.history.state);
    expect(s110).toEqual(
      createHistoryState({ theoremId: 'main-lv1-10', drillStack: ['main-lv1-16'] }),
    );

    fireEvent.click(screen.getByRole('button', { name: /definitions & allowed tools/i }));
    fireEvent.click(
      within(document.getElementById('definitions-drawer-panel')!).getByRole('button', {
        name: /THEOREM 1\.1\b/i,
      }),
    );
    expect(within(screen.getByRole('article')).getByText('THEOREM 1.1')).toBeInTheDocument();
    expect(parseHistoryState(window.history.state)).toEqual(
      createHistoryState({ theoremId: 'main-lv1-01', drillStack: ['main-lv1-16', 'main-lv1-10'] }),
    );

    act(() => {
      window.dispatchEvent(new PopStateEvent('popstate', { state: s110 }));
    });
    expect(within(screen.getByRole('article')).getByText('THEOREM 1.10')).toBeInTheDocument();
    expect(
      within(screen.getByRole('navigation', { name: 'Proof drill-down breadcrumb' })).getByRole(
        'button',
        { name: /Return to THEOREM 1\.16/i },
      ),
    ).toBeInTheDocument();

    act(() => {
      window.dispatchEvent(new PopStateEvent('popstate', { state: s116 }));
    });
    expect(within(screen.getByRole('article')).getByText('THEOREM 1.16')).toBeInTheDocument();
    expect(screen.queryByRole('navigation', { name: 'Proof drill-down breadcrumb' })).not.toBeInTheDocument();

    // 5. Bottom-bar outcome advance pushes next theorem; Back returns while keeping Solved status
    fireEvent.click(screen.getByRole('button', { name: 'Solved' }));
    expect(within(screen.getByRole('article')).getByText('THEOREM 1.17')).toBeInTheDocument();
    act(() => {
      window.dispatchEvent(new PopStateEvent('popstate', { state: s116 }));
    });
    expect(within(screen.getByRole('article')).getByText('THEOREM 1.16')).toBeInTheDocument();
    expect(within(screen.getByRole('article')).getByText('Solved')).toBeInTheDocument();

    // 6. Drawer browse axiom -> dependent theorem jump pushes state so Back returns to Axiom
    fireEvent.click(screen.getByRole('button', { name: 'Open curriculum map and review queue' }));
    const axiomDialog = screen.getByRole('dialog');
    fireEvent.click(within(axiomDialog).getByRole('tab', { name: /Axioms \(60\)/i }));
    fireEvent.click(within(axiomDialog).getByRole('button', { name: /Least Upper Bound Axiom \(Completeness\)/i }));
    const sCompleteness = parseHistoryState(window.history.state);
    expect(sCompleteness).toEqual(
      createHistoryState({
        theoremId: 'main-lv1-16',
        axiom: { kind: 'axiom', axiomId: 'axiom-completeness-lub', mode: 'browse' },
      }),
    );

    const usedRegion = screen.getByRole('region', { name: 'Theorems built on this axiom' });
    fireEvent.click(within(usedRegion).getByRole('button', { name: /THEOREM 3\.17\b/i }));
    expect(within(screen.getByRole('article')).getByText('THEOREM 3.17')).toBeInTheDocument();

    act(() => {
      window.dispatchEvent(new PopStateEvent('popstate', { state: sCompleteness }));
    });
    expect(screen.getByRole('heading', { name: /Least Upper Bound Axiom \(Completeness\)/i })).toBeInTheDocument();

    // 7. Corrupt / null / missing-ID popstate events fail closed without throwing
    expect(() => {
      act(() => {
        window.dispatchEvent(new PopStateEvent('popstate', { state: null }));
        window.dispatchEvent(new PopStateEvent('popstate', { state: { bogus: 'data' } }));
        window.dispatchEvent(
          new PopStateEvent('popstate', {
            state: createHistoryState({
              theoremId: 'nonexistent-theorem',
              axiom: { kind: 'axiom', axiomId: 'nonexistent-axiom', mode: 'browse' },
            }),
          }),
        );
      });
    }).not.toThrow();
    expect(within(screen.getByRole('article')).getByText('THEOREM 1.16')).toBeInTheDocument();

    // 8. Cross-tab navigation uses replaceState (never pushState)
    const pushesBeforeSync = pushSpy.mock.calls.length;
    const replacesBeforeSync = replaceSpy.mock.calls.length;
    act(() => {
      store.handleCrossTabMessage({
        tabId: 'other-tab',
        type: 'settings-updated',
        settings: { theme: 'light', currentTheoremId: 'main-lv1-05', wakeLockPreferred: false },
        timestamp: 1700000000200,
      });
    });
    expect(within(screen.getByRole('article')).getByText('THEOREM 1.5')).toBeInTheDocument();
    expect(pushSpy.mock.calls.length).toBe(pushesBeforeSync);
    expect(replaceSpy.mock.calls.length).toBe(replacesBeforeSync + 1);
    expect(window.location.pathname).toBe(startPathname);
  });

  it('keeps in-app Close, Escape, Back, and multi-level breadcrumb jumps synchronous and synced with history.back / history.go', async () => {
    window.history.replaceState(null, '');
    const backSpy = vi.spyOn(window.history, 'back');
    const goSpy = vi.spyOn(window.history, 'go');

    const waitForNextPopState = () =>
      new Promise<void>((resolve) => {
        window.addEventListener('popstate', () => resolve(), { once: true });
      });

    const store = createTestStore();
    storesToCleanup.push(store);
    await store.hydrate();

    render(<StudyScreen theorems={theorems} axioms={axioms} store={store} />);

    // Open and close drawer via Close button -> synchronous UI close + history.back()
    fireEvent.click(screen.getByRole('button', { name: 'Open curriculum map and review queue' }));
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    const closePop = waitForNextPopState();
    fireEvent.click(screen.getByRole('button', { name: 'Close curriculum drawer' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(backSpy).toHaveBeenCalledTimes(1);
    await act(async () => {
      await closePop;
    });
    expect(within(screen.getByRole('article')).getByText('THEOREM 1.1')).toBeInTheDocument();

    // Open and close drawer via Escape -> synchronous close + history.back()
    fireEvent.click(screen.getByRole('button', { name: 'Open curriculum map and review queue' }));
    const escapePop = waitForNextPopState();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(backSpy).toHaveBeenCalledTimes(2);
    await act(async () => {
      await escapePop;
    });

    // Local definition drill-down -> in-app Back calls history.back() and restores UI synchronously
    fireEvent.click(screen.getByRole('button', { name: 'Open curriculum map and review queue' }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: /THEOREM 1\.8\b/i }));
    fireEvent.click(screen.getByRole('button', { name: /definitions & allowed tools/i }));
    fireEvent.click(screen.getByRole('button', { name: /View bedrock definition: Zero-Product Property/i }));
    expect(screen.getByText(/BEDROCK DEFINITION · THEOREM 1\.8/i)).toBeInTheDocument();

    const localPop = waitForNextPopState();
    fireEvent.click(screen.getByRole('button', { name: /Back to THEOREM 1\.8/i }));
    expect(within(screen.getByRole('article')).getByText('THEOREM 1.8')).toBeInTheDocument();
    expect(backSpy).toHaveBeenCalledTimes(3);
    await act(async () => {
      await localPop;
    });
    expect(within(screen.getByRole('article')).getByText('THEOREM 1.8')).toBeInTheDocument();

    // Multi-level breadcrumb jump from AxiomView (1.16 -> 1.10 -> Congruence -> jump to 1.16) uses history.go(-2)
    fireEvent.click(screen.getByRole('button', { name: 'Open curriculum map and review queue' }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: /THEOREM 1\.16\b/i }));
    fireEvent.click(screen.getByRole('button', { name: /definitions & allowed tools/i }));
    fireEvent.click(screen.getByRole('button', { name: /Practice underlying proof: THEOREM 1\.10/i }));
    fireEvent.click(screen.getByRole('button', { name: /definitions & allowed tools/i }));
    fireEvent.click(screen.getByRole('button', { name: /View bedrock definition: Congruence Modulo/i }));

    const axiomCrumb = screen.getByRole('navigation', { name: 'Axiom drill-down breadcrumb' });
    const multiPop = waitForNextPopState();
    fireEvent.click(within(axiomCrumb).getByRole('button', { name: /Jump back to THEOREM 1\.16/i }));
    expect(within(screen.getByRole('article')).getByText('THEOREM 1.16')).toBeInTheDocument();
    expect(goSpy).toHaveBeenCalledWith(-2);
    await act(async () => {
      await multiPop;
    });
    expect(within(screen.getByRole('article')).getByText('THEOREM 1.16')).toBeInTheDocument();
    expect(screen.queryByRole('navigation', { name: 'Proof drill-down breadcrumb' })).not.toBeInTheDocument();
  });

  it('opens full-page Bedrocks & Axioms view from drawer, filters by category via replaceState, drills into AxiomView, handles Back/Forward and in-app returns, and clears on cross-tab sync', async () => {
    const startPathname = window.location.pathname;
    window.history.replaceState(null, '');
    const pushSpy = vi.spyOn(window.history, 'pushState');
    const replaceSpy = vi.spyOn(window.history, 'replaceState');
    const backSpy = vi.spyOn(window.history, 'back');

    const waitForNextPopState = () =>
      new Promise<void>((resolve) => {
        window.addEventListener('popstate', () => resolve(), { once: true });
      });

    const store = createTestStore();
    storesToCleanup.push(store);
    await store.hydrate();

    const { container } = render(<StudyScreen theorems={theorems} axioms={axioms} store={store} />);
    const s101 = parseHistoryState(window.history.state);
    expect(s101).toEqual(createHistoryState({ theoremId: 'main-lv1-01' }));

    // 1. Open Curriculum Drawer -> Axioms (60) -> Browse All Bedrocks & Axioms (replaces drawer entry)
    fireEvent.click(screen.getByRole('button', { name: 'Open curriculum map and review queue' }));
    const drawerDialog = screen.getByRole('dialog');
    fireEvent.click(within(drawerDialog).getByRole('tab', { name: /Axioms \(60\)/i }));
    const pushesBeforeOpen = pushSpy.mock.calls.length;
    const replacesBeforeOpen = replaceSpy.mock.calls.length;
    fireEvent.click(within(drawerDialog).getByRole('button', { name: 'Browse All Bedrocks & Axioms' }));

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(pushSpy.mock.calls.length).toBe(pushesBeforeOpen);
    expect(replaceSpy.mock.calls.length).toBe(replacesBeforeOpen + 1);
    expect(parseHistoryState(window.history.state)).toEqual(
      createHistoryState({ theoremId: 'main-lv1-01', bedrocksCategory: 'all' }),
    );

    // Renders textbook appendix header, all 6 filter pills with exact counts, all 5 categories, 60 cards, and calm return footer
    expect(screen.getByRole('heading', { level: 1, name: 'Bedrocks & Axioms' })).toBeInTheDocument();
    expect(screen.getByText('60 foundational axioms & definitions across 5 domains')).toBeInTheDocument();
    const filterGroup = screen.getByRole('group', { name: 'Filter bedrocks by category' });
    expect(within(filterGroup).getByRole('button', { name: 'All (60)' })).toHaveAttribute('aria-pressed', 'true');
    expect(within(filterGroup).getByRole('button', { name: 'Logic (8)' })).toHaveAttribute('aria-pressed', 'false');
    expect(within(filterGroup).getByRole('button', { name: 'Integers (12)' })).toHaveAttribute('aria-pressed', 'false');
    expect(within(filterGroup).getByRole('button', { name: 'Sets (5)' })).toHaveAttribute('aria-pressed', 'false');
    expect(within(filterGroup).getByRole('button', { name: 'Analysis (17)' })).toHaveAttribute('aria-pressed', 'false');
    expect(within(filterGroup).getByRole('button', { name: 'Structures (18)' })).toHaveAttribute('aria-pressed', 'false');

    expect(screen.getByRole('heading', { level: 2, name: 'Logic & Proof Rules' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 2, name: 'Integers & Arithmetic' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 2, name: 'Sets, Functions & Relations' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 2, name: 'Real Analysis & Ordered Field' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 2, name: 'Algebra, Metric & Topology' })).toBeInTheDocument();
    expect(screen.getAllByRole('article')).toHaveLength(60);
    expect(container.querySelectorAll('.katex').length).toBeGreaterThan(60);
    expect(container.querySelectorAll('.katex-error')).toHaveLength(0);

    // Calm footer replaces Revisit | With Hints | Solved bar
    expect(screen.queryByRole('button', { name: 'Solved' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Revisit' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'With Hints' })).not.toBeInTheDocument();
    const bedrocksFooter = screen.getByRole('navigation', { name: 'Bedrocks reference navigation controls' });
    expect(within(bedrocksFooter).getByRole('button', { name: 'Return to THEOREM 1.1' })).toBeInTheDocument();

    // 2. Filter by Integers (12) -> uses replaceState (no extra Back step pushed)
    const pushesBeforeFilter = pushSpy.mock.calls.length;
    const replacesBeforeFilter = replaceSpy.mock.calls.length;
    fireEvent.click(within(filterGroup).getByRole('button', { name: 'Integers (12)' }));
    expect(pushSpy.mock.calls.length).toBe(pushesBeforeFilter);
    expect(replaceSpy.mock.calls.length).toBe(replacesBeforeFilter + 1);
    const sIntegers = parseHistoryState(window.history.state);
    expect(sIntegers).toEqual(
      createHistoryState({ theoremId: 'main-lv1-01', bedrocksCategory: 'integers' }),
    );
    expect(within(filterGroup).getByRole('button', { name: 'Integers (12)' })).toHaveAttribute('aria-pressed', 'true');
    expect(within(filterGroup).getByRole('button', { name: 'All (60)' })).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getAllByRole('article')).toHaveLength(12);
    expect(screen.queryByRole('heading', { level: 2, name: 'Logic & Proof Rules' })).not.toBeInTheDocument();

    // Opening and closing Drawer from BedrocksView preserves the Integers filter
    fireEvent.click(screen.getByRole('button', { name: 'Open curriculum map and review queue' }));
    expect(parseHistoryState(window.history.state)).toEqual(
      createHistoryState({ theoremId: 'main-lv1-01', bedrocksCategory: 'integers', drawerOpen: true }),
    );
    const drawerPop = waitForNextPopState();
    fireEvent.click(screen.getByRole('button', { name: 'Close curriculum drawer' }));
    await act(async () => {
      await drawerPop;
    });
    expect(screen.getByRole('heading', { level: 1, name: 'Bedrocks & Axioms' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Integers (12)' })).toHaveAttribute('aria-pressed', 'true');

    // 3. Click Even & Odd Integers -> pushes AxiomView with bedrocksCategory='integers'
    const pushesBeforeAxiom = pushSpy.mock.calls.length;
    fireEvent.click(screen.getByRole('button', { name: /Used in \d+ theorems?: Even & Odd Integers/i }));
    expect(pushSpy.mock.calls.length).toBe(pushesBeforeAxiom + 1);
    const sEvenFromBedrocks = parseHistoryState(window.history.state);
    expect(sEvenFromBedrocks).toEqual(
      createHistoryState({
        theoremId: 'main-lv1-01',
        axiom: { kind: 'axiom', axiomId: 'axiom-even-odd', mode: 'browse' },
        bedrocksCategory: 'integers',
      }),
    );
    expect(screen.getByRole('heading', { level: 1, name: /Even & Odd Integers/i })).toBeInTheDocument();
    expect(within(screen.getByRole('navigation', { name: 'Axiom drill-down breadcrumb' })).getByRole('button', { name: 'Back to Bedrocks & Axioms' })).toBeInTheDocument();
    expect(within(screen.getByRole('navigation', { name: 'Axiom navigation controls' })).getByRole('button', { name: 'Back to Bedrocks & Axioms' })).toBeInTheDocument();

    // 4. popstate (Back) -> returns to BedrocksView with Integers filter intact; Forward restores AxiomView with Back to Bedrocks & Axioms
    act(() => {
      window.dispatchEvent(new PopStateEvent('popstate', { state: sIntegers }));
    });
    expect(screen.getByRole('heading', { level: 1, name: 'Bedrocks & Axioms' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Integers (12)' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getAllByRole('article')).toHaveLength(12);

    act(() => {
      window.dispatchEvent(new PopStateEvent('popstate', { state: sEvenFromBedrocks }));
    });
    expect(screen.getByRole('heading', { level: 1, name: /Even & Odd Integers/i })).toBeInTheDocument();
    expect(within(screen.getByRole('navigation', { name: 'Axiom navigation controls' })).getByRole('button', { name: 'Back to Bedrocks & Axioms' })).toBeInTheDocument();

    // Back twice -> BedrocksView (Integers) -> active Study theorem (skipping closed drawer)
    act(() => {
      window.dispatchEvent(new PopStateEvent('popstate', { state: sIntegers }));
    });
    expect(screen.getByRole('heading', { level: 1, name: 'Bedrocks & Axioms' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Integers (12)' })).toHaveAttribute('aria-pressed', 'true');

    act(() => {
      window.dispatchEvent(new PopStateEvent('popstate', { state: s101 }));
    });
    expect(within(screen.getByRole('article')).getByText('THEOREM 1.1')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Solved' })).toBeInTheDocument();

    // 5. In-app Back to Bedrocks & Axioms button calls history.back() and restores filtered view
    fireEvent.click(screen.getByRole('button', { name: 'Open curriculum map and review queue' }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Browse All Bedrocks & Axioms' }));
    fireEvent.click(screen.getByRole('button', { name: 'Integers (12)' }));
    fireEvent.click(screen.getByRole('button', { name: /Used in \d+ theorems?: Even & Odd Integers/i }));
    const backsBeforeInApp = backSpy.mock.calls.length;
    const inAppAxiomPop = waitForNextPopState();
    fireEvent.click(
      within(screen.getByRole('navigation', { name: 'Axiom drill-down breadcrumb' })).getByRole(
        'button',
        { name: 'Back to Bedrocks & Axioms' },
      ),
    );
    expect(screen.getByRole('heading', { level: 1, name: 'Bedrocks & Axioms' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Integers (12)' })).toHaveAttribute('aria-pressed', 'true');
    expect(backSpy.mock.calls.length).toBe(backsBeforeInApp + 1);
    await act(async () => {
      await inAppAxiomPop;
    });

    // Non-navigating cross-tab progress update preserves BedrocksView
    act(() => {
      store.handleCrossTabMessage({
        tabId: 'other-tab',
        type: 'progress-updated',
        theoremId: 'main-lv1-01',
        record: { status: 'solved', maxHintTier: 0, updatedAt: 1700000000300 },
        timestamp: 1700000000300,
      });
    });
    expect(screen.getByRole('heading', { level: 1, name: 'Bedrocks & Axioms' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Integers (12)' })).toHaveAttribute('aria-pressed', 'true');

    // Cross-tab navigation clears BedrocksView via replaceState
    const pushesBeforeSync = pushSpy.mock.calls.length;
    const replacesBeforeSync = replaceSpy.mock.calls.length;
    act(() => {
      store.handleCrossTabMessage({
        tabId: 'other-tab',
        type: 'settings-updated',
        settings: { theme: 'light', currentTheoremId: 'main-lv1-05', wakeLockPreferred: false },
        timestamp: 1700000000310,
      });
    });
    expect(within(screen.getByRole('article')).getByText('THEOREM 1.5')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { level: 1, name: 'Bedrocks & Axioms' })).not.toBeInTheDocument();
    expect(pushSpy.mock.calls.length).toBe(pushesBeforeSync);
    expect(replaceSpy.mock.calls.length).toBe(replacesBeforeSync + 1);
    expect(parseHistoryState(window.history.state)).toEqual(
      createHistoryState({ theoremId: 'main-lv1-05', bedrocksCategory: null }),
    );
    expect(window.location.pathname).toBe(startPathname);

    // Cross-tab state-replaced (backup import) also clears BedrocksView cleanly
    fireEvent.click(screen.getByRole('button', { name: 'Open curriculum map and review queue' }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Browse All Bedrocks & Axioms' }));
    expect(screen.getByRole('heading', { level: 1, name: 'Bedrocks & Axioms' })).toBeInTheDocument();
    act(() => {
      store.handleCrossTabMessage({
        tabId: 'other-tab',
        type: 'state-replaced',
        settings: { theme: 'light', currentTheoremId: 'main-lv1-05', wakeLockPreferred: false },
        progress: {},
        timestamp: 1700000000320,
      });
    });
    expect(within(screen.getByRole('article')).getByText('THEOREM 1.5')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { level: 1, name: 'Bedrocks & Axioms' })).not.toBeInTheDocument();
  }, 20_000);

  it('re-opening Browse All Bedrocks & Axioms from filtered BedrocksView or nested AxiomView leaves zero phantom history entries', async () => {
    window.history.replaceState(null, '');
    const backSpy = vi.spyOn(window.history, 'back');
    const goSpy = vi.spyOn(window.history, 'go');

    const waitForNextPopState = () =>
      new Promise<void>((resolve) => {
        window.addEventListener('popstate', () => resolve(), { once: true });
      });

    const store = createTestStore();
    storesToCleanup.push(store);
    await store.hydrate();

    render(<StudyScreen theorems={theorems} axioms={axioms} store={store} />);

    // Establish base entry (1.1) -> advance to 1.2 so Back from 1.2 unambiguously proves zero phantom entries
    fireEvent.click(screen.getByRole('button', { name: 'Solved' }));
    expect(within(screen.getByRole('article')).getByText('THEOREM 1.2')).toBeInTheDocument();
    const s102 = createHistoryState({ theoremId: 'main-lv1-02' });

    // Repro 1: Study 1.2 -> Drawer -> Axioms (60) -> Browse All -> Integers (12) -> Drawer -> Browse All -> Return to 1.2 -> Back must land on 1.1
    fireEvent.click(screen.getByRole('button', { name: 'Open curriculum map and review queue' }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('tab', { name: /Axioms \(60\)/i }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Browse All Bedrocks & Axioms' }));
    fireEvent.click(screen.getByRole('button', { name: 'Integers (12)' }));
    fireEvent.click(screen.getByRole('button', { name: 'Open curriculum map and review queue' }));

    const backsBeforeRepro1 = backSpy.mock.calls.length;
    const repro1Pop = waitForNextPopState();
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Browse All Bedrocks & Axioms' }));
    expect(screen.getByRole('button', { name: 'All (60)' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getAllByRole('article')).toHaveLength(60);
    expect(backSpy.mock.calls.length).toBe(backsBeforeRepro1 + 1);
    await act(async () => {
      await repro1Pop;
    });
    expect(parseHistoryState(window.history.state)).toEqual(
      createHistoryState({ theoremId: 'main-lv1-02', bedrocksCategory: 'all' }),
    );

    const returnPop1 = waitForNextPopState();
    fireEvent.click(
      within(screen.getByRole('navigation', { name: 'Bedrocks reference navigation controls' })).getByRole(
        'button',
        { name: 'Return to THEOREM 1.2' },
      ),
    );
    await act(async () => {
      await returnPop1;
    });
    expect(within(screen.getByRole('article')).getByText('THEOREM 1.2')).toBeInTheDocument();
    expect(parseHistoryState(window.history.state)).toEqual(s102);

    const backAfterRepro1 = waitForNextPopState();
    act(() => {
      window.history.back();
    });
    await act(async () => {
      await backAfterRepro1;
    });
    expect(within(screen.getByRole('article')).getByText('THEOREM 1.1')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { level: 1, name: 'Bedrocks & Axioms' })).not.toBeInTheDocument();

    // Advance back to 1.2 for Repro 2
    fireEvent.click(screen.getByRole('button', { name: 'Solved' }));
    expect(within(screen.getByRole('article')).getByText('THEOREM 1.2')).toBeInTheDocument();

    // Repro 2: Study 1.2 -> Drawer -> Browse All -> Integers (12) -> Even & Odd Integers -> Drawer -> Browse All -> Return to 1.2 -> Back must land on 1.1
    fireEvent.click(screen.getByRole('button', { name: 'Open curriculum map and review queue' }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Browse All Bedrocks & Axioms' }));
    fireEvent.click(screen.getByRole('button', { name: 'Integers (12)' }));
    fireEvent.click(screen.getByRole('button', { name: /Used in \d+ theorems?: Even & Odd Integers/i }));
    fireEvent.click(screen.getByRole('button', { name: 'Open curriculum map and review queue' }));

    const gosBeforeRepro2 = goSpy.mock.calls.length;
    const repro2Pop = waitForNextPopState();
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Browse All Bedrocks & Axioms' }));
    expect(screen.getByRole('heading', { level: 1, name: 'Bedrocks & Axioms' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'All (60)' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getAllByRole('article')).toHaveLength(60);
    expect(goSpy.mock.calls.length).toBe(gosBeforeRepro2 + 1);
    expect(goSpy).toHaveBeenLastCalledWith(-2);
    await act(async () => {
      await repro2Pop;
    });
    expect(parseHistoryState(window.history.state)).toEqual(
      createHistoryState({ theoremId: 'main-lv1-02', bedrocksCategory: 'all' }),
    );

    const returnPop2 = waitForNextPopState();
    fireEvent.click(
      within(screen.getByRole('navigation', { name: 'Bedrocks reference navigation controls' })).getByRole(
        'button',
        { name: 'Return to THEOREM 1.2' },
      ),
    );
    await act(async () => {
      await returnPop2;
    });
    expect(within(screen.getByRole('article')).getByText('THEOREM 1.2')).toBeInTheDocument();
    expect(parseHistoryState(window.history.state)).toEqual(s102);

    const backAfterRepro2 = waitForNextPopState();
    act(() => {
      window.history.back();
    });
    await act(async () => {
      await backAfterRepro2;
    });
    expect(within(screen.getByRole('article')).getByText('THEOREM 1.1')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { level: 1, name: 'Bedrocks & Axioms' })).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { level: 1, name: /Even & Odd Integers/i })).not.toBeInTheDocument();
  }, 20_000);

  it('enforces zero horizontal scroll rules/classes across src/ and wraps drill-down breadcrumbs cleanly', async () => {
    const srcRoot = path.resolve(process.cwd(), 'src');
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (/\.(ts|tsx|css)$/.test(entry.name)) files.push(full);
      }
    };
    walk(srcRoot);
    expect(files.length).toBeGreaterThan(0);

    const forbidden =
      /overflow-x-auto|overflow-x-scroll|overflow-x\s*:\s*(auto|scroll)|\boverflow-(auto|scroll)\b|\boverflow\s*:\s*(auto|scroll)/i;
    const violations: string[] = [];
    for (const file of files) {
      const text = fs.readFileSync(file, 'utf8');
      if (forbidden.test(text)) {
        violations.push(path.relative(process.cwd(), file));
      }
    }
    expect(violations).toEqual([]);

    const css = fs.readFileSync(path.join(srcRoot, 'index.css'), 'utf8');
    expect(css).toMatch(/\.math-prose\s+\.katex-display\s*\{[^}]*overflow-x\s*:\s*(clip|hidden)/s);
    expect(css).toMatch(
      /\.math-prose\s+\.katex-display\s*>\s*\.katex\s*\{[^}]*display\s*:\s*inline-block[^}]*transition\s*:\s*none\s*!important/s,
    );
    expect(css).toMatch(
      /@media\s*\(prefers-reduced-motion:\s*reduce\)[\s\S]*animation-duration\s*:\s*0s\s*!important[\s\S]*transition-duration\s*:\s*0s\s*!important/,
    );

    const drawerSrc = fs.readFileSync(path.join(srcRoot, 'components', 'CurriculumDrawer.tsx'), 'utf8');
    expect(drawerSrc).toContain('overflow-x-hidden overflow-y-auto');

    // Verify StudyScreen and AxiomView multi-level drill-down breadcrumbs use flex-wrap
    const store = createTestStore();
    storesToCleanup.push(store);
    await store.hydrate();
    render(<StudyScreen theorems={theorems} axioms={axioms} store={store} />);

    fireEvent.click(screen.getByRole('button', { name: 'Open curriculum map and review queue' }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: /THEOREM 1\.16\b/i }));
    fireEvent.click(screen.getByRole('button', { name: /definitions & allowed tools/i }));
    fireEvent.click(screen.getByRole('button', { name: /Practice underlying proof: THEOREM 1\.10/i }));
    fireEvent.click(screen.getByRole('button', { name: /definitions & allowed tools/i }));
    fireEvent.click(screen.getByRole('button', { name: /THEOREM 1\.1\b/i }));

    const studyCrumbList = within(
      screen.getByRole('navigation', { name: 'Proof drill-down breadcrumb' }),
    ).getByRole('list');
    expect(studyCrumbList.className).toContain('flex-wrap');
    expect(studyCrumbList.className).not.toContain('overflow-x-auto');

    fireEvent.click(screen.getByRole('button', { name: /definitions & allowed tools/i }));
    fireEvent.click(screen.getByRole('button', { name: /View bedrock definition: Even Integer/i }));
    const axiomCrumbList = within(
      screen.getByRole('navigation', { name: 'Axiom drill-down breadcrumb' }),
    ).getByRole('list');
    expect(axiomCrumbList.className).toContain('flex-wrap');
    expect(axiomCrumbList.className).not.toContain('overflow-x-auto');
  });

  it('auto-fits overflowing .katex-display idempotently, responds to ResizeObserver, and guards stale fonts.ready', async () => {
    let containerWidth = 300;
    let naturalKatexWidth = 500;
    let resizeCallback: ResizeObserverCallback | null = null;
    const disconnectSpy = vi.fn();
    const observeSpy = vi.fn();

    class MockResizeObserver {
      constructor(cb: ResizeObserverCallback) {
        resizeCallback = cb;
      }
      observe = observeSpy;
      unobserve = vi.fn();
      disconnect = disconnectSpy;
    }

    const prevRO = globalThis.ResizeObserver;
    const prevClientWidth = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientWidth');
    const prevScrollWidth = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollWidth');
    const prevFonts = Object.getOwnPropertyDescriptor(document, 'fonts');

    let resolveFonts!: () => void;
    const fontsReadyPromise = new Promise<void>((resolve) => {
      resolveFonts = resolve;
    });

    const fontSizeWrites: string[] = [];
    const origFontSizeDesc = Object.getOwnPropertyDescriptor(CSSStyleDeclaration.prototype, 'fontSize');

    Object.defineProperty(globalThis, 'ResizeObserver', {
      configurable: true,
      writable: true,
      value: MockResizeObserver,
    });
    Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
      configurable: true,
      get(this: HTMLElement) {
        return this.classList?.contains('katex-display') ? containerWidth : 0;
      },
    });
    Object.defineProperty(HTMLElement.prototype, 'scrollWidth', {
      configurable: true,
      get(this: HTMLElement) {
        if (this.classList?.contains('katex')) {
          const fsMatch = this.style.fontSize.match(/^([\d.]+)em$/);
          const scale = fsMatch ? Number(fsMatch[1]) : 1;
          return Math.round(naturalKatexWidth * scale);
        }
        if (this.classList?.contains('katex-display')) {
          const inner = this.querySelector<HTMLElement>('.katex');
          return Math.max(containerWidth, inner ? inner.scrollWidth : 0);
        }
        return 0;
      },
    });
    Object.defineProperty(document, 'fonts', {
      configurable: true,
      value: { status: 'loading', ready: fontsReadyPromise },
    });
    if (origFontSizeDesc?.set && origFontSizeDesc?.get) {
      Object.defineProperty(CSSStyleDeclaration.prototype, 'fontSize', {
        configurable: true,
        get: origFontSizeDesc.get,
        set(this: CSSStyleDeclaration, val: string) {
          fontSizeWrites.push(val);
          origFontSizeDesc.set!.call(this, val);
        },
      });
    }

    try {
      const { container, rerender, unmount } = render(<MathText text="$$a + b + c = d$$" as="div" />);
      const displayEl = container.querySelector<HTMLElement>('.katex-display')!;
      const katexEl = displayEl.querySelector<HTMLElement>('.katex')!;

      // Initial fit: floor(300 * 0.98 / 500 * 1000) / 1000 = 0.588
      expect(katexEl.style.fontSize).toBe('0.588em');
      expect(katexEl.dataset.fitScale).toBe('0.588');
      expect(observeSpy).toHaveBeenCalledWith(displayEl);
      expect(displayEl.scrollWidth).toBeLessThanOrEqual(displayEl.clientWidth + 1);
      const writesAfterMount = fontSizeWrites.length;

      // Re-render with identical text -> idempotent, zero extra style writes
      rerender(<MathText text="$$a + b + c = d$$" as="div" className="extra" />);
      expect(fontSizeWrites.length).toBe(writesAfterMount);

      // ResizeObserver event at identical width -> ignored (no observer loop)
      act(() => {
        resizeCallback?.(
          [{ target: displayEl } as unknown as ResizeObserverEntry],
          {} as ResizeObserver,
        );
      });
      expect(fontSizeWrites.length).toBe(writesAfterMount);

      // Resize wider so equation fits natively -> clears inline fontSize and sets fitScale='1'
      containerWidth = 600;
      act(() => {
        resizeCallback?.(
          [{ target: displayEl } as unknown as ResizeObserverEntry],
          {} as ResizeObserver,
        );
      });
      expect(katexEl.style.fontSize).toBe('');
      expect(katexEl.dataset.fitScale).toBe('1');

      // Fonts finish loading with wider glyphs -> re-measures & scales cleanly
      containerWidth = 300;
      naturalKatexWidth = 400;
      await act(async () => {
        resolveFonts();
        await fontsReadyPromise;
      });
      expect(katexEl.style.fontSize).toBe('0.735em');
      expect(katexEl.dataset.fitScale).toBe('0.735');

      // Stale fonts.ready after unmount must not mutate DOM or throw
      let resolveLate!: () => void;
      Object.defineProperty(document, 'fonts', {
        configurable: true,
        value: {
          status: 'loading',
          ready: new Promise<void>((resolve) => {
            resolveLate = resolve;
          }),
        },
      });
      naturalKatexWidth = 550;
      const second = render(<MathText text="$$x^2 + y^2 = z^2$$" as="div" />);
      const lateKatex = second.container.querySelector<HTMLElement>('.katex')!;
      const scaleBeforeUnmount = lateKatex.dataset.fitScale;
      const writesBeforeUnmount = fontSizeWrites.length;
      second.unmount();
      naturalKatexWidth = 800;
      await act(async () => {
        resolveLate();
        await Promise.resolve();
      });
      expect(lateKatex.dataset.fitScale).toBe(scaleBeforeUnmount);
      expect(fontSizeWrites.length).toBe(writesBeforeUnmount);

      // Short equation that already fits stays unscaled (fontSize === '')
      naturalKatexWidth = 120;
      containerWidth = 300;
      const short = render(<MathText text="$$x = 1$$" as="div" />);
      const shortKatex = short.container.querySelector<HTMLElement>('.katex')!;
      expect(shortKatex.style.fontSize).toBe('');
      expect(shortKatex.dataset.fitScale).toBe('1');

      unmount();
      expect(disconnectSpy).toHaveBeenCalled();
    } finally {
      Object.defineProperty(globalThis, 'ResizeObserver', {
        configurable: true,
        writable: true,
        value: prevRO,
      });
      if (prevClientWidth) Object.defineProperty(HTMLElement.prototype, 'clientWidth', prevClientWidth);
      if (prevScrollWidth) Object.defineProperty(HTMLElement.prototype, 'scrollWidth', prevScrollWidth);
      if (prevFonts) Object.defineProperty(document, 'fonts', prevFonts);
      else delete (document as { fonts?: unknown }).fonts;
      if (origFontSizeDesc) {
        Object.defineProperty(CSSStyleDeclaration.prototype, 'fontSize', origFontSizeDesc);
      }
    }
  });

  it('cycles reading size from header Aa button, sets directly from drawer A-/A/A+, and re-fits MathText on data-font-scale changes', async () => {
    const store = createTestStore();
    storesToCleanup.push(store);
    await store.hydrate();

    const { unmount: unmountScreen } = render(
      <StudyScreen theorems={theorems} axioms={axioms} store={store} />,
    );

    // Header Aa quick-cycle: Standard -> Large -> Compact -> Standard
    expect(document.documentElement.dataset.fontScale).toBe('standard');
    const cycleBtn = screen.getByRole('button', {
      name: 'Reading size: Standard. Tap to switch size.',
    });
    expect(cycleBtn).toBeInTheDocument();

    fireEvent.click(cycleBtn);
    expect(store.getSnapshot().settings.fontScale).toBe('large');
    expect(document.documentElement.dataset.fontScale).toBe('large');
    expect(
      screen.getByRole('button', { name: 'Reading size: Large. Tap to switch size.' }),
    ).toBeInTheDocument();

    fireEvent.click(
      screen.getByRole('button', { name: 'Reading size: Large. Tap to switch size.' }),
    );
    expect(store.getSnapshot().settings.fontScale).toBe('compact');
    expect(document.documentElement.dataset.fontScale).toBe('compact');

    fireEvent.click(
      screen.getByRole('button', { name: 'Reading size: Compact. Tap to switch size.' }),
    );
    expect(store.getSnapshot().settings.fontScale).toBe('standard');
    expect(document.documentElement.dataset.fontScale).toBe('standard');

    // Curriculum Drawer segmented control: A- | A | A+
    fireEvent.click(screen.getByRole('button', { name: 'Open curriculum map and review queue' }));
    const dialog = screen.getByRole('dialog');
    const group = within(dialog).getByRole('group', { name: 'Reading size' });
    const compactBtn = within(group).getByRole('button', { name: 'Compact reading size (A-)' });
    const standardBtn = within(group).getByRole('button', { name: 'Standard reading size (A)' });
    const largeBtn = within(group).getByRole('button', { name: 'Large reading size (A+)' });

    expect(compactBtn).toHaveAttribute('aria-pressed', 'false');
    expect(standardBtn).toHaveAttribute('aria-pressed', 'true');
    expect(largeBtn).toHaveAttribute('aria-pressed', 'false');

    fireEvent.click(largeBtn);
    expect(largeBtn).toHaveAttribute('aria-pressed', 'true');
    expect(standardBtn).toHaveAttribute('aria-pressed', 'false');
    expect(store.getSnapshot().settings.fontScale).toBe('large');
    expect(document.documentElement.dataset.fontScale).toBe('large');

    fireEvent.click(compactBtn);
    expect(compactBtn).toHaveAttribute('aria-pressed', 'true');
    expect(largeBtn).toHaveAttribute('aria-pressed', 'false');
    expect(store.getSnapshot().settings.fontScale).toBe('compact');
    expect(document.documentElement.dataset.fontScale).toBe('compact');

    unmountScreen();

    // Verify MathText MutationObserver re-measures .katex-display on data-font-scale change
    const containerWidth = 300;
    let naturalKatexWidth = 280;
    const prevClientWidth = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientWidth');
    const prevScrollWidth = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollWidth');
    const origFontSizeDesc = Object.getOwnPropertyDescriptor(CSSStyleDeclaration.prototype, 'fontSize');
    const fontSizeWrites: string[] = [];

    Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
      configurable: true,
      get(this: HTMLElement) {
        return this.classList?.contains('katex-display') ? containerWidth : 0;
      },
    });
    Object.defineProperty(HTMLElement.prototype, 'scrollWidth', {
      configurable: true,
      get(this: HTMLElement) {
        if (this.classList?.contains('katex')) {
          const fsMatch = this.style.fontSize.match(/^([\d.]+)em$/);
          const scale = fsMatch ? Number(fsMatch[1]) : 1;
          return Math.round(naturalKatexWidth * scale);
        }
        if (this.classList?.contains('katex-display')) {
          const inner = this.querySelector<HTMLElement>('.katex');
          return Math.max(containerWidth, inner ? inner.scrollWidth : 0);
        }
        return 0;
      },
    });
    if (origFontSizeDesc?.set && origFontSizeDesc?.get) {
      Object.defineProperty(CSSStyleDeclaration.prototype, 'fontSize', {
        configurable: true,
        get: origFontSizeDesc.get,
        set(this: CSSStyleDeclaration, val: string) {
          fontSizeWrites.push(val);
          origFontSizeDesc.set!.call(this, val);
        },
      });
    }

    try {
      document.documentElement.dataset.fontScale = 'standard';
      const { container, unmount } = render(<MathText text="$$a + b + c = d$$" as="div" />);
      const katexEl = container.querySelector<HTMLElement>('.katex-display > .katex')!;
      expect(katexEl.dataset.fitScale).toBe('1');
      expect(katexEl.style.fontSize).toBe('');

      // Switching to 'large' increases natural width -> MathText re-fits automatically
      naturalKatexWidth = 400;
      await act(async () => {
        document.documentElement.dataset.fontScale = 'large';
        await Promise.resolve();
      });
      await waitFor(() => {
        expect(katexEl.dataset.fitScale).toBe('0.735');
      });
      expect(katexEl.style.fontSize).toBe('0.735em');

      // Re-writing the identical data-font-scale value is a no-op (zero extra style writes)
      const writesAtLarge = fontSizeWrites.length;
      await act(async () => {
        document.documentElement.setAttribute('data-font-scale', 'large');
        await Promise.resolve();
      });
      expect(fontSizeWrites.length).toBe(writesAtLarge);

      // Switching back to 'compact' shrinks natural width -> restores full scale cleanly
      naturalKatexWidth = 250;
      await act(async () => {
        document.documentElement.dataset.fontScale = 'compact';
        await Promise.resolve();
      });
      await waitFor(() => {
        expect(katexEl.dataset.fitScale).toBe('1');
      });
      expect(katexEl.style.fontSize).toBe('');

      // Regression: at Large (--reading-scale: 1.125), physical min glyph floor stays 0.45x standard
      // (0.40em relative to 1.125) so wide equations like THEOREM 2.6 (660px in 294px) never clip
      naturalKatexWidth = 660;
      document.documentElement.style.setProperty('--reading-scale', '1.125');
      await act(async () => {
        document.documentElement.dataset.fontScale = 'large';
        await Promise.resolve();
      });
      await waitFor(() => {
        // floor(300 * 0.98 / 660 * 1000) / 1000 = 0.445 < 0.45
        expect(katexEl.dataset.fitScale).toBe('0.445');
      });
      expect(katexEl.style.fontSize).toBe('0.445em');

      // After unmount, attribute mutations must not touch detached node
      const writesBeforeUnmount = fontSizeWrites.length;
      unmount();
      naturalKatexWidth = 800;
      await act(async () => {
        document.documentElement.dataset.fontScale = 'compact';
        await Promise.resolve();
      });
      expect(katexEl.dataset.fitScale).toBe('0.445');
      expect(fontSizeWrites.length).toBe(writesBeforeUnmount);
    } finally {
      document.documentElement.style.removeProperty('--reading-scale');
      if (prevClientWidth) Object.defineProperty(HTMLElement.prototype, 'clientWidth', prevClientWidth);
      if (prevScrollWidth) Object.defineProperty(HTMLElement.prototype, 'scrollWidth', prevScrollWidth);
      if (origFontSizeDesc) {
        Object.defineProperty(CSSStyleDeclaration.prototype, 'fontSize', origFontSizeDesc);
      }
    }
  });

  it('expands collapsible Proof Lineage mini-tree, drills into depth-2 theorems & bedrock axioms with Browser History, and resets on theorem switch', async () => {
    window.history.replaceState(null, '', window.location.pathname);
    const store = createTestStore();
    storesToCleanup.push(store);
    await store.hydrate();
    await store.setTheoremStatus('main-lv1-01', 'solved');
    await store.setCurrentTheorem('main-lv1-16');

    const { container } = render(
      <StudyScreen theorems={theorems} axioms={axioms} store={store} />,
    );

    expect(within(screen.getByRole('article')).getByText('THEOREM 1.16')).toBeInTheDocument();
    const s116 = parseHistoryState(window.history.state);
    expect(s116).toEqual(createHistoryState({ theoremId: 'main-lv1-16' }));

    // Open Definitions & Allowed Tools -> Proof Lineage starts collapsed with summary pill
    fireEvent.click(screen.getByRole('button', { name: /definitions & allowed tools/i }));
    const lineageToggle = screen.getByRole('button', { name: /Proof Lineage/i });
    expect(lineageToggle).toHaveAttribute('aria-expanded', 'false');
    expect(lineageToggle).toHaveAttribute('aria-controls', 'proof-lineage-panel');
    expect(lineageToggle).toHaveTextContent('3 theorems · 4 axioms');
    expect(document.getElementById('proof-lineage-panel')).not.toBeInTheDocument();

    // Expand Proof Lineage -> shows Direct Prerequisites, Depth 2 (with Base proof & Solved status), and Bedrock Axioms
    fireEvent.click(lineageToggle);
    expect(lineageToggle).toHaveAttribute('aria-expanded', 'true');
    const lineagePanel = document.getElementById('proof-lineage-panel')!;
    expect(within(lineagePanel).getByText('Direct Prerequisites')).toBeInTheDocument();
    expect(within(lineagePanel).getByText('Depth 2')).toBeInTheDocument();
    expect(within(lineagePanel).getByText('Bedrock Axioms')).toBeInTheDocument();

    const ancestor110 = within(lineagePanel).getByRole('button', {
      name: /Practice ancestor proof: THEOREM 1\.10/i,
    });
    const ancestor11 = within(lineagePanel).getByRole('button', {
      name: /Practice ancestor proof: THEOREM 1\.1\b/i,
    });
    expect(ancestor110).toBeInTheDocument();
    expect(ancestor11).toHaveTextContent('Base proof');
    expect(ancestor11).toHaveTextContent('Solved');
    expect(container.querySelectorAll('.katex-error')).toHaveLength(0);

    // Click depth-2 theorem node -> drills down with breadcrumb bar + Browser History pushState
    fireEvent.click(ancestor11);
    expect(within(screen.getByRole('article')).getByText('THEOREM 1.1')).toBeInTheDocument();
    expect(
      within(screen.getByRole('navigation', { name: 'Proof drill-down breadcrumb' })).getByRole(
        'button',
        { name: /Return to THEOREM 1\.16/i },
      ),
    ).toBeInTheDocument();
    expect(parseHistoryState(window.history.state)).toEqual(
      createHistoryState({ theoremId: 'main-lv1-01', drillStack: ['main-lv1-16'] }),
    );

    // Popstate returns cleanly to THEOREM 1.16 with Definitions & Proof Lineage collapsed
    act(() => {
      window.dispatchEvent(new PopStateEvent('popstate', { state: s116 }));
    });
    expect(within(screen.getByRole('article')).getByText('THEOREM 1.16')).toBeInTheDocument();
    expect(screen.queryByRole('navigation', { name: 'Proof drill-down breadcrumb' })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /definitions & allowed tools/i }));
    const lineageToggle2 = screen.getByRole('button', { name: /Proof Lineage/i });
    expect(lineageToggle2).toHaveAttribute('aria-expanded', 'false');

    // Expand again -> click bedrock axiom node -> opens AxiomView with pushState
    fireEvent.click(lineageToggle2);
    const lineagePanel2 = document.getElementById('proof-lineage-panel')!;
    const divAxiomBtn = within(lineagePanel2).getByRole('button', {
      name: /View bedrock definition: Divisibility/i,
    });
    expect(divAxiomBtn).toHaveTextContent('DEF');
    expect(
      within(lineagePanel2).getByRole('button', {
        name: /View bedrock axiom: Integer Closure/i,
      }),
    ).toHaveTextContent('AXIOM');
    fireEvent.click(divAxiomBtn);
    expect(screen.getByRole('heading', { name: /Divisibility/i })).toBeInTheDocument();
    expect(screen.getByText(/WHY IT'S BEDROCK/i)).toBeInTheDocument();
    expect(parseHistoryState(window.history.state)).toEqual(
      createHistoryState({
        theoremId: 'main-lv1-16',
        axiom: { kind: 'axiom', axiomId: 'axiom-divisibility', mode: 'drilldown' },
      }),
    );

    // Popstate returns cleanly from AxiomView to THEOREM 1.16
    act(() => {
      window.dispatchEvent(new PopStateEvent('popstate', { state: s116 }));
    });
    expect(within(screen.getByRole('article')).getByText('THEOREM 1.16')).toBeInTheDocument();

    // Base theorem with axioms only (THEOREM 1.1) shows summary "2 axioms" and resets on switch
    fireEvent.click(screen.getByRole('button', { name: 'Open curriculum map and review queue' }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: /THEOREM 1\.1\b.*Sum of Two Even/i }));
    fireEvent.click(screen.getByRole('button', { name: /definitions & allowed tools/i }));
    const baseLineageToggle = screen.getByRole('button', { name: /Proof Lineage/i });
    expect(baseLineageToggle).toHaveAttribute('aria-expanded', 'false');
    expect(baseLineageToggle).toHaveTextContent('2 axioms');
    fireEvent.click(baseLineageToggle);
    expect(document.getElementById('proof-lineage-panel')).toBeInTheDocument();
    expect(within(document.getElementById('proof-lineage-panel')!).queryByText('Direct Prerequisites')).not.toBeInTheDocument();
    expect(within(document.getElementById('proof-lineage-panel')!).getByText('Bedrock Axioms')).toBeInTheDocument();

    // Switch theorem -> Proof Lineage resets cleanly to collapsed
    fireEvent.click(screen.getByRole('button', { name: 'Solved' }));
    expect(within(screen.getByRole('article')).getByText('THEOREM 1.2')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /definitions & allowed tools/i }));
    expect(screen.getByRole('button', { name: /Proof Lineage/i })).toHaveAttribute(
      'aria-expanded',
      'false',
    );

    // Synthetic theorem with zero prerequisites and zero axioms omits Proof Lineage cleanly
    const bareStore = createTestStore();
    storesToCleanup.push(bareStore);
    await bareStore.hydrate();
    const bareTheorem = {
      ...theorems[0]!,
      id: 'synthetic-bare',
      prerequisites: [],
      definitions: [{ term: 'Custom Primitive', body: 'Defined inline.' }],
    };
    const { container: bareContainer, unmount: unmountBare } = render(
      <StudyScreen theorems={[bareTheorem]} axioms={axioms} store={bareStore} />,
    );
    fireEvent.click(within(bareContainer).getByRole('button', { name: /definitions & allowed tools/i }));
    expect(within(bareContainer).queryByRole('button', { name: /Proof Lineage/i })).not.toBeInTheDocument();
    unmountBare();
  });

  it('supports instant curriculum search inside CurriculumDrawer across theorems, axioms, Escape handling, and Browser History', async () => {
    window.history.replaceState(null, '', window.location.pathname);
    const store = createTestStore();
    storesToCleanup.push(store);
    await store.hydrate();
    await store.setTheoremStatus('main-lv4-10', 'solved');

    render(<StudyScreen theorems={theorems} axioms={axioms} store={store} />);
    expect(within(screen.getByRole('article')).getByText('THEOREM 1.1')).toBeInTheDocument();
    const s101 = parseHistoryState(window.history.state);
    expect(s101).toEqual(createHistoryState({ theoremId: 'main-lv1-01' }));

    // Open drawer -> verify search input & placeholder
    fireEvent.click(screen.getByRole('button', { name: 'Open curriculum map and review queue' }));
    let dialog = screen.getByRole('dialog');
    let searchInput = within(dialog).getByRole('searchbox', {
      name: 'Search theorems and axioms',
    });
    expect(searchInput).toHaveAttribute(
      'placeholder',
      'Search 475 theorems & 60 axioms (e.g. 4.10, Sylow, Cauchy)…',
    );
    expect(searchInput.className).toContain('min-h-[44px]');

    // Type "4.10" -> tabs hide, exact THEOREM 4.10 (The Product Rule, Solved) appears -> click -> drawer closes & history replaces drawer entry
    fireEvent.change(searchInput, { target: { value: '4.10' } });
    expect(within(dialog).queryByRole('tablist')).not.toBeInTheDocument();
    expect(within(dialog).getByText('Theorems (1)')).toBeInTheDocument();
    const thm410Btn = within(dialog).getByRole('button', {
      name: /THEOREM 4\.10.*The Product Rule.*Solved/i,
    });
    fireEvent.click(thm410Btn);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(within(screen.getByRole('article')).getByText('THEOREM 4.10')).toBeInTheDocument();
    expect(parseHistoryState(window.history.state)).toEqual(
      createHistoryState({ theoremId: 'main-lv4-10' }),
    );

    // Popstate Back skips closed drawer straight back to THEOREM 1.1
    act(() => {
      window.dispatchEvent(new PopStateEvent('popstate', { state: s101 }));
    });
    expect(within(screen.getByRole('article')).getByText('THEOREM 1.1')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    // Re-open drawer -> search resets cleanly -> search "Cauchy" -> both Theorems & Bedrock Axioms render
    fireEvent.click(screen.getByRole('button', { name: 'Open curriculum map and review queue' }));
    dialog = screen.getByRole('dialog');
    searchInput = within(dialog).getByRole('searchbox', {
      name: 'Search theorems and axioms',
    });
    expect(searchInput).toHaveValue('');
    fireEvent.change(searchInput, { target: { value: 'Cauchy' } });
    expect(within(dialog).getByRole('heading', { name: /Theorems \(\d+\)/ })).toBeInTheDocument();
    expect(within(dialog).getByRole('heading', { name: /Bedrock Axioms \(\d+\)/ })).toBeInTheDocument();

    const cauchyAxiomBtn = within(dialog).getByRole('button', {
      name: /DEF.*Cauchy Sequence & Complete Metric Space/i,
    });
    fireEvent.click(cauchyAxiomBtn);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(
      screen.getByRole('heading', { name: /Cauchy Sequence & Complete Metric Space/i }),
    ).toBeInTheDocument();
    expect(screen.getByText(/WHY IT'S BEDROCK/i)).toBeInTheDocument();
    expect(parseHistoryState(window.history.state)).toEqual(
      createHistoryState({
        theoremId: 'main-lv1-01',
        axiom: { kind: 'axiom', axiomId: 'axiom-cauchy-sequence', mode: 'browse' },
      }),
    );

    // Popstate Back skips closed drawer back to THEOREM 1.1
    act(() => {
      window.dispatchEvent(new PopStateEvent('popstate', { state: s101 }));
    });
    expect(within(screen.getByRole('article')).getByText('THEOREM 1.1')).toBeInTheDocument();

    // Escape while search input is focused & non-empty clears search first; second Escape closes drawer
    fireEvent.click(screen.getByRole('button', { name: 'Open curriculum map and review queue' }));
    dialog = screen.getByRole('dialog');
    searchInput = within(dialog).getByRole('searchbox', {
      name: 'Search theorems and axioms',
    });
    searchInput.focus();
    fireEvent.change(searchInput, { target: { value: 'Hopital' } });
    expect(within(dialog).getAllByText("L'Hôpital's Rule", { exact: false })).toHaveLength(2);
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(searchInput).toHaveValue('');
    expect(within(dialog).getByRole('tablist')).toBeInTheDocument();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    // Empty state + Clear search button + Clear × button + truncation caption
    fireEvent.click(screen.getByRole('button', { name: 'Open curriculum map and review queue' }));
    dialog = screen.getByRole('dialog');
    searchInput = within(dialog).getByRole('searchbox', {
      name: 'Search theorems and axioms',
    });
    fireEvent.change(searchInput, { target: { value: 'zzzz-no-such-theorem' } });
    expect(
      within(dialog).getByText(/No matching theorems or axioms for/i),
    ).toHaveTextContent('zzzz-no-such-theorem');
    const clearButtons = within(dialog).getAllByRole('button', { name: 'Clear search' });
    expect(clearButtons.length).toBe(2);
    expect(clearButtons[0]!.className).toContain('min-h-[44px]');
    expect(clearButtons[0]!.className).toContain('min-w-[44px]');
    expect(clearButtons[1]!.className).toContain('min-h-[44px]');
    fireEvent.click(clearButtons[1]!);
    expect(searchInput).toHaveValue('');
    expect(document.activeElement).toBe(searchInput);
    expect(within(dialog).getByRole('tablist')).toBeInTheDocument();

    // Broad single-letter query shows calm truncation caption; Escape when unfocused closes drawer directly and resets query
    fireEvent.change(searchInput, { target: { value: 'a' } });
    expect(within(dialog).getByText(/Showing top \d+ of \d+ matches/i)).toBeInTheDocument();
    const closeBtn = within(dialog).getByRole('button', { name: 'Close curriculum drawer' });
    closeBtn.focus();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    // Reopen -> query reset to empty
    fireEvent.click(screen.getByRole('button', { name: 'Open curriculum map and review queue' }));
    expect(
      within(screen.getByRole('dialog')).getByRole('searchbox', {
        name: 'Search theorems and axioms',
      }),
    ).toHaveValue('');
  });

  it('selects all 6 curated themes in CurriculumDrawer, updates meta theme-color & .dark class, and toggles families from header', async () => {
    const meta = document.createElement('meta');
    meta.setAttribute('name', 'theme-color');
    meta.setAttribute('content', '#FBF8F1');
    document.head.appendChild(meta);

    try {
      const store = createTestStore();
      storesToCleanup.push(store);
      await store.hydrate();

      render(<StudyScreen theorems={theorems} store={store} />);

      // Open Curriculum Drawer and verify Theme group appears above Reading Size with 6 >=44px swatches
      fireEvent.click(screen.getByRole('button', { name: 'Open curriculum map and review queue' }));
      const dialog = screen.getByRole('dialog');
      const themeGroup = within(dialog).getByRole('group', { name: 'Theme' });
      const fontGroup = within(dialog).getByRole('group', { name: 'Reading size' });
      expect(
        Boolean(themeGroup.compareDocumentPosition(fontGroup) & Node.DOCUMENT_POSITION_FOLLOWING),
      ).toBe(true);

      const expectedThemes = [
        { id: 'light', label: 'Paper theme', dark: false, metaColor: '#FBF8F1' },
        { id: 'sepia', label: 'Sepia theme', dark: false, metaColor: '#F2E8D5' },
        { id: 'chalk', label: 'Crisp theme', dark: false, metaColor: '#FAFBFD' },
        { id: 'dark', label: 'Charcoal theme', dark: true, metaColor: '#191714' },
        { id: 'blackboard', label: 'Chalkboard theme', dark: true, metaColor: '#14211C' },
        { id: 'midnight', label: 'Midnight theme', dark: true, metaColor: '#11151E' },
      ] as const;

      const themeButtons = within(themeGroup).getAllByRole('button');
      expect(themeButtons).toHaveLength(6);
      for (const btn of themeButtons) {
        expect(btn.className).toContain('min-h-[44px]');
      }
      expect(within(themeGroup).getByRole('button', { name: 'Paper theme' })).toHaveAttribute(
        'aria-pressed',
        'true',
      );

      for (const entry of expectedThemes) {
        const swatch = within(themeGroup).getByRole('button', { name: entry.label });
        fireEvent.click(swatch);
        expect(store.getSnapshot().settings.theme).toBe(entry.id);
        expect(document.documentElement.dataset.theme).toBe(entry.id);
        expect(document.documentElement.classList.contains('dark')).toBe(entry.dark);
        expect(meta.getAttribute('content')).toBe(entry.metaColor);
        expect(swatch).toHaveAttribute('aria-pressed', 'true');
      }

      // Close drawer and verify header toggle switches any dark-family theme -> light and any light-family theme -> dark
      fireEvent.keyDown(window, { key: 'Escape' });
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

      // Currently 'midnight' (dark family) -> header toggle switches to 'light'
      const toLightBtn = screen.getByRole('button', { name: 'Switch to light paper theme' });
      expect(toLightBtn).toHaveAttribute('aria-pressed', 'true');
      fireEvent.click(toLightBtn);
      expect(document.documentElement.dataset.theme).toBe('light');
      expect(document.documentElement.classList.contains('dark')).toBe(false);
      expect(meta.getAttribute('content')).toBe('#FBF8F1');

      // Select 'sepia' (light family) -> header toggle switches to 'dark'
      await act(async () => {
        await store.setTheme('sepia');
      });
      const toDarkBtn = screen.getByRole('button', { name: 'Switch to dark charcoal theme' });
      expect(toDarkBtn).toHaveAttribute('aria-pressed', 'false');
      fireEvent.click(toDarkBtn);
      expect(document.documentElement.dataset.theme).toBe('dark');
      expect(document.documentElement.classList.contains('dark')).toBe(true);
      expect(meta.getAttribute('content')).toBe('#191714');

      // Select 'blackboard' (dark family) -> header toggle switches to 'light'
      await act(async () => {
        await store.setTheme('blackboard');
      });
      fireEvent.click(screen.getByRole('button', { name: 'Switch to light paper theme' }));
      expect(document.documentElement.dataset.theme).toBe('light');
      expect(document.documentElement.classList.contains('dark')).toBe(false);
      expect(meta.getAttribute('content')).toBe('#FBF8F1');

      // Static CSS palette & specificity check so .dark never overrides blackboard/midnight
      const cssText = fs.readFileSync(path.resolve(process.cwd(), 'src/index.css'), 'utf8');
      expect(cssText).toContain(':root.dark:not([data-theme])');
      for (const selector of [
        ':root[data-theme="sepia"]',
        ':root[data-theme="chalk"]',
        ':root[data-theme="dark"]',
        ':root[data-theme="blackboard"]',
        ':root[data-theme="midnight"]',
      ]) {
        expect(cssText).toContain(selector);
      }
      expect(cssText).toContain('--paper-accent-ink: #fbf8f1;');
      expect(cssText).toContain('--paper-accent-ink: #191714;');
      expect(cssText).toContain('--paper-accent-ink: #14211c;');
      expect(cssText).toContain('--paper-accent-ink: #11151e;');
    } finally {
      meta.remove();
    }
  });
});
