import {
  canRevealFullProof,
  canRevealNextIncrementalHint,
  getExamProofActionLabel,
  getFullProofActionLabel,
  getRevealHintActionLabel,
  hasExamProof,
  INITIAL_COLLAPSED_HINTS,
  isFullProofVisible,
  isHintTierVisible,
  MAX_HINT_TIER,
  MAX_INCREMENTAL_HINT_TIER,
  normalizeHintTier,
  revealNextIncrementalHint,
} from '../core/hints';
import type { HintTier, Theorem } from '../core/types';
import { MathText } from './MathText';

export interface HintLadderProps {
  theorem: Theorem;
  tier: HintTier;
  maxReachedTier: HintTier;
  fullProofVisible?: boolean;
  examProofVisible?: boolean;
  collapsedHints?: Readonly<Record<1 | 2 | 3, boolean>>;
  onRevealNext: (nextTier: HintTier) => void;
  onRevealFullProof?: () => void;
  onToggleFullProof?: () => void;
  onToggleExamProof?: () => void;
  onToggleHint?: (tier: 1 | 2 | 3) => void;
  onHideAllHints?: () => void;
}

const TIER_TITLES: Record<1 | 2 | 3, string> = {
  1: 'HINT I — DIRECTION',
  2: 'HINT II — KEY IDEA',
  3: 'HINT III — PROOF OUTLINE',
};

function ChevronIcon({ expanded }: { expanded: boolean }) {
  return (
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
      className={`shrink-0 transition-transform ${expanded ? 'rotate-180' : ''}`}
    >
      <path d="m6 9 6 6 6-6" />
    </svg>
  );
}

export function HintLadder({
  theorem,
  tier,
  maxReachedTier,
  fullProofVisible,
  examProofVisible,
  collapsedHints = INITIAL_COLLAPSED_HINTS,
  onRevealNext,
  onRevealFullProof,
  onToggleFullProof,
  onToggleExamProof,
  onToggleHint,
  onHideAllHints,
}: HintLadderProps) {
  const normalizedTier = normalizeHintTier(tier);
  const proofVisible = isFullProofVisible(normalizedTier, fullProofVisible);
  const examAvailable = hasExamProof(theorem);
  const examVisible = examAvailable && examProofVisible === true;
  const canToggleExamProof = Boolean(onToggleExamProof);
  const showIncrementalButton = canRevealNextIncrementalHint(normalizedTier);
  const canRevealProof = canRevealFullProof(normalizedTier, fullProofVisible);
  const canHideProof = Boolean(onToggleFullProof);
  const showHideHintsButton = normalizedTier > 0 && Boolean(onHideAllHints);
  const nextIncrementalTier = revealNextIncrementalHint(normalizedTier);

  const handleRevealIncrementalClick = (): void => {
    if (!showIncrementalButton) return;
    onRevealNext(nextIncrementalTier);
  };

  const handleToggleFullProofClick = (): void => {
    if (onToggleFullProof) {
      onToggleFullProof();
      return;
    }
    if (!canRevealProof) return;
    if (onRevealFullProof) {
      onRevealFullProof();
    } else {
      onRevealNext(MAX_HINT_TIER);
    }
  };

  return (
    <section aria-label="Progressive hints" className="mt-5 space-y-3">
      {normalizedTier === 0 && !proofVisible && !examVisible && maxReachedTier > 0 ? (
        <p className="font-ui text-xs text-[var(--paper-muted)] px-1">
          Hints start hidden for paper practice (previously reached tier {maxReachedTier}/4).
        </p>
      ) : null}

      {([1, 2, 3] as const).map((targetTier) => {
        if (!isHintTierVisible(normalizedTier, targetTier)) return null;
        const hintBody = theorem.hints[targetTier - 1] ?? '';
        const isCollapsed = collapsedHints[targetTier] === true;
        const panelId = `hint-panel-${targetTier}`;
        return (
          <div
            key={targetTier}
            className="rounded-xl border border-[var(--paper-border)] bg-[var(--paper-card)] overflow-hidden"
          >
            <button
              type="button"
              aria-expanded={!isCollapsed}
              aria-controls={panelId}
              onClick={() => onToggleHint?.(targetTier)}
              className="flex w-full min-h-[44px] items-center justify-between gap-2 px-4 py-2.5 sm:px-5 text-left transition-colors hover:bg-[var(--paper-elevated)]"
            >
              <span className="textbook-label text-[var(--paper-accent)]">
                {TIER_TITLES[targetTier]}
              </span>
              <span className="font-ui inline-flex shrink-0 items-center gap-1 text-xs font-medium text-[var(--paper-muted)]">
                <span>{isCollapsed ? 'Show' : 'Hide'}</span>
                <ChevronIcon expanded={!isCollapsed} />
              </span>
            </button>
            {!isCollapsed ? (
              <div
                id={panelId}
                className="border-t border-[var(--paper-border)] px-4 py-3.5 sm:px-5 text-[1rem] leading-[1.7] text-[var(--paper-ink)]"
              >
                <MathText text={hintBody} paragraphs />
              </div>
            ) : null}
          </div>
        );
      })}

      {showIncrementalButton || showHideHintsButton ? (
        <div
          className={
            showIncrementalButton
              ? 'flex flex-wrap items-stretch gap-2'
              : 'flex justify-end'
          }
        >
          {showIncrementalButton ? (
            <button
              type="button"
              onClick={handleRevealIncrementalClick}
              className="font-ui flex flex-1 min-w-[200px] min-h-[44px] items-center justify-between gap-2 rounded-xl border border-[var(--paper-border)] bg-[var(--paper-elevated)] px-3.5 sm:px-4 py-3 text-left text-sm font-medium text-[var(--paper-ink)] transition-colors hover:border-[var(--paper-accent)] hover:text-[var(--paper-accent)] active:scale-[0.995]"
            >
              <span>{getRevealHintActionLabel(normalizedTier)}</span>
              <span className="textbook-label shrink-0 text-[var(--paper-muted)]" aria-hidden="true">
                {nextIncrementalTier}/{MAX_INCREMENTAL_HINT_TIER}
              </span>
            </button>
          ) : null}

          {showHideHintsButton ? (
            <button
              type="button"
              aria-label="Hide all hints"
              onClick={() => onHideAllHints?.()}
              className="font-ui inline-flex shrink-0 min-h-[44px] items-center justify-center whitespace-nowrap rounded-xl border border-[var(--paper-border)] bg-[var(--paper-card)] px-3.5 py-2.5 text-xs font-medium text-[var(--paper-muted)] transition-colors hover:border-[var(--paper-accent)] hover:text-[var(--paper-accent)] active:scale-[0.995]"
            >
              Hide hints
            </button>
          ) : null}
        </div>
      ) : null}

      {proofVisible ? (
        <div
          id="full-proof-panel"
          className="rounded-xl border border-[var(--paper-border)] bg-[var(--paper-card)] px-4 py-4 sm:px-5 space-y-4"
        >
          <div>
            <div className="mb-2 flex items-center justify-between gap-2">
              <div className="textbook-label text-[var(--paper-accent)]">
                FULL PROOF
              </div>
              {canHideProof ? (
                <button
                  type="button"
                  aria-label="Hide Full Proof"
                  onClick={handleToggleFullProofClick}
                  className="font-ui -my-2 -mr-1.5 inline-flex min-h-[44px] shrink-0 items-center gap-1 rounded-lg px-2.5 text-xs font-medium text-[var(--paper-muted)] transition-colors hover:bg-[var(--paper-elevated)] hover:text-[var(--paper-accent)]"
                >
                  <span>Hide</span>
                  <ChevronIcon expanded />
                </button>
              ) : null}
            </div>
            <div className="text-[1.02rem] leading-[1.75] text-[var(--paper-ink)]">
              <MathText text={theorem.proof} paragraphs />
            </div>
          </div>

          <div className="rounded-lg border border-[var(--paper-accent)]/35 bg-[var(--paper-accent-soft)] px-4 py-3">
            <div className="textbook-label mb-1 text-[var(--paper-accent)]">
              TAKEAWAY
            </div>
            <div className="text-[0.98rem] leading-[1.65] text-[var(--paper-ink)]">
              <MathText text={theorem.takeaway} />
            </div>
          </div>
        </div>
      ) : null}

      <button
        type="button"
        aria-expanded={proofVisible}
        aria-controls={proofVisible ? 'full-proof-panel' : undefined}
        disabled={proofVisible && !canHideProof}
        onClick={handleToggleFullProofClick}
        className={`font-ui flex w-full min-h-[44px] items-center justify-between gap-2 rounded-xl border px-4 py-3 text-left text-sm font-medium transition-colors active:scale-[0.995] disabled:opacity-60 disabled:pointer-events-none ${
          proofVisible
            ? 'border-[var(--paper-border)] bg-[var(--paper-elevated)] text-[var(--paper-muted)] hover:border-[var(--paper-accent)] hover:text-[var(--paper-accent)]'
            : showIncrementalButton
              ? 'border-[var(--paper-accent)]/35 bg-[var(--paper-card)] text-[var(--paper-accent)] hover:border-[var(--paper-accent)] hover:bg-[var(--paper-accent-soft)]'
              : 'border-[var(--paper-accent)]/45 bg-[var(--paper-elevated)] text-[var(--paper-accent)] hover:border-[var(--paper-accent)] hover:bg-[var(--paper-accent-soft)]'
        }`}
      >
        <span>{getFullProofActionLabel(proofVisible)}</span>
        <ChevronIcon expanded={proofVisible} />
      </button>

      {examVisible ? (
        <div
          id="exam-proof-panel"
          className="min-w-0 rounded-xl border border-[var(--paper-border)] bg-[var(--paper-card)] px-4 py-4 sm:px-5 space-y-3"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="textbook-label text-[var(--paper-accent)]">
              EXAM PROOF · SYMBOLIC
            </div>
            {canToggleExamProof ? (
              <button
                type="button"
                aria-label="Hide Exam Proof"
                onClick={onToggleExamProof}
                className="font-ui -my-2 -mr-1.5 inline-flex min-h-[44px] shrink-0 items-center gap-1 rounded-lg px-2.5 text-xs font-medium text-[var(--paper-muted)] transition-colors hover:bg-[var(--paper-elevated)] hover:text-[var(--paper-accent)]"
              >
                <span>Hide</span>
                <ChevronIcon expanded />
              </button>
            ) : null}
          </div>
          <div className="min-w-0 text-[1.02rem] leading-[1.75] text-[var(--paper-ink)]">
            <MathText text={theorem.examProof!} paragraphs />
          </div>
        </div>
      ) : null}

      {examAvailable ? (
        <button
          type="button"
          aria-expanded={examVisible}
          aria-controls={examVisible ? 'exam-proof-panel' : undefined}
          disabled={!canToggleExamProof}
          onClick={onToggleExamProof}
          className={`font-ui flex w-full min-h-[44px] items-center justify-between gap-2 rounded-xl border px-4 py-3 text-left text-sm font-medium transition-colors active:scale-[0.995] disabled:opacity-60 disabled:pointer-events-none ${
            examVisible
              ? 'border-[var(--paper-border)] bg-[var(--paper-elevated)] text-[var(--paper-muted)] hover:border-[var(--paper-accent)] hover:text-[var(--paper-accent)]'
              : 'border-[var(--paper-accent)]/35 bg-[var(--paper-card)] text-[var(--paper-accent)] hover:border-[var(--paper-accent)] hover:bg-[var(--paper-accent-soft)]'
          }`}
        >
          <span>{getExamProofActionLabel(examVisible)}</span>
          <ChevronIcon expanded={examVisible} />
        </button>
      ) : null}
    </section>
  );
}
