import { describe, expect, it } from 'vitest';
import {
  compareTheorems,
  createTheoremIndex,
  flattenPacks,
  getHeaderLabel,
  getNextTheorem,
  getNextUnfinishedTheorem,
  getReviewQueue,
  getSectionKey,
  getSectionMeta,
  getSectionTheorems,
  getSectionsSummary,
  getTheoremById,
  getTheoremNumberLabel,
  sortTheorems,
} from '../../src/core/curriculum';
import {
  ALL_SECTIONS,
  type CurriculumPack,
  type ProgressMap,
  type Theorem,
  type TrackId,
} from '../../src/core/types';

function makeTheorem(
  overrides: Partial<Theorem> & Pick<Theorem, 'id' | 'track' | 'level' | 'order'>,
): Theorem {
  return {
    title: `Title ${overrides.id}`,
    tags: ['test'],
    prerequisites: [],
    statement: 'Prove $x = x$.',
    definitions: [],
    hints: ['Dir', 'Key', 'Outline'],
    proof: 'Trivial.',
    takeaway: 'Reflexivity.',
    ...overrides,
  };
}

describe('curriculum core', () => {
  it('defines all 8 Main levels and 4 Side tracks in ALL_SECTIONS', () => {
    expect(ALL_SECTIONS).toHaveLength(12);
    const mainLevels = ALL_SECTIONS.filter((s) => s.track === 'main').map((s) => s.level);
    expect(mainLevels).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    const sideTracks = ALL_SECTIONS.filter((s) => s.track !== 'main').map((s) => s.track);
    expect(sideTracks).toEqual([
      'linear-algebra',
      'number-theory',
      'abstract-algebra',
      'topology',
    ]);
    for (const section of ALL_SECTIONS) {
      expect(section.displayName.length).toBeGreaterThan(0);
      expect(section.shortLabel.length).toBeGreaterThan(0);
      expect(section.targetCount).toBeGreaterThanOrEqual(35);
    }
  });

  it('resolves section keys and fails closed on invalid track/level inputs', () => {
    expect(getSectionKey('main', 1)).toBe('main-1');
    expect(getSectionKey('main', 8)).toBe('main-8');
    expect(getSectionKey('linear-algebra')).toBe('linear-algebra');
    expect(getSectionKey('linear-algebra', 1)).toBe('linear-algebra');
    expect(getSectionKey(makeTheorem({ id: 'x', track: 'topology', level: 1, order: 1 }))).toBe(
      'topology',
    );

    expect(getSectionKey('main', 0)).toBeNull();
    expect(getSectionKey('main', 9)).toBeNull();
    expect(getSectionKey('main', 1.5)).toBeNull();
    expect(getSectionKey('main')).toBeNull();
    expect(getSectionKey('linear-algebra', 2)).toBeNull();
    expect(getSectionKey('unknown' as TrackId, 1)).toBeNull();
    expect(getSectionKey(null as unknown as TrackId)).toBeNull();
    expect(getSectionMeta('missing')).toBeNull();
  });

  it('sorts theorems strictly by track, level, order and deduplicates without mutating input', () => {
    const tTopo = makeTheorem({ id: 'top-1', track: 'topology', level: 1, order: 1 });
    const tLa2 = makeTheorem({ id: 'la-2', track: 'linear-algebra', level: 1, order: 2 });
    const tLa1 = makeTheorem({ id: 'la-1', track: 'linear-algebra', level: 1, order: 1 });
    const tMain2 = makeTheorem({ id: 'm2-1', track: 'main', level: 2, order: 1 });
    const tMain1b = makeTheorem({ id: 'm1-2', track: 'main', level: 1, order: 2 });
    const tMain1a = makeTheorem({ id: 'm1-1', track: 'main', level: 1, order: 1 });

    const raw = [tTopo, tLa2, tMain2, tMain1b, tLa1, tMain1a, tMain1a];
    const snapshot = [...raw];
    const sorted = sortTheorems(raw);

    expect(raw).toEqual(snapshot);
    expect(sorted.map((t) => t.id)).toEqual([
      'm1-1',
      'm1-2',
      'm2-1',
      'la-1',
      'la-2',
      'top-1',
    ]);
    expect(compareTheorems(tMain1a, tMain1b)).toBeLessThan(0);
    expect(createTheoremIndex(sorted).get('la-1')).toEqual(tLa1);
    expect(sortTheorems(null)).toEqual([]);
  });

  it('flattens packs and looks up theorems safely (fail-closed)', () => {
    const packA: CurriculumPack = {
      packId: 'la',
      track: 'linear-algebra',
      level: 1,
      title: 'LA',
      theorems: [makeTheorem({ id: 'la-1', track: 'linear-algebra', level: 1, order: 1 })],
    };
    const packB: CurriculumPack = {
      packId: 'main-1',
      track: 'main',
      level: 1,
      title: 'Lv 1',
      theorems: [makeTheorem({ id: 'm1-1', track: 'main', level: 1, order: 1 })],
    };

    const flattened = flattenPacks([packA, packB]);
    expect(flattened.map((t) => t.id)).toEqual(['m1-1', 'la-1']);
    expect(getTheoremById(flattened, 'la-1')?.id).toBe('la-1');
    expect(getTheoremById(flattened, 'missing')).toBeNull();
    expect(getTheoremById(flattened, '')).toBeNull();
    expect(getTheoremById(flattened, null)).toBeNull();
    expect(getTheoremById(null, 'la-1')).toBeNull();
    expect(getSectionTheorems(flattened, 'linear-algebra').map((t) => t.id)).toEqual(['la-1']);
    expect(getSectionTheorems(flattened, 'invalid')).toEqual([]);
  });

  it('computes section progress summaries accurately and ignores corrupt statuses', () => {
    const theorems = [
      makeTheorem({ id: 'm1-1', track: 'main', level: 1, order: 1 }),
      makeTheorem({ id: 'm1-2', track: 'main', level: 1, order: 2 }),
      makeTheorem({ id: 'm1-3', track: 'main', level: 1, order: 3 }),
      makeTheorem({ id: 'm1-4', track: 'main', level: 1, order: 4 }),
      makeTheorem({ id: 'la-1', track: 'linear-algebra', level: 1, order: 1 }),
    ];

    const progress = {
      'm1-1': { status: 'solved', maxHintTier: 0, updatedAt: 10 },
      'm1-2': { status: 'with-hints', maxHintTier: 2, updatedAt: 20 },
      'm1-3': { status: 'revisit', maxHintTier: 1, updatedAt: 30 },
      'm1-4': { status: 'bogus-corrupt-status', maxHintTier: 0, updatedAt: 40 },
    } as unknown as ProgressMap;

    const summaries = getSectionsSummary(theorems, progress);
    const lv1 = summaries.find((s) => s.meta.key === 'main-1')!;
    expect(lv1).toMatchObject({
      total: 4,
      solved: 1,
      withHints: 1,
      revisit: 1,
      unseen: 1,
      attempted: 3,
    });

    const la = summaries.find((s) => s.meta.key === 'linear-algebra')!;
    expect(la).toMatchObject({
      total: 1,
      unseen: 1,
      attempted: 0,
    });
  });

  it('advances strictly with getNextTheorem and stays cleanly at end', () => {
    const t1 = makeTheorem({ id: 'm1-1', track: 'main', level: 1, order: 1 });
    const t2 = makeTheorem({ id: 'm1-2', track: 'main', level: 1, order: 2 });
    const t3 = makeTheorem({ id: 'm2-1', track: 'main', level: 2, order: 1 });
    const theorems = [t3, t1, t2]; // Deliberately unsorted input

    const progress: ProgressMap = {
      'm1-1': { status: 'solved', maxHintTier: 0, updatedAt: 1 },
    };

    expect(getNextTheorem(theorems, progress, 'm1-1')?.id).toBe('m1-2');
    expect(getNextTheorem(theorems, progress, 'm1-2')?.id).toBe('m2-1');
    expect(getNextTheorem(theorems, progress, 'm2-1')?.id).toBe('m2-1');
    // Missing or invalid currentId falls back to next unfinished
    expect(getNextTheorem(theorems, progress, null)?.id).toBe('m1-2');
    expect(getNextTheorem(theorems, progress, 'nonexistent')?.id).toBe('m1-2');
    expect(getNextTheorem([], progress, 'm1-1')).toBeNull();
  });

  it('selects next unfinished without letting revisit/with-hints block forward progress', () => {
    const t1 = makeTheorem({ id: 'm1-1', track: 'main', level: 1, order: 1 });
    const t2 = makeTheorem({ id: 'm1-2', track: 'main', level: 1, order: 2 });
    const t3 = makeTheorem({ id: 'm1-3', track: 'main', level: 1, order: 3 });
    const theorems = [t1, t2, t3];

    const p1: ProgressMap = {
      'm1-1': { status: 'revisit', maxHintTier: 1, updatedAt: 1 },
      'm1-2': { status: 'with-hints', maxHintTier: 2, updatedAt: 2 },
    };
    expect(getNextUnfinishedTheorem(theorems, p1)?.id).toBe('m1-3');
    expect(getNextUnfinishedTheorem(theorems, p1, 'm1-1')?.id).toBe('m1-3');

    // Wrap-around when unseen item precedes afterId
    const p2: ProgressMap = {
      'm1-2': { status: 'solved', maxHintTier: 0, updatedAt: 1 },
      'm1-3': { status: 'solved', maxHintTier: 0, updatedAt: 2 },
    };
    expect(getNextUnfinishedTheorem(theorems, p2, 'm1-2')?.id).toBe('m1-1');

    // Fallback to revisit/with-hints when no unseen remains
    const p3: ProgressMap = {
      'm1-1': { status: 'solved', maxHintTier: 0, updatedAt: 1 },
      'm1-2': { status: 'revisit', maxHintTier: 1, updatedAt: 2 },
      'm1-3': { status: 'solved', maxHintTier: 0, updatedAt: 3 },
    };
    expect(getNextUnfinishedTheorem(theorems, p3)?.id).toBe('m1-2');

    // All solved -> null
    const p4: ProgressMap = {
      'm1-1': { status: 'solved', maxHintTier: 0, updatedAt: 1 },
      'm1-2': { status: 'solved', maxHintTier: 0, updatedAt: 2 },
      'm1-3': { status: 'solved', maxHintTier: 0, updatedAt: 3 },
    };
    expect(getNextUnfinishedTheorem(theorems, p4)).toBeNull();
  });

  it('builds structured review queue and formats textbook/header labels cleanly', () => {
    const main48 = makeTheorem({ id: 'm4-8', track: 'main', level: 4, order: 8 });
    const la12 = makeTheorem({ id: 'la-12', track: 'linear-algebra', level: 1, order: 12 });
    const nt3 = makeTheorem({ id: 'nt-3', track: 'number-theory', level: 1, order: 3 });

    const progress: ProgressMap = {
      'nt-3': { status: 'with-hints', maxHintTier: 3, updatedAt: 1 },
      'la-12': { status: 'revisit', maxHintTier: 1, updatedAt: 2 },
      'm4-8': { status: 'solved', maxHintTier: 0, updatedAt: 3 },
    };

    const queue = getReviewQueue([nt3, la12, main48], progress);
    expect(queue.map((t) => t.id)).toEqual(['la-12', 'nt-3']);

    expect(getTheoremNumberLabel(main48)).toBe('THEOREM 4.8');
    expect(getTheoremNumberLabel(la12)).toBe('LA · 12');
    expect(getTheoremNumberLabel(nt3)).toBe('NT · 3');
    expect(getTheoremNumberLabel(null)).toBe('');

    expect(getHeaderLabel(main48, 45)).toBe('Main · Lv. 4 · 8/45');
    expect(getHeaderLabel(makeTheorem({ id: 'la-8', track: 'linear-algebra', level: 1, order: 8 }), 45)).toBe(
      'Linear Algebra · 8/45',
    );
    expect(getHeaderLabel(main48, -5)).toBe('Main · Lv. 4 · 8/8');
    expect(getHeaderLabel(undefined)).toBe('');

    expect(getTheoremNumberLabel(makeTheorem({ id: 'bad-lvl-hi', track: 'main', level: 99, order: 1 }))).toBe('');
    expect(getTheoremNumberLabel(makeTheorem({ id: 'bad-lvl-lo', track: 'main', level: 0, order: 1 }))).toBe('');
    expect(getTheoremNumberLabel(makeTheorem({ id: 'bad-ord', track: 'main', level: 1, order: 0 }))).toBe('');
    expect(getTheoremNumberLabel(makeTheorem({ id: 'bad-side-ord', track: 'linear-algebra', level: 1, order: -2 }))).toBe('');
    expect(getHeaderLabel(makeTheorem({ id: 'bad-hdr-lvl', track: 'main', level: 9, order: 1 }), 10)).toBe('');
    expect(getHeaderLabel(makeTheorem({ id: 'bad-hdr-ord', track: 'main', level: 1, order: 0 }), 10)).toBe('');
  });
});
