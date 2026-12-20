import {
  canRevealFullProof,
  canRevealNextIncrementalHint,
  getRevealHintActionLabel,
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
  onRevealNext: (nextTier: HintTier) => void;
  onRevealFullProof?: () => void;
}

const TIER_TITLES: Record<1 | 2 | 3, string> = {
  1: 'HINT I — DIRECTION',
  2: 'HINT II — KEY IDEA',
  3: 'HINT III — PROOF OUTLINE',
};

export function HintLadder({
  theorem,
  tier,
  maxReachedTier,
  fullProofVisible = false,
  onRevealNext,
  onRevealFullProof,
}: HintLadderProps) {
  const normalizedTier = normalizeHintTier(tier);
  const proofVisible = isFullProofVisible(normalizedTier, fullProofVisible);
  const showIncrementalButton = canRevealNextIncrementalHint(normalizedTier, proofVisible);
  const showFullProofButton = canRevealFullProof(normalizedTier, proofVisible);
  const nextIncrementalTier = revealNextIncrementalHint(normalizedTier);

  const handleRevealIncrementalClick = (): void => {
    if (!showIncrementalButton) return;
    onRevealNext(nextIncrementalTier);
  };

  const handleRevealFullProofClick = (): void => {
    if (!showFullProofButton) return;
    if (onRevealFullProof) {
      onRevealFullProof();
    } else {
      onRevealNext(MAX_HINT_TIER);
    }
  };

  return (
    <section aria-label="Progressive hints" className="mt-5 space-y-3">
      {normalizedTier === 0 && !proofVisible && maxReachedTier > 0 ? (
        <p className="font-ui text-xs text-[var(--paper-muted)] px-1">
          Hints start hidden for paper practice (previously reached tier {maxReachedTier}/4).
        </p>
      ) : null}

      {([1, 2, 3] as const).map((targetTier) => {
        if (!isHintTierVisible(normalizedTier, targetTier)) return null;
        const hintBody = theorem.hints[targetTier - 1] ?? '';
        return (
          <div
            key={targetTier}
            className="rounded-xl border border-[var(--paper-border)] bg-[var(--paper-card)] px-4 py-3.5 sm:px-5"
          >
            <div className="textbook-label mb-1.5 text-[var(--paper-accent)]">
              {TIER_TITLES[targetTier]}
            </div>
            <div className="text-[1rem] leading-[1.7] text-[var(--paper-ink)]">
              <MathText text={hintBody} paragraphs />
            </div>
          </div>
        );
      })}

      {proofVisible ? (
        <div className="rounded-xl border border-[var(--paper-border)] bg-[var(--paper-card)] px-4 py-4 sm:px-5 space-y-4">
          <div>
            <div className="textbook-label mb-2 text-[var(--paper-accent)]">
              FULL PROOF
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

      {showIncrementalButton || showFullProofButton ? (
        <div className="space-y-2.5">
          {showIncrementalButton ? (
            <button
              type="button"
              onClick={handleRevealIncrementalClick}
              className="font-ui flex w-full min-h-[44px] items-center justify-between rounded-xl border border-[var(--paper-border)] bg-[var(--paper-elevated)] px-4 py-3 text-left text-sm font-medium text-[var(--paper-ink)] transition-colors hover:border-[var(--paper-accent)] hover:text-[var(--paper-accent)] active:scale-[0.995]"
            >
              <span>{getRevealHintActionLabel(normalizedTier)}</span>
              <span className="textbook-label text-[var(--paper-muted)]" aria-hidden="true">
                {nextIncrementalTier}/{MAX_INCREMENTAL_HINT_TIER}
              </span>
            </button>
          ) : null}

          {showFullProofButton ? (
            <button
              type="button"
              onClick={handleRevealFullProofClick}
              className={`font-ui flex w-full min-h-[44px] items-center justify-between rounded-xl border px-4 py-3 text-left text-sm font-medium text-[var(--paper-accent)] transition-colors hover:border-[var(--paper-accent)] hover:bg-[var(--paper-accent-soft)] active:scale-[0.995] ${
                showIncrementalButton
                  ? 'border-[var(--paper-accent)]/35 bg-[var(--paper-card)]'
                  : 'border-[var(--paper-accent)]/45 bg-[var(--paper-elevated)]'
              }`}
            >
              <span>{getRevealHintActionLabel(MAX_INCREMENTAL_HINT_TIER)}</span>
            </button>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
