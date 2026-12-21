import type { HintTier, Theorem } from './types';

export const HINT_TIERS: readonly HintTier[] = [0, 1, 2, 3, 4] as const;
export const MAX_HINT_TIER: HintTier = 4;
export const MAX_INCREMENTAL_HINT_TIER = 3 as const;

const HINT_LABELS: Record<HintTier, string> = {
  0: 'No Hints',
  1: 'Hint I · Direction',
  2: 'Hint II · Key Idea',
  3: 'Hint III · Proof Outline',
  4: 'Full Proof & Takeaway',
};

const HINT_REVEAL_ACTION_LABELS: Record<HintTier, string> = {
  0: 'Reveal Hint I · Direction',
  1: 'Reveal Hint II · Key Idea',
  2: 'Reveal Hint III · Proof Outline',
  3: 'Reveal Full Proof & Takeaway',
  4: 'Full Proof Revealed',
};

export const INITIAL_COLLAPSED_HINTS: Readonly<Record<1 | 2 | 3, boolean>> = Object.freeze({
  1: false,
  2: false,
  3: false,
});

/**
 * Normalizes untrusted hint tier values into a valid HintTier (0..4).
 * Fails closed to 0 on non-number, NaN, non-integer, or negative inputs;
 * clamps finite integers > 4 down to 4.
 */
export function normalizeHintTier(tier: unknown): HintTier {
  if (typeof tier !== 'number' || !Number.isInteger(tier)) {
    return 0;
  }
  if (tier <= 0) return 0;
  if (tier >= 4) return 4;
  return tier as HintTier;
}

/**
 * Advances the progressive hint ladder by exactly one step:
 * 0 -> 1 -> 2 -> 3 -> 4 -> 4 (clamped cleanly at tier 4).
 */
export function revealNextHint(currentTier: HintTier): HintTier {
  const normalized = normalizeHintTier(currentTier);
  if (normalized >= MAX_HINT_TIER) {
    return MAX_HINT_TIER;
  }
  return (normalized + 1) as HintTier;
}

/**
 * Advances only the incremental hint tiers (0 -> 1 -> 2 -> 3),
 * clamped at MAX_INCREMENTAL_HINT_TIER (3) via fail-closed normalization.
 */
export function revealNextIncrementalHint(currentTier: HintTier): HintTier {
  const normalized = normalizeHintTier(currentTier);
  if (normalized >= MAX_INCREMENTAL_HINT_TIER) {
    return MAX_INCREMENTAL_HINT_TIER;
  }
  return (normalized + 1) as HintTier;
}

/**
 * Computes the monotonic maximum hint depth reached for a theorem.
 */
export function computeMaxHintTier(existing: HintTier, revealed: HintTier): HintTier {
  const left = normalizeHintTier(existing);
  const right = normalizeHintTier(revealed);
  return (left >= right ? left : right) as HintTier;
}

export function getHintLabel(tier: HintTier): string {
  return HINT_LABELS[normalizeHintTier(tier)];
}

export function getRevealHintActionLabel(currentTier: HintTier): string {
  return HINT_REVEAL_ACTION_LABELS[normalizeHintTier(currentTier)];
}

export function getFullProofActionLabel(fullProofVisible: boolean): string {
  return fullProofVisible === true
    ? 'Hide Full Proof & Takeaway'
    : 'Reveal Full Proof & Takeaway';
}

export function hasExamProof(
  theorem: Pick<Theorem, 'examProof'> | null | undefined,
): boolean {
  if (!theorem || typeof theorem !== 'object') return false;
  return typeof theorem.examProof === 'string' && theorem.examProof.trim().length > 0;
}

export function getExamProofActionLabel(examProofVisible: boolean): string {
  return examProofVisible === true
    ? 'Hide Exam Proof (Symbolic)'
    : 'Reveal Exam Proof (Symbolic)';
}

export function toggleHintCollapsed(
  collapsed: Readonly<Record<1 | 2 | 3, boolean>>,
  tier: 1 | 2 | 3,
): Record<1 | 2 | 3, boolean> {
  const safe = collapsed && typeof collapsed === 'object' ? collapsed : INITIAL_COLLAPSED_HINTS;
  const next: Record<1 | 2 | 3, boolean> = {
    1: safe[1] === true,
    2: safe[2] === true,
    3: safe[3] === true,
  };
  if (tier === 1 || tier === 2 || tier === 3) {
    next[tier] = !next[tier];
  }
  return next;
}

export function canRevealMoreHints(currentTier: HintTier): boolean {
  return normalizeHintTier(currentTier) < MAX_HINT_TIER;
}

export function canRevealNextIncrementalHint(
  currentTier: HintTier,
  _fullProofVisible?: boolean,
): boolean {
  return normalizeHintTier(currentTier) < MAX_INCREMENTAL_HINT_TIER;
}

export function isFullProofVisible(
  currentTier: HintTier,
  fullProofVisible?: boolean,
): boolean {
  if (typeof fullProofVisible === 'boolean') {
    return fullProofVisible;
  }
  return normalizeHintTier(currentTier) >= MAX_HINT_TIER;
}

export function canRevealFullProof(
  currentTier: HintTier,
  fullProofVisible?: boolean,
): boolean {
  return !isFullProofVisible(currentTier, fullProofVisible);
}

export function isHintTierVisible(currentTier: HintTier, targetTier: 1 | 2 | 3 | 4): boolean {
  return normalizeHintTier(currentTier) >= targetTier;
}
