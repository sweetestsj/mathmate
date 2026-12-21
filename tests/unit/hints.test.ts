import { describe, expect, it } from 'vitest';
import {
  canRevealFullProof,
  canRevealMoreHints,
  canRevealNextIncrementalHint,
  computeMaxHintTier,
  getExamProofActionLabel,
  getFullProofActionLabel,
  getHintLabel,
  getRevealHintActionLabel,
  hasExamProof,
  HINT_TIERS,
  INITIAL_COLLAPSED_HINTS,
  isFullProofVisible,
  isHintTierVisible,
  MAX_HINT_TIER,
  MAX_INCREMENTAL_HINT_TIER,
  normalizeHintTier,
  revealNextHint,
  revealNextIncrementalHint,
  toggleHintCollapsed,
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

    expect(getFullProofActionLabel(false)).toBe('Reveal Full Proof & Takeaway');
    expect(getFullProofActionLabel(true)).toBe('Hide Full Proof & Takeaway');
    expect(getFullProofActionLabel('true' as unknown as boolean)).toBe(
      'Reveal Full Proof & Takeaway',
    );
    expect(getFullProofActionLabel(null as unknown as boolean)).toBe(
      'Reveal Full Proof & Takeaway',
    );

    expect(getExamProofActionLabel(false)).toBe('Reveal Exam Proof (Symbolic)');
    expect(getExamProofActionLabel(true)).toBe('Hide Exam Proof (Symbolic)');
    expect(getExamProofActionLabel('true' as unknown as boolean)).toBe(
      'Reveal Exam Proof (Symbolic)',
    );
    expect(getExamProofActionLabel(null as unknown as boolean)).toBe(
      'Reveal Exam Proof (Symbolic)',
    );

    expect(hasExamProof({ examProof: '$$a = b.\\quad\\blacksquare$$' })).toBe(true);
    expect(hasExamProof({ examProof: '  $x$  ' })).toBe(true);
    expect(hasExamProof({})).toBe(false);
    expect(hasExamProof({ examProof: undefined })).toBe(false);
    expect(hasExamProof({ examProof: '' })).toBe(false);
    expect(hasExamProof({ examProof: '   \n\t  ' })).toBe(false);
    expect(hasExamProof({ examProof: 42 as unknown as string })).toBe(false);
    expect(hasExamProof(null)).toBe(false);
    expect(hasExamProof(undefined)).toBe(false);
    expect(hasExamProof('$$x$$' as unknown as { examProof?: string })).toBe(false);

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

  it('keeps incremental hints revealable even while Full Proof is unfolded', () => {
    expect(canRevealNextIncrementalHint(0)).toBe(true);
    expect(canRevealNextIncrementalHint(1, false)).toBe(true);
    expect(canRevealNextIncrementalHint(2, false)).toBe(true);
    expect(canRevealNextIncrementalHint(3, false)).toBe(false);
    expect(canRevealNextIncrementalHint(4, false)).toBe(false);

    expect(canRevealNextIncrementalHint(0, true)).toBe(true);
    expect(canRevealNextIncrementalHint(1, true)).toBe(true);
    expect(canRevealNextIncrementalHint(2, true)).toBe(true);
    expect(canRevealNextIncrementalHint(3, true)).toBe(false);
    expect(canRevealNextIncrementalHint(4, true)).toBe(false);

    // Fail-closed invalid tier inputs
    expect(canRevealNextIncrementalHint(-5 as HintTier)).toBe(true);
    expect(canRevealNextIncrementalHint(Number.NaN as HintTier)).toBe(true);
    expect(canRevealNextIncrementalHint('3' as unknown as HintTier)).toBe(true);
    expect(canRevealNextIncrementalHint(null as unknown as HintTier)).toBe(true);
    expect(canRevealNextIncrementalHint(99 as HintTier)).toBe(false);
    expect(canRevealNextIncrementalHint(-5 as HintTier, true)).toBe(true);
    expect(canRevealNextIncrementalHint(99 as HintTier, true)).toBe(false);
  });

  it('respects explicit Full Proof boolean overrides and falls back cleanly when omitted', () => {
    for (const tier of [0, 1, 2, 3] as const) {
      expect(isFullProofVisible(tier)).toBe(false);
      expect(isFullProofVisible(tier, false)).toBe(false);
      expect(canRevealFullProof(tier)).toBe(true);
      expect(canRevealFullProof(tier, false)).toBe(true);

      expect(isFullProofVisible(tier, true)).toBe(true);
      expect(canRevealFullProof(tier, true)).toBe(false);
    }

    // Explicit false allows folding Full Proof back even when tier >= 4
    expect(isFullProofVisible(4)).toBe(true);
    expect(isFullProofVisible(4, undefined)).toBe(true);
    expect(isFullProofVisible(4, false)).toBe(false);
    expect(isFullProofVisible(4, true)).toBe(true);
    expect(canRevealFullProof(4)).toBe(false);
    expect(canRevealFullProof(4, false)).toBe(true);
    expect(canRevealFullProof(4, true)).toBe(false);

    // Fail-closed invalid tier and non-boolean override inputs
    expect(isFullProofVisible(-3 as HintTier)).toBe(false);
    expect(isFullProofVisible(2.5 as HintTier)).toBe(false);
    expect(isFullProofVisible(Number.NaN as HintTier)).toBe(false);
    expect(isFullProofVisible('4' as unknown as HintTier)).toBe(false);
    expect(isFullProofVisible(null as unknown as HintTier)).toBe(false);
    expect(canRevealFullProof('4' as unknown as HintTier)).toBe(true);

    expect(isFullProofVisible('4' as unknown as HintTier, true)).toBe(true);
    expect(canRevealFullProof('4' as unknown as HintTier, true)).toBe(false);
    expect(isFullProofVisible(0, 'false' as unknown as boolean)).toBe(false);
    expect(isFullProofVisible(4, 'false' as unknown as boolean)).toBe(true);
    expect(isFullProofVisible(4, null as unknown as boolean)).toBe(true);
    expect(isFullProofVisible(99 as HintTier)).toBe(true);
    expect(isFullProofVisible(99 as HintTier, false)).toBe(false);
    expect(canRevealFullProof(99 as HintTier)).toBe(false);
    expect(canRevealFullProof(99 as HintTier, false)).toBe(true);
  });

  it('toggles individual collapsed hints immutably and fails closed on invalid input', () => {
    expect(Object.isFrozen(INITIAL_COLLAPSED_HINTS)).toBe(true);
    expect(INITIAL_COLLAPSED_HINTS).toEqual({ 1: false, 2: false, 3: false });

    const step1 = toggleHintCollapsed(INITIAL_COLLAPSED_HINTS, 1);
    expect(step1).toEqual({ 1: true, 2: false, 3: false });
    expect(INITIAL_COLLAPSED_HINTS).toEqual({ 1: false, 2: false, 3: false });

    const step2 = toggleHintCollapsed(step1, 3);
    expect(step2).toEqual({ 1: true, 2: false, 3: true });
    expect(step1).toEqual({ 1: true, 2: false, 3: false });

    const step3 = toggleHintCollapsed(step2, 1);
    expect(step3).toEqual({ 1: false, 2: false, 3: true });

    // Invalid tiers leave map normalized without stray keys or mutation
    expect(toggleHintCollapsed(step2, 4 as unknown as 1)).toEqual({ 1: true, 2: false, 3: true });
    expect(toggleHintCollapsed(step2, 0 as unknown as 1)).toEqual({ 1: true, 2: false, 3: true });
    expect(toggleHintCollapsed(step2, '1' as unknown as 1)).toEqual({ 1: true, 2: false, 3: true });
    expect(toggleHintCollapsed(null as unknown as Record<1 | 2 | 3, boolean>, 2)).toEqual({
      1: false,
      2: true,
      3: false,
    });
  });
});
