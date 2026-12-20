import { useMemo, useState } from 'react';
import {
  createTheoremIndex,
  getHeaderLabel,
  getNextTheorem,
  getNextUnfinishedTheorem,
  getReviewQueue,
  getSectionKey,
  getSectionTheorems,
  getTheoremById,
  getTheoremNumberLabel,
} from '../core/curriculum';
import {
  INITIAL_COLLAPSED_HINTS,
  MAX_HINT_TIER,
  normalizeHintTier,
  toggleHintCollapsed,
} from '../core/hints';
import type { HintTier, ProgressMap, Theorem, TheoremStatus } from '../core/types';
import { useWakeLock } from '../hooks/useWakeLock';
import { mathmateStore, useMathmateStore, type MathmateStore } from '../state/store';
import { CurriculumDrawer } from './CurriculumDrawer';
import { HintLadder } from './HintLadder';
import { MathText } from './MathText';

export interface StudyScreenProps {
  theorems: readonly Theorem[];
  store?: MathmateStore;
}

interface TheoremWorkspaceProps {
  theorem: Theorem;
  theoremIndex: ReadonlyMap<string, Theorem>;
  progress: Readonly<ProgressMap>;
  onSelectTheorem: (theoremId: string) => void;
  onRevealHint: (theoremId: string, nextTier: HintTier) => void;
}

function StatusBadge({ status }: { status: TheoremStatus }) {
  if (status === 'unseen') return null;

  const label =
    status === 'solved'
      ? 'Solved'
      : status === 'with-hints'
        ? 'With Hints'
        : 'Revisit';

  const classes =
    status === 'solved'
      ? 'bg-[var(--paper-solved-soft)] text-[var(--paper-solved)]'
      : status === 'with-hints'
        ? 'bg-[var(--paper-accent-soft)] text-[var(--paper-accent)]'
        : 'bg-[var(--paper-revisit-soft)] text-[var(--paper-revisit)]';

  return (
    <span className={`font-ui rounded-full px-2.5 py-0.5 text-xs font-medium ${classes}`}>
      {label}
    </span>
  );
}

function TheoremWorkspace({
  theorem,
  theoremIndex,
  progress,
  onSelectTheorem,
  onRevealHint,
}: TheoremWorkspaceProps) {
  // Keyed by theorem.id in parent, so all local workspace state resets on every theorem switch
  const [definitionsOpen, setDefinitionsOpen] = useState(false);
  const [hintTier, setHintTier] = useState<HintTier>(0);
  const [collapsedHints, setCollapsedHints] = useState<Record<1 | 2 | 3, boolean>>(() => ({
    ...INITIAL_COLLAPSED_HINTS,
  }));
  const [fullProofVisible, setFullProofVisible] = useState(false);

  const record = progress[theorem.id];
  const currentStatus = record?.status ?? 'unseen';
  const maxReachedTier = record?.maxHintTier ?? 0;

  const resolvedPrerequisites = theorem.prerequisites
    .map((id) => theoremIndex.get(id))
    .filter((item): item is Theorem => Boolean(item));

  const handleRevealNext = (nextTier: HintTier): void => {
    const normalized = normalizeHintTier(nextTier);
    if (normalized >= MAX_HINT_TIER) {
      setFullProofVisible(true);
      onRevealHint(theorem.id, MAX_HINT_TIER);
      return;
    }
    setHintTier(normalized);
    if (normalized === 1 || normalized === 2 || normalized === 3) {
      setCollapsedHints((prev) => ({ ...prev, [normalized]: false }));
    }
    onRevealHint(theorem.id, normalized);
  };

  const handleToggleHint = (tier: 1 | 2 | 3): void => {
    setCollapsedHints((prev) => toggleHintCollapsed(prev, tier));
  };

  const handleHideAllHints = (): void => {
    setHintTier(0);
    setCollapsedHints({ ...INITIAL_COLLAPSED_HINTS });
  };

  const handleToggleFullProof = (): void => {
    const next = !fullProofVisible;
    setFullProofVisible(next);
    if (next) {
      onRevealHint(theorem.id, MAX_HINT_TIER);
    }
  };

  return (
    <>
      <article className="rounded-2xl border border-[var(--paper-border)] bg-[var(--paper-card)] p-5 sm:p-7 shadow-[0_1px_2px_rgba(36,30,23,0.04)]">
        <div className="mb-2.5 flex items-center justify-between gap-2">
          <div className="textbook-label text-[var(--paper-accent)]">
            {getTheoremNumberLabel(theorem)}
          </div>
          <StatusBadge status={currentStatus} />
        </div>

        <h1 className="mb-4 text-[1.4rem] sm:text-[1.65rem] leading-[1.3] font-normal text-[var(--paper-ink)]">
          <MathText text={theorem.title} />
        </h1>

        <div className="text-[1.06rem] sm:text-[1.125rem] leading-[1.75] text-[var(--paper-ink)]">
          <MathText text={theorem.statement} paragraphs />
        </div>
      </article>

      {/* Definitions & Allowed Tools (collapsed by default) */}
      <section className="mt-4 rounded-xl border border-[var(--paper-border)] bg-[var(--paper-card)] overflow-hidden">
        <button
          type="button"
          aria-expanded={definitionsOpen}
          aria-controls="definitions-drawer-panel"
          onClick={() => setDefinitionsOpen((open) => !open)}
          className="flex w-full min-h-[44px] items-center justify-between px-4 py-3 text-left transition-colors hover:bg-[var(--paper-elevated)]"
        >
          <span className="textbook-label text-[var(--paper-muted)]">
            Definitions &amp; Allowed Tools
          </span>
          <svg
            width="18"
            height="18"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
            className={`text-[var(--paper-muted)] transition-transform ${
              definitionsOpen ? 'rotate-180' : ''
            }`}
          >
            <path d="m6 9 6 6 6-6" />
          </svg>
        </button>

        {definitionsOpen ? (
          <div
            id="definitions-drawer-panel"
            className="border-t border-[var(--paper-border)] bg-[var(--paper-bg)] px-4 py-4 sm:px-5 space-y-4"
          >
            {theorem.definitions.length > 0 ? (
              <dl className="space-y-3">
                {theorem.definitions.map((def, idx) => (
                  <div key={`${idx}:${def.term}`}>
                    <dt className="text-[0.95rem] font-semibold text-[var(--paper-ink)]">
                      <MathText text={def.term} />
                    </dt>
                    <dd className="mt-0.5 text-[0.95rem] leading-[1.65] text-[var(--paper-muted)]">
                      <MathText text={def.body} />
                    </dd>
                  </div>
                ))}
              </dl>
            ) : (
              <p className="font-ui text-xs text-[var(--paper-muted)]">
                No additional definitions beyond standard axioms.
              </p>
            )}

            {resolvedPrerequisites.length > 0 ? (
              <div className="border-t border-[var(--paper-border)] pt-3">
                <div className="textbook-label mb-2 text-[var(--paper-muted)]">
                  Prerequisites
                </div>
                <div className="flex flex-wrap gap-2">
                  {resolvedPrerequisites.map((prereq) => (
                    <button
                      key={prereq.id}
                      type="button"
                      onClick={() => onSelectTheorem(prereq.id)}
                      className="font-ui min-h-[44px] rounded-lg border border-[var(--paper-border)] bg-[var(--paper-card)] px-3 py-2 text-left text-xs text-[var(--paper-ink)] transition-colors hover:border-[var(--paper-accent)] hover:text-[var(--paper-accent)]"
                    >
                      <span className="font-semibold text-[var(--paper-accent)]">
                        {getTheoremNumberLabel(prereq)}
                      </span>
                      {' · '}
                      <MathText text={prereq.title} />
                    </button>
                  ))}
                </div>
              </div>
            ) : null}
          </div>
        ) : null}
      </section>

      <HintLadder
        theorem={theorem}
        tier={hintTier}
        maxReachedTier={maxReachedTier}
        fullProofVisible={fullProofVisible}
        collapsedHints={collapsedHints}
        onRevealNext={handleRevealNext}
        onToggleFullProof={handleToggleFullProof}
        onToggleHint={handleToggleHint}
        onHideAllHints={handleHideAllHints}
      />
    </>
  );
}

export function StudyScreen({ theorems, store = mathmateStore }: StudyScreenProps) {
  const state = useMathmateStore(undefined, store);
  const wakeLock = useWakeLock(state.settings.wakeLockPreferred);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [endReachedForId, setEndReachedForId] = useState<string | null>(null);

  const theoremIndex = useMemo(() => createTheoremIndex(theorems), [theorems]);
  const reviewCount = useMemo(
    () => getReviewQueue(theorems, state.progress).length,
    [theorems, state.progress],
  );

  const activeTheorem = useMemo(() => {
    if (!state.hydrated) return null;
    return (
      getTheoremById(theorems, state.settings.currentTheoremId) ??
      getNextUnfinishedTheorem(theorems, state.progress) ??
      theorems[0] ??
      null
    );
  }, [state.hydrated, state.settings.currentTheoremId, state.progress, theorems]);

  const endReached = Boolean(activeTheorem && endReachedForId === activeTheorem.id);

  const sectionTotal = useMemo(() => {
    if (!activeTheorem) return 0;
    const key = getSectionKey(activeTheorem);
    return key ? getSectionTheorems(theorems, key).length : 0;
  }, [activeTheorem, theorems]);

  const isDark = state.settings.theme === 'dark';

  const scrollToTopCleanly = (): void => {
    try {
      const reducedMotion =
        typeof window !== 'undefined' &&
        typeof window.matchMedia === 'function' &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      window.scrollTo({
        top: 0,
        behavior: reducedMotion ? 'auto' : 'smooth',
      });
    } catch {
      // Ignore in non-browser/test environments without scrollTo
    }
  };

  const handleSelectTheorem = (theoremId: string): void => {
    setEndReachedForId(null);
    void store.setCurrentTheorem(theoremId);
    scrollToTopCleanly();
  };

  const handleOutcome = (status: Exclude<TheoremStatus, 'unseen'>): void => {
    if (!activeTheorem) return;

    void store.setTheoremStatus(activeTheorem.id, status);
    const updatedSnapshot = store.getSnapshot();
    const next = getNextTheorem(theorems, updatedSnapshot.progress, activeTheorem.id);

    if (next && next.id !== activeTheorem.id) {
      setEndReachedForId(null);
      void store.setCurrentTheorem(next.id);
      scrollToTopCleanly();
    } else {
      setEndReachedForId(activeTheorem.id);
    }
  };

  const wakeLockLabel = !wakeLock.supported
    ? 'Keep screen awake (unsupported in this browser)'
    : state.settings.wakeLockPreferred
      ? wakeLock.active
        ? 'Keep screen awake (active)'
        : 'Keep screen awake (requested)'
      : 'Keep screen awake';

  return (
    <div className="min-h-screen bg-[var(--paper-bg)] text-[var(--paper-ink)]">
      {/* Sticky Calm Header */}
      <header className="sticky top-0 z-20 border-b border-[var(--paper-border)] bg-[var(--paper-bg)]/95 backdrop-blur-sm">
        <div className="mx-auto flex max-w-2xl items-center justify-between gap-2 px-3 sm:px-4 py-2">
          <button
            type="button"
            onClick={() => setDrawerOpen(true)}
            aria-label="Current section, open curriculum map"
            className="font-ui flex min-h-[44px] min-w-0 items-center gap-1.5 rounded-lg px-2 py-1.5 text-left text-xs font-medium tracking-wide text-[var(--paper-muted)] transition-colors hover:bg-[var(--paper-card)] hover:text-[var(--paper-ink)]"
          >
            <span className="truncate">
              {activeTheorem
                ? getHeaderLabel(activeTheorem, sectionTotal)
                : 'Mathmate'}
            </span>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="shrink-0 opacity-70">
              <path d="m6 9 6 6 6-6" />
            </svg>
          </button>

          <div className="flex shrink-0 items-center gap-1">
            {/* Screen Wake Lock Toggle */}
            <button
              type="button"
              aria-label={wakeLockLabel}
              aria-pressed={state.settings.wakeLockPreferred}
              title={wakeLockLabel}
              onClick={() =>
                void store.setWakeLockPreferred(!state.settings.wakeLockPreferred)
              }
              className={`relative flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg transition-colors hover:bg-[var(--paper-card)] ${
                state.settings.wakeLockPreferred
                  ? 'text-[var(--paper-accent)]'
                  : 'text-[var(--paper-muted)] hover:text-[var(--paper-ink)]'
              }`}
            >
              <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <circle cx="12" cy="12" r="4" />
                <path d="M12 2v2" />
                <path d="M12 20v2" />
                <path d="m4.93 4.93 1.41 1.41" />
                <path d="m17.66 17.66 1.41 1.41" />
                <path d="M2 12h2" />
                <path d="M20 12h2" />
                <path d="m6.34 17.66-1.41 1.41" />
                <path d="m19.07 4.93-1.41 1.41" />
              </svg>
              {wakeLock.active ? (
                <span
                  aria-hidden="true"
                  className="absolute right-2 top-2 h-2 w-2 rounded-full bg-[var(--paper-accent)]"
                />
              ) : null}
            </button>

            {/* Light/Dark Theme Toggle */}
            <button
              type="button"
              aria-label={
                isDark ? 'Switch to light paper theme' : 'Switch to dark charcoal theme'
              }
              aria-pressed={isDark}
              onClick={() => void store.setTheme(isDark ? 'light' : 'dark')}
              className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg text-[var(--paper-muted)] transition-colors hover:bg-[var(--paper-card)] hover:text-[var(--paper-ink)]"
            >
              {isDark ? (
                <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z" />
                </svg>
              ) : (
                <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z" />
                  <circle cx="12" cy="12" r="3" />
                </svg>
              )}
            </button>

            {/* Curriculum Map Button */}
            <button
              type="button"
              aria-label="Open curriculum map and review queue"
              aria-expanded={drawerOpen}
              onClick={() => setDrawerOpen(true)}
              className="relative flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg text-[var(--paper-muted)] transition-colors hover:bg-[var(--paper-card)] hover:text-[var(--paper-ink)]"
            >
              <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z" />
                <path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z" />
              </svg>
              {reviewCount > 0 ? (
                <span
                  aria-hidden="true"
                  className="font-ui absolute right-1.5 top-1.5 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-[var(--paper-accent)] px-1 text-[10px] font-semibold leading-none text-[#FBF8F1]"
                >
                  {reviewCount > 99 ? '99+' : reviewCount}
                </span>
              ) : null}
            </button>
          </div>
        </div>
      </header>

      {/* Main Study Column */}
      <main className="mx-auto max-w-2xl px-4 pt-5 pb-32">
        {!state.hydrated ? (
          <div
            aria-busy="true"
            className="rounded-2xl border border-[var(--paper-border)] bg-[var(--paper-card)] p-6 opacity-60"
          >
            <p className="font-ui text-sm text-[var(--paper-muted)]">
              Loading study session…
            </p>
          </div>
        ) : activeTheorem ? (
          <>
            <TheoremWorkspace
              key={activeTheorem.id}
              theorem={activeTheorem}
              theoremIndex={theoremIndex}
              progress={state.progress}
              onSelectTheorem={handleSelectTheorem}
              onRevealHint={(id, tier) => void store.recordHintReveal(id, tier)}
            />

            {endReached ? (
              <p
                role="status"
                className="font-ui mt-4 rounded-xl border border-[var(--paper-border)] bg-[var(--paper-card)] px-4 py-3 text-xs text-[var(--paper-muted)]"
              >
                You have reached the end of the currently loaded sequence. Open the Curriculum Map to revisit or jump anywhere.
              </p>
            ) : null}
          </>
        ) : (
          <div className="rounded-2xl border border-[var(--paper-border)] bg-[var(--paper-card)] p-6">
            <p className="text-base text-[var(--paper-muted)]">
              No curriculum packs loaded.
            </p>
          </div>
        )}
      </main>

      {/* Fixed 1-Tap Bottom Bar */}
      {state.hydrated && activeTheorem ? (
        <nav
          aria-label="Theorem completion controls"
          className="fixed inset-x-0 bottom-0 z-20 border-t border-[var(--paper-border)] bg-[var(--paper-bg)]/95 backdrop-blur-sm"
        >
          <div className="font-ui mx-auto flex max-w-2xl items-center gap-2.5 px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
            <button
              type="button"
              onClick={() => void handleOutcome('revisit')}
              className="flex-1 min-h-[48px] rounded-xl border border-[var(--paper-border)] bg-[var(--paper-card)] px-3 py-2.5 text-sm font-medium text-[var(--paper-ink)] transition-colors hover:border-[var(--paper-revisit)] hover:text-[var(--paper-revisit)] active:scale-[0.99]"
            >
              Revisit
            </button>
            <button
              type="button"
              onClick={() => void handleOutcome('with-hints')}
              className="flex-1 min-h-[48px] rounded-xl border border-[var(--paper-border)] bg-[var(--paper-card)] px-3 py-2.5 text-sm font-medium text-[var(--paper-ink)] transition-colors hover:border-[var(--paper-accent)] hover:text-[var(--paper-accent)] active:scale-[0.99]"
            >
              With Hints
            </button>
            <button
              type="button"
              onClick={() => void handleOutcome('solved')}
              className="flex-1 min-h-[48px] rounded-xl bg-[var(--paper-accent)] px-3 py-2.5 text-sm font-semibold text-[#FBF8F1] transition-colors hover:bg-[var(--paper-accent-hover)] active:scale-[0.99]"
            >
              Solved
            </button>
          </div>
        </nav>
      ) : null}

      <CurriculumDrawer
        open={drawerOpen}
        theorems={theorems}
        progress={state.progress}
        activeTheoremId={activeTheorem?.id ?? null}
        onClose={() => setDrawerOpen(false)}
        onSelectTheorem={handleSelectTheorem}
        onExportBackup={() => store.exportBackupJson()}
        onImportBackup={(raw) => store.importBackupJson(raw)}
      />
    </div>
  );
}
