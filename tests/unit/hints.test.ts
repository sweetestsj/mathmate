import { describe, expect, it } from 'vitest';
import {
  canRevealMoreHints,
  computeMaxHintTier,
  getHintLabel,
  getRevealHintActionLabel,
  isHintTierVisible,
  normalizeHintTier,
  revealNextHint,
} from '../../src/core/hints';
import type { HintTier } from '../../src/core/types';

describe('hints state machine', () => {
  it('advances one tier at a time and clamps cleanly at tier 4', () => {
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
});
