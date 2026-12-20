import { describe, expect, it } from 'vitest';
import {
  canRevealFullProof,
  canRevealMoreHints,
  canRevealNextIncrementalHint,
  computeMaxHintTier,
  getHintLabel,
  getRevealHintActionLabel,
  HINT_TIERS,
  isFullProofVisible,
  isHintTierVisible,
  MAX_HINT_TIER,
  MAX_INCREMENTAL_HINT_TIER,
  normalizeHintTier,
  revealNextHint,
  revealNextIncrementalHint,
} from '../../src/core/hints';
import type { HintTier } from '../../src/core/types';

describe('hints state machine', () => {
  it('preserves tier constants and advances one tier at a time up to tier 4', () => {
    expect(HINT_TIERS).toEqual([0, 1, 2, 3, 4]);
    expect(MAX_HINT_TIER).toBe(4);
    expect(MAX_INCREMENTAL_HINT_TIER).toBe(3);

    expect(revealNextHint(0)).toBe(1);
    expect(revealNextHint(1)).toBe(2);
    expect(revealNextHint(2)).toBe(3);
    expect(revealNextHint(3)).toBe(4);
    expect(revealNextHint(4)).toBe(4);
  });

  it('normalizes invalid tiers fail-closed without throwing', () => {
    expect(normalizeHintTier(-3)).toBe(0);
    expect(normalizeHintTier(99)).toBe(4);
    expect(normalizeHintTier(2.5)).toBe(0);
    expect(normalizeHintTier(Number.NaN)).toBe(0);
    expect(normalizeHintTier('3')).toBe(0);
    expect(normalizeHintTier(null)).toBe(0);

    expect(revealNextHint(-10 as HintTier)).toBe(1);
    expect(revealNextHint(99 as HintTier)).toBe(4);
    expect(revealNextHint(Number.NaN as HintTier)).toBe(1);
  });

  it('enforces monotonic max hint depth', () => {
    expect(computeMaxHintTier(0, 1)).toBe(1);
    expect(computeMaxHintTier(1, 3)).toBe(3);
    expect(computeMaxHintTier(3, 1)).toBe(3);
    expect(computeMaxHintTier(4, 2)).toBe(4);
    expect(computeMaxHintTier(2, 4)).toBe(4);
    expect(computeMaxHintTier('bad' as unknown as HintTier, 2)).toBe(2);
  });

  it('provides labels and visibility predicates for every tier', () => {
    expect(getHintLabel(0)).toBe('No Hints');
    expect(getHintLabel(1)).toBe('Hint I · Direction');
    expect(getHintLabel(2)).toBe('Hint II · Key Idea');
    expect(getHintLabel(3)).toBe('Hint III · Proof Outline');
    expect(getHintLabel(4)).toBe('Full Proof & Takeaway');
    expect(getHintLabel(999 as HintTier)).toBe('Full Proof & Takeaway');
    expect(getHintLabel('invalid' as unknown as HintTier)).toBe('No Hints');

    expect(getRevealHintActionLabel(0)).toContain('Hint I');
    expect(getRevealHintActionLabel(3)).toContain('Full Proof');
    expect(getRevealHintActionLabel(4)).toBe('Full Proof Revealed');

    expect(canRevealMoreHints(0)).toBe(true);
    expect(canRevealMoreHints(3)).toBe(true);
    expect(canRevealMoreHints(4)).toBe(false);

    expect(isHintTierVisible(2, 1)).toBe(true);
    expect(isHintTierVisible(2, 2)).toBe(true);
    expect(isHintTierVisible(2, 3)).toBe(false);
  });

  it('advances incremental hints 0 -> 1 -> 2 -> 3 and clamps fail-closed at 3', () => {
    expect(revealNextIncrementalHint(0)).toBe(1);
    expect(revealNextIncrementalHint(1)).toBe(2);
    expect(revealNextIncrementalHint(2)).toBe(3);
    expect(revealNextIncrementalHint(3)).toBe(3);
    expect(revealNextIncrementalHint(4)).toBe(3);

    expect(revealNextIncrementalHint(-10 as HintTier)).toBe(1);
    expect(revealNextIncrementalHint(99 as HintTier)).toBe(3);
    expect(revealNextIncrementalHint(2.5 as HintTier)).toBe(1);
    expect(revealNextIncrementalHint(Number.NaN as HintTier)).toBe(1);
    expect(revealNextIncrementalHint('2' as unknown as HintTier)).toBe(1);
    expect(revealNextIncrementalHint(null as unknown as HintTier)).toBe(1);
  });

  it('tracks incremental hint availability independently from Full Proof visibility', () => {
    expect(canRevealNextIncrementalHint(0)).toBe(true);
    expect(canRevealNextIncrementalHint(1, false)).toBe(true);
    expect(canRevealNextIncrementalHint(2, false)).toBe(true);
    expect(canRevealNextIncrementalHint(3, false)).toBe(false);
    expect(canRevealNextIncrementalHint(4, false)).toBe(false);

    expect(canRevealNextIncrementalHint(0, true)).toBe(false);
    expect(canRevealNextIncrementalHint(1, true)).toBe(false);
    expect(canRevealNextIncrementalHint(2, true)).toBe(false);
    expect(canRevealNextIncrementalHint(3, true)).toBe(false);

    // Fail-closed invalid tier inputs
    expect(canRevealNextIncrementalHint(-5 as HintTier)).toBe(true);
    expect(canRevealNextIncrementalHint(Number.NaN as HintTier)).toBe(true);
    expect(canRevealNextIncrementalHint('3' as unknown as HintTier)).toBe(true);
    expect(canRevealNextIncrementalHint(null as unknown as HintTier)).toBe(true);
    expect(canRevealNextIncrementalHint(99 as HintTier)).toBe(false);
    expect(canRevealNextIncrementalHint(-5 as HintTier, true)).toBe(false);
  });

  it('computes Full Proof visibility and revealability with fail-closed normalization', () => {
    for (const tier of [0, 1, 2, 3] as const) {
      expect(isFullProofVisible(tier)).toBe(false);
      expect(isFullProofVisible(tier, false)).toBe(false);
      expect(canRevealFullProof(tier)).toBe(true);
      expect(canRevealFullProof(tier, false)).toBe(true);

      expect(isFullProofVisible(tier, true)).toBe(true);
      expect(canRevealFullProof(tier, true)).toBe(false);
    }

    expect(isFullProofVisible(4)).toBe(true);
    expect(isFullProofVisible(4, false)).toBe(true);
    expect(canRevealFullProof(4)).toBe(false);
    expect(canRevealFullProof(4, false)).toBe(false);

    // Fail-closed invalid inputs
    expect(isFullProofVisible(-3 as HintTier)).toBe(false);
    expect(isFullProofVisible(2.5 as HintTier)).toBe(false);
    expect(isFullProofVisible(Number.NaN as HintTier)).toBe(false);
    expect(isFullProofVisible('4' as unknown as HintTier)).toBe(false);
    expect(isFullProofVisible(null as unknown as HintTier)).toBe(false);
    expect(canRevealFullProof('4' as unknown as HintTier)).toBe(true);

    expect(isFullProofVisible('4' as unknown as HintTier, true)).toBe(true);
    expect(canRevealFullProof('4' as unknown as HintTier, true)).toBe(false);
    expect(isFullProofVisible(99 as HintTier)).toBe(true);
    expect(canRevealFullProof(99 as HintTier)).toBe(false);
  });
});
