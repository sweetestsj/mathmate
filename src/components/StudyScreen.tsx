import { useMemo, useRef, useState, useSyncExternalStore } from 'react';
import {
  getAxiomById,
  getAxiomCategoryMeta,
  getTheoremsUsingAxiom,
  isValidAxiomCategory,
  resolveDefinitionTarget,
  type AxiomCategoryFilter,
} from '../core/axioms';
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
  buildPrerequisiteLineage,
  clearDrillDown,
  getUnderlyingProofCount,
  jumpToDrillDownIndex,
  popDrillDown,
  pushDrillDown,
} from '../core/drilldown';
import {
  areHistoryStatesEquivalent,
  createHistoryState,
  type MathmateHistoryAxiomState,
  type MathmateHistoryState,
} from '../core/history';
import {
  hasExamProof,
  INITIAL_COLLAPSED_HINTS,
  MAX_HINT_TIER,
  normalizeHintTier,
  toggleHintCollapsed,
} from '../core/hints';
import {
  getOppositeFamilyTheme,
  getThemeMeta,
  isDarkTheme,
  type AxiomEntry,
  type FontScale,
  type HintTier,
  type ProgressMap,
  type Theorem,
  type TheoremStatus,
} from '../core/types';
import { useAppHistory } from '../hooks/useAppHistory';
import { useWakeLock } from '../hooks/useWakeLock';
import { mathmateStore, useMathmateStore, type MathmateStore } from '../state/store';
import { AxiomView, type AxiomViewTarget } from './AxiomView';
import { BedrocksView } from './BedrocksView';
import { CurriculumDrawer } from './CurriculumDrawer';
import { HintLadder } from './HintLadder';
import { MathText } from './MathText';
import { ProofLineage } from './ProofLineage';

const EMPTY_AXIOMS: readonly AxiomEntry[] = [];
const EMPTY_DRILL_STACK: readonly string[] = [];

const FONT_SCALE_CYCLE: Record<FontScale, FontScale> = {
  standard: 'large',
  large: 'compact',
  compact: 'standard',
};

const FONT_SCALE_LABELS: Record<FontScale, string> = {
  compact: 'Compact',
  standard: 'Standard',
  large: 'Large',
};

type AxiomViewState = {
  mode: 'drilldown' | 'browse';
  externalNavGen: number;
  originTheoremId: string | null;
  returnToBedrocksCategory: AxiomCategoryFilter | null;
  target: AxiomViewTarget;
};

type BedrocksViewState = {
  category: AxiomCategoryFilter;
  externalNavGen: number;
};

function getHistoryBedrocksCategory(
  axiomView: AxiomViewState | null,
  bedrocksView: BedrocksViewState | null,
): AxiomCategoryFilter | null {
  if (axiomView) {
    return axiomView.mode === 'browse' ? axiomView.returnToBedrocksCategory : null;
  }
  return bedrocksView?.category ?? null;
}

function toHistoryAxiomState(
  target: AxiomViewTarget,
  mode: 'drilldown' | 'browse',
): MathmateHistoryAxiomState {
  if (target.kind === 'axiom') {
    return {
      kind: 'axiom',
      axiomId: target.axiom.id,
      mode,
    };
  }
  return {
    kind: 'local-definition',
    sourceTheoremId: target.sourceTheoremId,
    term: target.definition.term,
    body: target.definition.body,
  };
}

export interface StudyScreenProps {
  theorems: readonly Theorem[];
  axioms?: readonly AxiomEntry[];
  store?: MathmateStore;
}

interface TheoremWorkspaceProps {
  theorems: readonly Theorem[];
  axioms: readonly AxiomEntry[];
  theorem: Theorem;
  theoremIndex: ReadonlyMap<string, Theorem>;
  progress: Readonly<ProgressMap>;
  onDrillDown: (theoremId: string) => void;
  onOpenAxiom: (target: AxiomViewTarget) => void;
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

function getStatusMeta(
  status: TheoremStatus,
): { label: string; dotClass: string; textClass: string } | null {
  if (status === 'solved') {
    return {
      label: 'Solved',
      dotClass: 'bg-[var(--paper-solved)]',
      textClass: 'text-[var(--paper-solved)]',
    };
  }
  if (status === 'with-hints') {
    return {
      label: 'With Hints',
      dotClass: 'bg-[var(--paper-accent)]',
      textClass: 'text-[var(--paper-accent)]',
    };
  }
  if (status === 'revisit') {
    return {
      label: 'Revisit',
      dotClass: 'bg-[var(--paper-revisit)]',
      textClass: 'text-[var(--paper-revisit)]',
    };
  }
  return null;
}

function TheoremWorkspace({
  theorems,
  axioms,
  theorem,
  theoremIndex,
  progress,
  onDrillDown,
  onOpenAxiom,
  onRevealHint,
}: TheoremWorkspaceProps) {
  // Keyed by theorem.id in parent, so all local workspace state resets on every theorem switch
  const [definitionsOpen, setDefinitionsOpen] = useState(false);
  const [hintTier, setHintTier] = useState<HintTier>(0);
  const [collapsedHints, setCollapsedHints] = useState<Record<1 | 2 | 3, boolean>>(() => ({
    ...INITIAL_COLLAPSED_HINTS,
  }));
  const [fullProofVisible, setFullProofVisible] = useState(false);
  const [examProofVisible, setExamProofVisible] = useState(false);

  const record = progress[theorem.id];
  const currentStatus = record?.status ?? 'unseen';
  const maxReachedTier = record?.maxHintTier ?? 0;

  const resolvedDefinitions = useMemo(
    () =>
      theorem.definitions.map((def) => ({
        def,
        target: resolveDefinitionTarget(theorem, def, theorems, theoremIndex, axioms),
      })),
    [theorem, theorems, theoremIndex, axioms],
  );

  const resolvedPrerequisites = useMemo(
    () =>
      theorem.prerequisites
        .map((id) => theoremIndex.get(id))
        .filter((item): item is Theorem => Boolean(item))
        .map((prereq) => ({
          theorem: prereq,
          underlyingCount: getUnderlyingProofCount(prereq, theoremIndex),
        })),
    [theorem, theoremIndex],
  );

  const prerequisiteLineage = useMemo(
    () => buildPrerequisiteLineage(theorem, theoremIndex, theorems, axioms),
    [theorem, theoremIndex, theorems, axioms],
  );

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

  const handleToggleExamProof = (): void => {
    if (!hasExamProof(theorem)) return;
    const next = !examProofVisible;
    setExamProofVisible(next);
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

        <h1 className="reading-title mb-4 leading-[1.3] font-normal text-[var(--paper-ink)]">
          <MathText text={theorem.title} />
        </h1>

        <div className="reading-body leading-[1.75] text-[var(--paper-ink)]">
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
            {resolvedDefinitions.length > 0 ? (
              <ul className="space-y-2.5">
                {resolvedDefinitions.map(({ def, target }, idx) => {
                  if (target && target.kind === 'theorem') {
                    const targetLabel = getTheoremNumberLabel(target.theorem);
                    const targetStatus = getStatusMeta(progress[target.theorem.id]?.status ?? 'unseen');
                    return (
                      <li key={`${idx}:${def.term}`}>
                        <button
                          type="button"
                          onClick={() => onDrillDown(target.theorem.id)}
                          aria-label={`Practice underlying proof: ${targetLabel} · ${target.theorem.title}`}
                          className="group block w-full min-h-[44px] rounded-xl border border-[var(--paper-border)] bg-[var(--paper-card)] px-3.5 py-3 text-left transition-colors hover:border-[var(--paper-accent)] active:bg-[var(--paper-elevated)]"
                        >
                          <span className="flex flex-wrap items-start justify-between gap-x-2.5 gap-y-1">
                            <span className="reading-def-term min-w-0 font-semibold text-[var(--paper-ink)] transition-colors group-hover:text-[var(--paper-accent)]">
                              <MathText text={def.term} />
                            </span>
                            <span className="font-ui mt-0.5 flex shrink-0 items-center gap-1.5 text-[0.7rem]">
                              {targetStatus ? (
                                <span
                                  className={`inline-flex items-center gap-1 whitespace-nowrap font-medium ${targetStatus.textClass}`}
                                >
                                  <span
                                    aria-hidden="true"
                                    className={`h-1.5 w-1.5 rounded-full ${targetStatus.dotClass}`}
                                  />
                                  {targetStatus.label}
                                </span>
                              ) : null}
                              <span className="whitespace-nowrap font-semibold tracking-wide text-[var(--paper-accent)]">
                                {targetLabel}
                              </span>
                              <svg
                                width="14"
                                height="14"
                                viewBox="0 0 24 24"
                                fill="none"
                                stroke="currentColor"
                                strokeWidth="2"
                                strokeLinecap="round"
                                strokeLinejoin="round"
                                aria-hidden="true"
                                className="shrink-0 text-[var(--paper-muted)] transition-colors group-hover:text-[var(--paper-accent)]"
                              >
                                <path d="m9 18 6-6-6-6" />
                              </svg>
                            </span>
                          </span>
                          <span className="reading-def-body mt-1 block leading-[1.6] text-[var(--paper-muted)]">
                            <MathText text={def.body} />
                          </span>
                        </button>
                      </li>
                    );
                  }

                  if (target && target.kind === 'axiom') {
                    const isAxiom = target.axiom.kind === 'axiom';
                    return (
                      <li key={`${idx}:${def.term}`}>
                        <button
                          type="button"
                          onClick={() => onOpenAxiom({ kind: 'axiom', axiom: target.axiom })}
                          aria-label={`View bedrock ${isAxiom ? 'axiom' : 'definition'}: ${def.term}`}
                          className="group block w-full min-h-[44px] rounded-xl border border-[var(--paper-border)] bg-[var(--paper-card)] px-3.5 py-3 text-left transition-colors hover:border-[var(--paper-accent)] active:bg-[var(--paper-elevated)]"
                        >
                          <span className="flex flex-wrap items-start justify-between gap-x-2.5 gap-y-1">
                            <span className="reading-def-term min-w-0 font-semibold text-[var(--paper-ink)] transition-colors group-hover:text-[var(--paper-accent)]">
                              <MathText text={def.term} />
                            </span>
                            <span className="font-ui mt-0.5 flex shrink-0 items-center gap-1.5 text-[0.68rem]">
                              <span
                                className={`whitespace-nowrap rounded-full px-2 py-0.5 font-semibold tracking-wider ${
                                  isAxiom
                                    ? 'bg-[var(--paper-accent-soft)] text-[var(--paper-accent)]'
                                    : 'border border-[var(--paper-border)] bg-[var(--paper-bg)] text-[var(--paper-muted)]'
                                }`}
                              >
                                {isAxiom ? 'AXIOM' : 'DEFINITION'}
                              </span>
                              <svg
                                width="14"
                                height="14"
                                viewBox="0 0 24 24"
                                fill="none"
                                stroke="currentColor"
                                strokeWidth="2"
                                strokeLinecap="round"
                                strokeLinejoin="round"
                                aria-hidden="true"
                                className="shrink-0 text-[var(--paper-muted)] transition-colors group-hover:text-[var(--paper-accent)]"
                              >
                                <path d="m9 18 6-6-6-6" />
                              </svg>
                            </span>
                          </span>
                          <span className="reading-def-body mt-1 block leading-[1.6] text-[var(--paper-muted)]">
                            <MathText text={def.body} />
                          </span>
                        </button>
                      </li>
                    );
                  }

                  if (target && target.kind === 'local-definition') {
                    return (
                      <li key={`${idx}:${def.term}`}>
                        <button
                          type="button"
                          onClick={() =>
                            onOpenAxiom({
                              kind: 'local-definition',
                              definition: def,
                              sourceTheoremId: theorem.id,
                            })
                          }
                          aria-label={`View bedrock definition: ${def.term}`}
                          className="group block w-full min-h-[44px] rounded-xl border border-[var(--paper-border)] bg-[var(--paper-card)] px-3.5 py-3 text-left transition-colors hover:border-[var(--paper-accent)] active:bg-[var(--paper-elevated)]"
                        >
                          <span className="flex flex-wrap items-start justify-between gap-x-2.5 gap-y-1">
                            <span className="reading-def-term min-w-0 font-semibold text-[var(--paper-ink)] transition-colors group-hover:text-[var(--paper-accent)]">
                              <MathText text={def.term} />
                            </span>
                            <span className="font-ui mt-0.5 flex shrink-0 items-center gap-1.5 text-[0.68rem]">
                              <span className="whitespace-nowrap rounded-full border border-[var(--paper-border)] bg-[var(--paper-bg)] px-2 py-0.5 font-semibold tracking-wider text-[var(--paper-muted)]">
                                DEFINITION
                              </span>
                              <svg
                                width="14"
                                height="14"
                                viewBox="0 0 24 24"
                                fill="none"
                                stroke="currentColor"
                                strokeWidth="2"
                                strokeLinecap="round"
                                strokeLinejoin="round"
                                aria-hidden="true"
                                className="shrink-0 text-[var(--paper-muted)] transition-colors group-hover:text-[var(--paper-accent)]"
                              >
                                <path d="m9 18 6-6-6-6" />
                              </svg>
                            </span>
                          </span>
                          <span className="reading-def-body mt-1 block leading-[1.6] text-[var(--paper-muted)]">
                            <MathText text={def.body} />
                          </span>
                        </button>
                      </li>
                    );
                  }

                  return (
                    <li key={`${idx}:${def.term}`} className="px-0.5 py-1">
                      <div className="reading-def-term font-semibold text-[var(--paper-ink)]">
                        <MathText text={def.term} />
                      </div>
                      <div className="reading-def-body mt-0.5 leading-[1.65] text-[var(--paper-muted)]">
                        <MathText text={def.body} />
                      </div>
                    </li>
                  );
                })}
              </ul>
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
                  {resolvedPrerequisites.map(({ theorem: prereq, underlyingCount }) => {
                    const prereqLabel = getTheoremNumberLabel(prereq);
                    const prereqStatus = getStatusMeta(progress[prereq.id]?.status ?? 'unseen');
                    const depthLabel =
                      underlyingCount === 0 ? 'Base proof' : `${underlyingCount} deeper`;

                    return (
                      <button
                        key={prereq.id}
                        type="button"
                        onClick={() => onDrillDown(prereq.id)}
                        className="font-ui flex min-h-[44px] max-w-full flex-col items-start justify-center gap-0.5 rounded-xl border border-[var(--paper-border)] bg-[var(--paper-card)] px-3 py-2 text-left text-xs text-[var(--paper-ink)] transition-colors hover:border-[var(--paper-accent)] hover:text-[var(--paper-accent)]"
                      >
                        <span className="max-w-full">
                          <span className="font-semibold text-[var(--paper-accent)]">
                            {prereqLabel}
                          </span>
                          {' · '}
                          <MathText text={prereq.title} />
                        </span>
                        <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[0.68rem] text-[var(--paper-muted)]">
                          <span>{depthLabel}</span>
                          {prereqStatus ? (
                            <span
                              className={`inline-flex items-center gap-1 font-medium ${prereqStatus.textClass}`}
                            >
                              <span
                                aria-hidden="true"
                                className={`h-1.5 w-1.5 rounded-full ${prereqStatus.dotClass}`}
                              />
                              {prereqStatus.label}
                            </span>
                          ) : null}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            ) : null}

            <ProofLineage
              lineage={prerequisiteLineage}
              theoremIndex={theoremIndex}
              progress={progress}
              onDrillDown={onDrillDown}
              onDrillDownAxiom={(axiom) => onOpenAxiom({ kind: 'axiom', axiom })}
            />
          </div>
        ) : null}
      </section>

      <HintLadder
        theorem={theorem}
        tier={hintTier}
        maxReachedTier={maxReachedTier}
        fullProofVisible={fullProofVisible}
        examProofVisible={examProofVisible}
        collapsedHints={collapsedHints}
        onRevealNext={handleRevealNext}
        onToggleFullProof={handleToggleFullProof}
        onToggleExamProof={handleToggleExamProof}
        onToggleHint={handleToggleHint}
        onHideAllHints={handleHideAllHints}
      />
    </>
  );
}

export function StudyScreen({
  theorems,
  axioms = EMPTY_AXIOMS,
  store = mathmateStore,
}: StudyScreenProps) {
  const state = useMathmateStore(undefined, store);
  const wakeLock = useWakeLock(state.settings.wakeLockPreferred);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const drawerOpenRef = useRef(false);
  const [drillState, setDrillState] = useState<{
    theoremId: string | null;
    externalNavGen: number;
    stack: string[];
  }>({ theoremId: null, externalNavGen: 0, stack: [] });
  const [axiomViewState, setAxiomViewState] = useState<AxiomViewState | null>(null);
  const [bedrocksViewState, setBedrocksViewState] = useState<BedrocksViewState | null>(null);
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

  const externalNavGen = useSyncExternalStore(
    store.subscribe,
    () => store.getExternalNavGeneration?.() ?? 0,
    () => store.getExternalNavGeneration?.() ?? 0,
  );
  const drillStack =
    activeTheorem &&
    drillState.theoremId === activeTheorem.id &&
    drillState.externalNavGen === externalNavGen
      ? drillState.stack
      : EMPTY_DRILL_STACK;

  const activeAxiomView =
    axiomViewState &&
    axiomViewState.externalNavGen === externalNavGen &&
    (axiomViewState.mode === 'browse' ||
      (activeTheorem && axiomViewState.originTheoremId === activeTheorem.id))
      ? axiomViewState
      : null;

  const activeBedrocksView =
    bedrocksViewState && bedrocksViewState.externalNavGen === externalNavGen
      ? bedrocksViewState
      : null;

  const axiomUsageCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const axiom of axioms) {
      counts.set(
        axiom.id,
        getTheoremsUsingAxiom(axiom, theorems, theoremIndex, axioms).length,
      );
    }
    return counts;
  }, [axioms, theorems, theoremIndex]);

  const axiomOriginTheorem = useMemo(() => {
    if (!activeAxiomView) return null;
    if (activeAxiomView.originTheoremId) {
      return theoremIndex.get(activeAxiomView.originTheoremId) ?? activeTheorem;
    }
    return activeTheorem;
  }, [activeAxiomView, theoremIndex, activeTheorem]);

  const activeAxiomUsedInTheorems = useMemo(() => {
    if (!activeAxiomView || activeAxiomView.target.kind !== 'axiom') return [];
    return getTheoremsUsingAxiom(
      activeAxiomView.target.axiom,
      theorems,
      theoremIndex,
      axioms,
    );
  }, [activeAxiomView, theorems, theoremIndex, axioms]);

  const drillAncestors = useMemo(
    () =>
      drillStack
        .map((id, stackIndex) => {
          const item = theoremIndex.get(id);
          return item ? { stackIndex, theorem: item } : null;
        })
        .filter(
          (entry): entry is { stackIndex: number; theorem: Theorem } => entry !== null,
        ),
    [drillStack, theoremIndex],
  );

  const endReached = Boolean(activeTheorem && endReachedForId === activeTheorem.id);

  const sectionTotal = useMemo(() => {
    if (!activeTheorem) return 0;
    const key = getSectionKey(activeTheorem);
    return key ? getSectionTheorems(theorems, key).length : 0;
  }, [activeTheorem, theorems]);

  const isDark = isDarkTheme(state.settings.theme);
  const currentThemeMeta = getThemeMeta(state.settings.theme);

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

  const resolveValidPop = (
    stack: readonly string[],
  ): { targetId: string | null; nextStack: string[] } => {
    let cursor = popDrillDown(stack);
    while (cursor.targetId && !theoremIndex.has(cursor.targetId)) {
      cursor = popDrillDown(cursor.nextStack);
    }
    return cursor;
  };

  const currentHistoryState = useMemo<MathmateHistoryState | null>(() => {
    if (!activeTheorem) return null;
    return createHistoryState({
      theoremId: activeTheorem.id,
      drillStack,
      axiom: activeAxiomView
        ? toHistoryAxiomState(activeAxiomView.target, activeAxiomView.mode)
        : null,
      bedrocksCategory: getHistoryBedrocksCategory(activeAxiomView, activeBedrocksView),
      drawerOpen,
    });
  }, [activeTheorem, drillStack, activeAxiomView, activeBedrocksView, drawerOpen]);

  const restoreContextRef = useRef({
    activeTheorem,
    drillStack,
    activeAxiomView,
    activeBedrocksView,
    theoremIndex,
    axioms,
    externalNavGen,
    store,
  });
  restoreContextRef.current = {
    activeTheorem,
    drillStack,
    activeAxiomView,
    activeBedrocksView,
    theoremIndex,
    axioms,
    externalNavGen,
    store,
  };

  const handleRestoreHistory = (parsed: MathmateHistoryState): void => {
    const ctx = restoreContextRef.current;
    const prevTheoremId = ctx.activeTheorem?.id ?? null;
    const resolvedTheoremId =
      parsed.theoremId !== null && ctx.theoremIndex.has(parsed.theoremId)
        ? parsed.theoremId
        : prevTheoremId;

    const sanitizedStack: string[] = [];
    if (resolvedTheoremId !== null) {
      const seen = new Set<string>([resolvedTheoremId]);
      for (const id of parsed.drillStack) {
        if (!ctx.theoremIndex.has(id) || seen.has(id)) continue;
        seen.add(id);
        sanitizedStack.push(id);
      }
    }

    let restoredAxiomView: AxiomViewState | null = null;
    if (parsed.axiom && resolvedTheoremId !== null) {
      if (parsed.axiom.kind === 'axiom') {
        const axiom = getAxiomById(ctx.axioms, parsed.axiom.axiomId);
        if (axiom) {
          restoredAxiomView = {
            mode: parsed.axiom.mode,
            externalNavGen: ctx.externalNavGen,
            originTheoremId: resolvedTheoremId,
            returnToBedrocksCategory:
              parsed.axiom.mode === 'browse' ? parsed.bedrocksCategory : null,
            target: { kind: 'axiom', axiom },
          };
        }
      } else if (
        ctx.theoremIndex.has(parsed.axiom.sourceTheoremId) &&
        parsed.axiom.sourceTheoremId === resolvedTheoremId
      ) {
        restoredAxiomView = {
          mode: 'drilldown',
          externalNavGen: ctx.externalNavGen,
          originTheoremId: parsed.axiom.sourceTheoremId,
          returnToBedrocksCategory: null,
          target: {
            kind: 'local-definition',
            sourceTheoremId: parsed.axiom.sourceTheoremId,
            definition: {
              term: parsed.axiom.term,
              body: parsed.axiom.body,
            },
          },
        };
      }
    }

    const restoredBedrocksView: BedrocksViewState | null =
      parsed.bedrocksCategory !== null
        ? {
            category: parsed.bedrocksCategory,
            externalNavGen: ctx.externalNavGen,
          }
        : null;

    const prevComparable = createHistoryState({
      theoremId: prevTheoremId,
      drillStack: ctx.drillStack,
      axiom: ctx.activeAxiomView
        ? toHistoryAxiomState(ctx.activeAxiomView.target, ctx.activeAxiomView.mode)
        : null,
      bedrocksCategory: getHistoryBedrocksCategory(
        ctx.activeAxiomView,
        ctx.activeBedrocksView,
      ),
      drawerOpen: false,
    });
    const nextComparable = createHistoryState({
      theoremId: resolvedTheoremId,
      drillStack: sanitizedStack,
      axiom: restoredAxiomView
        ? toHistoryAxiomState(restoredAxiomView.target, restoredAxiomView.mode)
        : null,
      bedrocksCategory: getHistoryBedrocksCategory(
        restoredAxiomView,
        restoredBedrocksView,
      ),
      drawerOpen: false,
    });
    const viewChanged = !areHistoryStatesEquivalent(prevComparable, nextComparable);

    drawerOpenRef.current = parsed.drawerOpen;
    setDrawerOpen(parsed.drawerOpen);
    setAxiomViewState(restoredAxiomView);
    setBedrocksViewState(restoredBedrocksView);
    setDrillState({
      theoremId: resolvedTheoremId,
      externalNavGen: ctx.externalNavGen,
      stack: sanitizedStack,
    });
    setEndReachedForId(null);

    if (resolvedTheoremId && resolvedTheoremId !== prevTheoremId) {
      void ctx.store.setCurrentTheorem(resolvedTheoremId);
    }
    if (viewChanged) {
      scrollToTopCleanly();
    }
  };

  const appHistory = useAppHistory({
    currentState: currentHistoryState,
    externalNavGen,
    onRestore: handleRestoreHistory,
  });

  const handleOpenDrawer = (): void => {
    if (drawerOpenRef.current) return;
    drawerOpenRef.current = true;
    setDrawerOpen(true);
    if (activeTheorem) {
      appHistory.pushState(
        createHistoryState({
          theoremId: activeTheorem.id,
          drillStack,
          axiom: activeAxiomView
            ? toHistoryAxiomState(activeAxiomView.target, activeAxiomView.mode)
            : null,
          bedrocksCategory: getHistoryBedrocksCategory(activeAxiomView, activeBedrocksView),
          drawerOpen: true,
        }),
      );
    }
  };

  const handleCloseDrawer = (): void => {
    if (!drawerOpenRef.current) return;
    drawerOpenRef.current = false;
    setDrawerOpen(false);
    if (activeTheorem) {
      appHistory.popToState(
        createHistoryState({
          theoremId: activeTheorem.id,
          drillStack,
          axiom: activeAxiomView
            ? toHistoryAxiomState(activeAxiomView.target, activeAxiomView.mode)
            : null,
          bedrocksCategory: getHistoryBedrocksCategory(activeAxiomView, activeBedrocksView),
          drawerOpen: false,
        }),
        1,
      );
    }
  };

  const handleJumpToTheorem = (theoremId: string): void => {
    drawerOpenRef.current = false;
    setDrawerOpen(false);
    setAxiomViewState(null);
    setBedrocksViewState(null);
    setDrillState({ theoremId: null, externalNavGen, stack: clearDrillDown() });
    setEndReachedForId(null);
    void store.setCurrentTheorem(theoremId);
    if (theoremIndex.has(theoremId)) {
      appHistory.replaceFromDrawer(
        createHistoryState({
          theoremId,
          drillStack: [],
          axiom: null,
          bedrocksCategory: null,
          drawerOpen: false,
        }),
      );
    }
    scrollToTopCleanly();
  };

  const handleOpenAxiomDrillDown = (target: AxiomViewTarget): void => {
    if (!activeTheorem) return;
    setBedrocksViewState(null);
    setAxiomViewState({
      mode: 'drilldown',
      externalNavGen,
      originTheoremId: activeTheorem.id,
      returnToBedrocksCategory: null,
      target,
    });
    appHistory.pushState(
      createHistoryState({
        theoremId: activeTheorem.id,
        drillStack,
        axiom: toHistoryAxiomState(target, 'drilldown'),
        bedrocksCategory: null,
        drawerOpen: false,
      }),
    );
    scrollToTopCleanly();
  };

  const handleSelectAxiomFromDrawer = (axiomId: string): void => {
    const axiom = getAxiomById(axioms, axiomId);
    if (!axiom) return;
    const target: AxiomViewTarget = { kind: 'axiom', axiom };
    drawerOpenRef.current = false;
    setDrawerOpen(false);
    setBedrocksViewState(null);
    setAxiomViewState({
      mode: 'browse',
      externalNavGen,
      originTheoremId: activeTheorem?.id ?? null,
      returnToBedrocksCategory: null,
      target,
    });
    if (activeTheorem) {
      appHistory.replaceFromDrawer(
        createHistoryState({
          theoremId: activeTheorem.id,
          drillStack,
          axiom: toHistoryAxiomState(target, 'browse'),
          bedrocksCategory: null,
          drawerOpen: false,
        }),
      );
    }
    scrollToTopCleanly();
  };

  const handleOpenBedrocksView = (): void => {
    drawerOpenRef.current = false;
    setDrawerOpen(false);
    setAxiomViewState(null);
    setBedrocksViewState({ category: 'all', externalNavGen });
    if (activeTheorem) {
      const bedrocksAllState = createHistoryState({
        theoremId: activeTheorem.id,
        drillStack,
        axiom: null,
        bedrocksCategory: 'all',
        drawerOpen: false,
      });
      const existingBedrocksCategory =
        activeAxiomView?.returnToBedrocksCategory ??
        (activeAxiomView === null ? activeBedrocksView?.category ?? null : null);

      if (existingBedrocksCategory !== null) {
        const backSteps = activeAxiomView !== null ? 2 : 1;
        const priorBedrocksState = createHistoryState({
          theoremId: activeTheorem.id,
          drillStack,
          axiom: null,
          bedrocksCategory: existingBedrocksCategory,
          drawerOpen: false,
        });
        appHistory.popToState(priorBedrocksState, backSteps);
        if (existingBedrocksCategory !== 'all') {
          appHistory.replaceState(bedrocksAllState);
        }
      } else {
        appHistory.replaceFromDrawer(bedrocksAllState);
      }
    }
    scrollToTopCleanly();
  };

  const handleSelectBedrocksCategory = (category: AxiomCategoryFilter): void => {
    const normalizedCategory: AxiomCategoryFilter =
      category === 'all' || isValidAxiomCategory(category) ? category : 'all';
    setBedrocksViewState({ category: normalizedCategory, externalNavGen });
    if (activeTheorem) {
      appHistory.replaceState(
        createHistoryState({
          theoremId: activeTheorem.id,
          drillStack,
          axiom: null,
          bedrocksCategory: normalizedCategory,
          drawerOpen: false,
        }),
      );
    }
  };

  const handleSelectAxiomFromBedrocks = (axiomId: string): void => {
    const axiom = getAxiomById(axioms, axiomId);
    if (!axiom) return;
    const returnCategory = activeBedrocksView?.category ?? 'all';
    const target: AxiomViewTarget = { kind: 'axiom', axiom };
    setAxiomViewState({
      mode: 'browse',
      externalNavGen,
      originTheoremId: activeTheorem?.id ?? null,
      returnToBedrocksCategory: returnCategory,
      target,
    });
    if (activeTheorem) {
      appHistory.pushState(
        createHistoryState({
          theoremId: activeTheorem.id,
          drillStack,
          axiom: toHistoryAxiomState(target, 'browse'),
          bedrocksCategory: returnCategory,
          drawerOpen: false,
        }),
      );
    }
    scrollToTopCleanly();
  };

  const handleCloseBedrocksView = (): void => {
    setBedrocksViewState(null);
    if (activeTheorem) {
      appHistory.popToState(
        createHistoryState({
          theoremId: activeTheorem.id,
          drillStack,
          axiom: null,
          bedrocksCategory: null,
          drawerOpen: false,
        }),
        1,
      );
    }
    scrollToTopCleanly();
  };

  const handleCloseAxiomView = (): void => {
    const returnCategory = activeAxiomView?.returnToBedrocksCategory ?? null;
    setAxiomViewState(null);
    if (returnCategory !== null) {
      setBedrocksViewState({ category: returnCategory, externalNavGen });
    }
    if (activeTheorem) {
      appHistory.popToState(
        createHistoryState({
          theoremId: activeTheorem.id,
          drillStack,
          axiom: null,
          bedrocksCategory: returnCategory,
          drawerOpen: false,
        }),
        1,
      );
    }
    scrollToTopCleanly();
  };

  const handleDrillDown = (targetTheoremId: string): void => {
    if (!activeTheorem || !theoremIndex.has(targetTheoremId)) return;
    const nextStack = pushDrillDown(drillStack, activeTheorem.id, targetTheoremId);
    setAxiomViewState(null);
    setBedrocksViewState(null);
    setDrillState({
      theoremId: targetTheoremId,
      externalNavGen,
      stack: nextStack,
    });
    setEndReachedForId(null);
    void store.setCurrentTheorem(targetTheoremId);
    appHistory.pushState(
      createHistoryState({
        theoremId: targetTheoremId,
        drillStack: nextStack,
        axiom: null,
        bedrocksCategory: null,
        drawerOpen: false,
      }),
    );
    scrollToTopCleanly();
  };

  const handleReturnDrillDown = (): void => {
    setAxiomViewState(null);
    setBedrocksViewState(null);
    const { targetId, nextStack } = resolveValidPop(drillStack);
    setDrillState({ theoremId: targetId, externalNavGen, stack: nextStack });
    setEndReachedForId(null);
    if (targetId) {
      void store.setCurrentTheorem(targetId);
      appHistory.popToState(
        createHistoryState({
          theoremId: targetId,
          drillStack: nextStack,
          axiom: null,
          bedrocksCategory: null,
          drawerOpen: false,
        }),
        Math.max(1, drillStack.length - nextStack.length),
      );
      scrollToTopCleanly();
    }
  };

  const handleJumpDrillDown = (index: number): void => {
    const hadAxiom = activeAxiomView !== null;
    setAxiomViewState(null);
    setBedrocksViewState(null);
    const { targetId, nextStack } = jumpToDrillDownIndex(drillStack, index);
    if (!targetId || !theoremIndex.has(targetId)) {
      setDrillState({ theoremId: null, externalNavGen, stack: clearDrillDown() });
      return;
    }
    setDrillState({ theoremId: targetId, externalNavGen, stack: nextStack });
    setEndReachedForId(null);
    void store.setCurrentTheorem(targetId);
    appHistory.popToState(
      createHistoryState({
        theoremId: targetId,
        drillStack: nextStack,
        axiom: null,
        bedrocksCategory: null,
        drawerOpen: false,
      }),
      Math.max(1, (hadAxiom ? 1 : 0) + (drillStack.length - index)),
    );
    scrollToTopCleanly();
  };

  const handleImportBackup = async (raw: unknown) => {
    const result = await store.importBackupJson(raw);
    if (result.ok) {
      const nextNavGen = store.getExternalNavGeneration?.() ?? externalNavGen;
      setAxiomViewState(null);
      setBedrocksViewState(null);
      setDrillState({ theoremId: null, externalNavGen: nextNavGen, stack: clearDrillDown() });
      setEndReachedForId(null);
    }
    return result;
  };

  const handleOutcome = (status: Exclude<TheoremStatus, 'unseen'>): void => {
    if (!activeTheorem) return;

    void store.setTheoremStatus(activeTheorem.id, status);

    if (drillStack.length > 0) {
      const { targetId, nextStack } = resolveValidPop(drillStack);
      setDrillState({ theoremId: targetId, externalNavGen, stack: nextStack });
      if (targetId) {
        setEndReachedForId(null);
        void store.setCurrentTheorem(targetId);
        appHistory.popToState(
          createHistoryState({
            theoremId: targetId,
            drillStack: nextStack,
            axiom: null,
            drawerOpen: false,
          }),
          Math.max(1, drillStack.length - nextStack.length),
        );
        scrollToTopCleanly();
        return;
      }
    }

    const updatedSnapshot = store.getSnapshot();
    const next = getNextTheorem(theorems, updatedSnapshot.progress, activeTheorem.id);

    if (next && next.id !== activeTheorem.id) {
      setEndReachedForId(null);
      void store.setCurrentTheorem(next.id);
      appHistory.pushState(
        createHistoryState({
          theoremId: next.id,
          drillStack: [],
          axiom: null,
          drawerOpen: false,
        }),
      );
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
        <div className="mx-auto flex max-w-2xl items-center justify-between gap-1.5 sm:gap-2 px-2.5 sm:px-4 py-2">
          <button
            type="button"
            onClick={handleOpenDrawer}
            aria-label="Current section, open curriculum map"
            className="font-ui flex min-h-[44px] min-w-0 items-center gap-1 sm:gap-1.5 rounded-lg px-2 py-1.5 text-left text-xs font-medium tracking-wide text-[var(--paper-muted)] transition-colors hover:bg-[var(--paper-card)] hover:text-[var(--paper-ink)]"
          >
            <span className="truncate">
              {activeAxiomView
                ? activeAxiomView.target.kind === 'axiom'
                  ? `Axioms · ${getAxiomCategoryMeta(activeAxiomView.target.axiom.category)?.shortLabel ?? 'Foundations'}`
                  : 'Bedrock Definition'
                : activeBedrocksView
                  ? activeBedrocksView.category === 'all'
                    ? 'Bedrocks & Axioms'
                    : `Bedrocks · ${getAxiomCategoryMeta(activeBedrocksView.category)?.shortLabel ?? 'All'}`
                  : activeTheorem
                    ? getHeaderLabel(activeTheorem, sectionTotal)
                    : 'Mathmate'}
            </span>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="shrink-0 opacity-70">
              <path d="m6 9 6 6 6-6" />
            </svg>
          </button>

          <div className="flex shrink-0 items-center gap-0.5 sm:gap-1">
            {/* Reading Size Quick Cycle */}
            <button
              type="button"
              aria-label={`Reading size: ${FONT_SCALE_LABELS[state.settings.fontScale]}. Tap to switch size.`}
              title={`Reading size: ${FONT_SCALE_LABELS[state.settings.fontScale]}`}
              onClick={() =>
                void store.setFontScale(FONT_SCALE_CYCLE[state.settings.fontScale])
              }
              className={`relative flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg transition-colors hover:bg-[var(--paper-card)] ${
                state.settings.fontScale !== 'standard'
                  ? 'text-[var(--paper-accent)]'
                  : 'text-[var(--paper-muted)] hover:text-[var(--paper-ink)]'
              }`}
            >
              <span
                aria-hidden="true"
                className="font-book text-[15px] font-medium leading-none tracking-tight"
              >
                Aa
              </span>
              {state.settings.fontScale !== 'standard' ? (
                <span
                  aria-hidden="true"
                  className="font-ui absolute right-1.5 top-2 text-[9px] font-bold leading-none"
                >
                  {state.settings.fontScale === 'large' ? '+' : '−'}
                </span>
              ) : null}
            </button>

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
              title={`Theme: ${currentThemeMeta.label} (${isDark ? 'switch to light paper' : 'switch to dark charcoal'})`}
              aria-pressed={isDark}
              onClick={() => void store.setTheme(getOppositeFamilyTheme(state.settings.theme))}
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
              onClick={handleOpenDrawer}
              className="relative flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg text-[var(--paper-muted)] transition-colors hover:bg-[var(--paper-card)] hover:text-[var(--paper-ink)]"
            >
              <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z" />
                <path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z" />
              </svg>
              {reviewCount > 0 ? (
                <span
                  aria-hidden="true"
                  className="font-ui absolute right-1.5 top-1.5 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-[var(--paper-accent)] px-1 text-[10px] font-semibold leading-none text-[var(--paper-accent-ink)]"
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
        ) : activeAxiomView ? (
          <AxiomView
            target={activeAxiomView.target}
            mode={activeAxiomView.mode}
            originTheorem={axiomOriginTheorem}
            drillAncestors={activeAxiomView.mode === 'drilldown' ? drillAncestors : []}
            usedInTheorems={activeAxiomUsedInTheorems}
            progress={state.progress}
            returnLabel={
              activeAxiomView.returnToBedrocksCategory !== null
                ? 'Back to Bedrocks & Axioms'
                : undefined
            }
            onBack={handleCloseAxiomView}
            onJumpToAncestor={handleJumpDrillDown}
            onSelectTheorem={handleJumpToTheorem}
          />
        ) : activeBedrocksView ? (
          <BedrocksView
            axioms={axioms}
            selectedCategory={activeBedrocksView.category}
            axiomUsageCounts={axiomUsageCounts}
            originTheorem={activeTheorem}
            onSelectCategory={handleSelectBedrocksCategory}
            onSelectAxiom={handleSelectAxiomFromBedrocks}
            onBack={handleCloseBedrocksView}
          />
        ) : activeTheorem ? (
          <>
            {drillAncestors.length > 0 ? (() => {
              const parentEntry = drillAncestors[drillAncestors.length - 1]!;
              const parentLabel = getTheoremNumberLabel(parentEntry.theorem);
              return (
                <nav
                  aria-label="Proof drill-down breadcrumb"
                  className="mb-3 rounded-xl border border-[var(--paper-border)] bg-[var(--paper-card)] px-3 py-2 sm:px-4"
                >
                  <div className="flex items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={handleReturnDrillDown}
                      aria-label={`Return to ${parentLabel} · ${parentEntry.theorem.title}`}
                      className="font-ui inline-flex min-h-[44px] min-w-0 items-center gap-1.5 rounded-lg px-2 py-1.5 text-left text-xs sm:text-sm font-medium text-[var(--paper-accent)] transition-colors hover:bg-[var(--paper-elevated)] hover:text-[var(--paper-accent-hover)]"
                    >
                      <svg
                        width="16"
                        height="16"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        aria-hidden="true"
                        className="shrink-0"
                      >
                        <path d="m15 18-6-6 6-6" />
                      </svg>
                      <span className="truncate">Return to {parentLabel}</span>
                    </button>
                    <span className="textbook-label shrink-0 text-[var(--paper-muted)]">
                      Drilling down
                    </span>
                  </div>

                  {drillAncestors.length >= 2 ? (
                    <ol className="font-ui mt-1 flex max-w-full flex-wrap items-center gap-1 border-t border-[var(--paper-border)] pt-1.5 text-xs text-[var(--paper-muted)]">
                      {drillAncestors.map((entry) => {
                        const label = getTheoremNumberLabel(entry.theorem);
                        return (
                          <li
                            key={`${entry.stackIndex}:${entry.theorem.id}`}
                            className="flex shrink-0 items-center gap-1"
                          >
                            <button
                              type="button"
                              onClick={() => handleJumpDrillDown(entry.stackIndex)}
                              aria-label={`Jump back to ${label} · ${entry.theorem.title}`}
                              className="min-h-[44px] whitespace-nowrap rounded-lg px-2 py-1 text-left transition-colors hover:bg-[var(--paper-elevated)] hover:text-[var(--paper-accent)]"
                            >
                              {label}
                            </button>
                            <span aria-hidden="true" className="opacity-60">
                              ›
                            </span>
                          </li>
                        );
                      })}
                      <li
                        aria-current="page"
                        className="shrink-0 whitespace-nowrap px-1.5 font-semibold text-[var(--paper-ink)]"
                      >
                        {getTheoremNumberLabel(activeTheorem)}
                      </li>
                    </ol>
                  ) : null}
                </nav>
              );
            })() : null}

            <TheoremWorkspace
              key={activeTheorem.id}
              theorems={theorems}
              axioms={axioms}
              theorem={activeTheorem}
              theoremIndex={theoremIndex}
              progress={state.progress}
              onDrillDown={handleDrillDown}
              onOpenAxiom={handleOpenAxiomDrillDown}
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
      {state.hydrated && activeAxiomView ? (() => {
        const fromBedrocks = activeAxiomView.returnToBedrocksCategory !== null;
        const targetLabel = axiomOriginTheorem
          ? getTheoremNumberLabel(axiomOriginTheorem)
          : null;
        const footerLabel = fromBedrocks
          ? 'Back to Bedrocks & Axioms'
          : activeAxiomView.mode === 'drilldown' && targetLabel
            ? `Back to ${targetLabel}`
            : targetLabel
              ? `Return to ${targetLabel}`
              : 'Return to Study';

        return (
          <nav
            aria-label="Axiom navigation controls"
            className="fixed inset-x-0 bottom-0 z-20 border-t border-[var(--paper-border)] bg-[var(--paper-bg)]/95 backdrop-blur-sm"
          >
            <div className="font-ui mx-auto flex max-w-2xl items-center px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
              <button
                type="button"
                onClick={handleCloseAxiomView}
                className="flex w-full min-h-[48px] items-center justify-center gap-2 rounded-xl border border-[var(--paper-border)] bg-[var(--paper-card)] px-4 py-2.5 text-sm font-medium text-[var(--paper-ink)] transition-colors hover:border-[var(--paper-accent)] hover:text-[var(--paper-accent)] active:scale-[0.99]"
              >
                <svg
                  width="16"
                  height="16"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                  className="shrink-0"
                >
                  <path d="m15 18-6-6 6-6" />
                </svg>
                <span>{footerLabel}</span>
              </button>
            </div>
          </nav>
        );
      })() : state.hydrated && activeBedrocksView ? (() => {
        const targetLabel = activeTheorem
          ? getTheoremNumberLabel(activeTheorem)
          : null;
        const footerLabel = targetLabel ? `Return to ${targetLabel}` : 'Return to Study';

        return (
          <nav
            aria-label="Bedrocks reference navigation controls"
            className="fixed inset-x-0 bottom-0 z-20 border-t border-[var(--paper-border)] bg-[var(--paper-bg)]/95 backdrop-blur-sm"
          >
            <div className="font-ui mx-auto flex max-w-2xl items-center px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
              <button
                type="button"
                onClick={handleCloseBedrocksView}
                className="flex w-full min-h-[48px] items-center justify-center gap-2 rounded-xl border border-[var(--paper-border)] bg-[var(--paper-card)] px-4 py-2.5 text-sm font-medium text-[var(--paper-ink)] transition-colors hover:border-[var(--paper-accent)] hover:text-[var(--paper-accent)] active:scale-[0.99]"
              >
                <svg
                  width="16"
                  height="16"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                  className="shrink-0"
                >
                  <path d="m15 18-6-6 6-6" />
                </svg>
                <span>{footerLabel}</span>
              </button>
            </div>
          </nav>
        );
      })() : state.hydrated && activeTheorem ? (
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
              className="flex-1 min-h-[48px] rounded-xl bg-[var(--paper-accent)] px-3 py-2.5 text-sm font-semibold text-[var(--paper-accent-ink)] transition-colors hover:bg-[var(--paper-accent-hover)] active:scale-[0.99]"
            >
              Solved
            </button>
          </div>
        </nav>
      ) : null}

      <CurriculumDrawer
        open={drawerOpen}
        theorems={theorems}
        axioms={axioms}
        progress={state.progress}
        activeTheoremId={activeTheorem?.id ?? null}
        activeAxiomId={
          activeAxiomView?.target.kind === 'axiom' ? activeAxiomView.target.axiom.id : null
        }
        theme={state.settings.theme}
        onSelectTheme={(nextTheme) => void store.setTheme(nextTheme)}
        fontScale={state.settings.fontScale}
        onSelectFontScale={(scale) => void store.setFontScale(scale)}
        onClose={handleCloseDrawer}
        onSelectTheorem={handleJumpToTheorem}
        onSelectAxiom={handleSelectAxiomFromDrawer}
        onOpenAllBedrocks={handleOpenBedrocksView}
        onExportBackup={() => store.exportBackupJson()}
        onImportBackup={handleImportBackup}
      />
    </div>
  );
}
