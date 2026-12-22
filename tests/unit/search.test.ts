import { describe, expect, it } from 'vitest';
import { normalizeSearchText, searchCurriculum } from '../../src/core/search';
import type { AxiomEntry, Theorem } from '../../src/core/types';

function makeTheorem(overrides: Partial<Theorem> & { id: string }): Theorem {
  return {
    track: 'main',
    level: 1,
    order: 1,
    title: 'Sample Theorem',
    tags: ['sample'],
    prerequisites: [],
    statement: 'Let $x \\in \\mathbb{R}$.',
    definitions: [],
    hints: ['h1', 'h2', 'h3'],
    proof: 'Done.',
    takeaway: 'Key takeaway.',
    ...overrides,
  };
}

function makeAxiom(overrides: Partial<AxiomEntry> & { id: string }): AxiomEntry {
  return {
    category: 'analysis',
    order: 1,
    kind: 'definition',
    title: 'Sample Axiom',
    aliases: [],
    statement: 'Statement.',
    intuition: 'Intuition.',
    tags: ['foundations'],
    ...overrides,
  };
}

const SAMPLE_THEOREMS: readonly Theorem[] = [
  makeTheorem({
    id: 'main-lv1-01',
    level: 1,
    order: 1,
    title: 'Sum of Two Even Integers',
    tags: ['parity', 'direct-proof'],
  }),
  makeTheorem({
    id: 'main-lv2-35',
    level: 2,
    order: 35,
    title: 'Erdős–Szekeres Monotone Subsequence Theorem',
    tags: ['pigeonhole', 'combinatorics', 'sequences'],
  }),
  makeTheorem({
    id: 'main-lv3-18',
    level: 3,
    order: 18,
    title: 'Cesàro Mean Theorem',
    tags: ['sequences', 'limits'],
  }),
  makeTheorem({
    id: 'main-lv4-01',
    level: 4,
    order: 1,
    title: 'Rolle’s Theorem',
    tags: ['differentiation'],
  }),
  makeTheorem({
    id: 'main-lv4-10',
    level: 4,
    order: 10,
    title: 'The Product Rule',
    tags: ['differentiation', 'product-rule', 'limit-laws'],
  }),
  makeTheorem({
    id: 'main-lv4-16',
    level: 4,
    order: 16,
    title: "Lagrange's Mean Value Theorem (MVT)",
    tags: ['differentiation', 'mean-value'],
  }),
  makeTheorem({
    id: 'main-lv4-20',
    level: 4,
    order: 20,
    title: "Cauchy's Mean Value Theorem",
    tags: ['differentiation', 'cauchy'],
  }),
  makeTheorem({
    id: 'main-lv4-26',
    level: 4,
    order: 26,
    title: "L'Hôpital's Rule ($0/0$ Form)",
    tags: ['differentiation', 'limits', 'lhopital'],
  }),
  makeTheorem({
    id: 'main-lv4-27',
    level: 4,
    order: 27,
    title: "L'Hôpital's Rule ($\\infty/\\infty$ Form)",
    tags: ['differentiation', 'limits', 'lhopital'],
  }),
  makeTheorem({
    id: 'main-lv8-20',
    level: 8,
    order: 20,
    title: "Hölder's Inequality in $L^p$",
    tags: ['lp-spaces', 'inequalities', 'holder'],
  }),
  makeTheorem({
    id: 'side-la-01',
    track: 'linear-algebra',
    level: 1,
    order: 1,
    title: 'Uniqueness of Additive Identity',
    tags: ['vector-spaces'],
  }),
  makeTheorem({
    id: 'side-la-19',
    track: 'linear-algebra',
    level: 1,
    order: 19,
    title: 'Rank–Nullity Theorem',
    tags: ['linear-maps', 'rank-nullity', 'dimension'],
  }),
  makeTheorem({
    id: 'side-nt-04',
    track: 'number-theory',
    level: 1,
    order: 4,
    title: "Bézout's Identity",
    tags: ['gcd', 'bezouts-identity', 'well-ordering'],
  }),
  makeTheorem({
    id: 'side-nt-14',
    track: 'number-theory',
    level: 1,
    order: 14,
    title: 'Möbius Inversion Formula',
    tags: ['mobius-function', 'mobius-inversion'],
  }),
  makeTheorem({
    id: 'side-nt-35',
    track: 'number-theory',
    level: 1,
    order: 35,
    title: "Law of Quadratic Reciprocity (Eisenstein's Lattice-Point Proof)",
    tags: ['quadratic-reciprocity', 'eisenstein'],
  }),
  makeTheorem({
    id: 'side-aa-16',
    track: 'abstract-algebra',
    level: 1,
    order: 16,
    title: "Lagrange's Theorem and Prime-Order Cyclic Corollary",
    tags: ['lagrange-theorem', 'finite-groups'],
  }),
  makeTheorem({
    id: 'side-aa-32',
    track: 'abstract-algebra',
    level: 1,
    order: 32,
    title: 'First Sylow Theorem (Existence of Sylow $p$-Subgroups)',
    tags: ['sylow', 'finite-groups'],
  }),
  makeTheorem({
    id: 'side-top-23',
    track: 'topology',
    level: 1,
    order: 23,
    title: 'Closed Subsets of Compact Spaces Are Compact',
    tags: ['compactness', 'closed-sets', 'subspace-topology'],
  }),
];

const SAMPLE_AXIOMS: readonly AxiomEntry[] = [
  makeAxiom({
    id: 'axiom-cauchy-sequence',
    category: 'analysis',
    order: 1,
    kind: 'definition',
    title: 'Cauchy Sequence & Complete Metric Space',
    aliases: ['Cauchy Sequence', 'Cauchy Condition', 'Complete Metric Space'],
    tags: ['sequences', 'metric-space', 'completeness'],
  }),
  makeAxiom({
    id: 'axiom-even-odd',
    category: 'integers',
    order: 2,
    kind: 'definition',
    title: 'Even & Odd Integers',
    aliases: ['Parity', 'Even Integer', 'Odd Integer'],
    tags: ['divisibility', 'arithmetic'],
  }),
  makeAxiom({
    id: 'axiom-completeness',
    category: 'analysis',
    order: 3,
    kind: 'axiom',
    title: 'Least Upper Bound Axiom',
    aliases: ['Completeness Axiom', 'Supremum Property'],
    tags: ['real-numbers', 'supremum'],
  }),
  makeAxiom({
    id: 'axiom-vector-space',
    category: 'structures',
    order: 4,
    kind: 'definition',
    title: 'Vector Space Axioms',
    aliases: ['Linear Space'],
    tags: ['linear-algebra', 'fields'],
  }),
];

describe('src/core/search', () => {
  describe('normalizeSearchText', () => {
    it('strips diacritics, lowercases, unwraps light LaTeX, preserves parentheticals, and collapses punctuation', () => {
      expect(normalizeSearchText("L'Hôpital's Rule ($0/0$ Form)")).toBe(
        'l hopital rule 0 0 form',
      );
      expect(normalizeSearchText('Erdős–Szekeres')).toBe('erdos szekeres');
      expect(normalizeSearchText("Bézout's Identity")).toBe('bezout identity');
      expect(normalizeSearchText("Hölder's Inequality in $L^p$")).toBe(
        'holder inequality in l p',
      );
      expect(normalizeSearchText('Möbius Inversion')).toBe('mobius inversion');
      expect(normalizeSearchText('Cesàro Mean Theorem')).toBe('cesaro mean theorem');
      expect(normalizeSearchText('Mean Value in $\\mathbb{R}^n$')).toBe(
        'mean value in r n',
      );
      expect(normalizeSearchText('$\\operatorname{span}(S)$')).toBe('span s');
      expect(normalizeSearchText("  Lagrange's   Mean\tValue (MVT) ")).toBe(
        'lagrange mean value mvt',
      );
    });

    it('fails closed on empty, whitespace, or non-string inputs', () => {
      expect(normalizeSearchText('')).toBe('');
      expect(normalizeSearchText('   \t\n  ')).toBe('');
      expect(normalizeSearchText(null as unknown as string)).toBe('');
      expect(normalizeSearchText(undefined as unknown as string)).toBe('');
      expect(normalizeSearchText(42 as unknown as string)).toBe('');
      expect(normalizeSearchText({} as unknown as string)).toBe('');
    });
  });

  describe('diacritic folding queries', () => {
    it('matches accented theorem titles with plain ASCII queries', () => {
      expect(searchCurriculum('Hopital', SAMPLE_THEOREMS, SAMPLE_AXIOMS).theorems.map((r) => r.theorem.id)).toEqual([
        'main-lv4-26',
        'main-lv4-27',
      ]);
      expect(searchCurriculum('Erdos', SAMPLE_THEOREMS, SAMPLE_AXIOMS).theorems[0]?.theorem.id).toBe(
        'main-lv2-35',
      );
      expect(searchCurriculum('Bezout', SAMPLE_THEOREMS, SAMPLE_AXIOMS).theorems[0]?.theorem.id).toBe(
        'side-nt-04',
      );
      expect(searchCurriculum('Holder', SAMPLE_THEOREMS, SAMPLE_AXIOMS).theorems[0]?.theorem.id).toBe(
        'main-lv8-20',
      );
      expect(searchCurriculum('Mobius', SAMPLE_THEOREMS, SAMPLE_AXIOMS).theorems[0]?.theorem.id).toBe(
        'side-nt-14',
      );
      expect(searchCurriculum('Cesaro', SAMPLE_THEOREMS, SAMPLE_AXIOMS).theorems[0]?.theorem.id).toBe(
        'main-lv3-18',
      );
    });
  });

  describe('theorem label and ID matching', () => {
    it('supports main and side-track exact label and ID lookups', () => {
      const cases: Array<[string, string]> = [
        ['4.10', 'main-lv4-10'],
        ['THEOREM 4.10', 'main-lv4-10'],
        ['thm 4.10', 'main-lv4-10'],
        ['thm. 4.10', 'main-lv4-10'],
        ['4.01', 'main-lv4-01'],
        ['LA 19', 'side-la-19'],
        ['LA · 19', 'side-la-19'],
        ['LA-19', 'side-la-19'],
        ['la19', 'side-la-19'],
        ['NT 35', 'side-nt-35'],
        ['AA 16', 'side-aa-16'],
        ['TOP 23', 'side-top-23'],
        ['main-lv4-10', 'main-lv4-10'],
        ['side-la-19', 'side-la-19'],
      ];

      for (const [query, expectedId] of cases) {
        const res = searchCurriculum(query, SAMPLE_THEOREMS, SAMPLE_AXIOMS);
        expect(res.totalCount, `query=${query}`).toBe(1);
        expect(res.axioms, `query=${query}`).toHaveLength(0);
        expect(res.theorems[0]?.theorem.id, `query=${query}`).toBe(expectedId);
        expect(res.theorems[0]?.matchReason, `query=${query}`).toBe('label');
        expect(res.theorems[0]?.score, `query=${query}`).toBe(1000);
      }
    });

    it('ranks exact label matches ahead of label prefix matches', () => {
      const mainPrefix = searchCurriculum('4.1', SAMPLE_THEOREMS, SAMPLE_AXIOMS);
      expect(mainPrefix.theorems.map((r) => r.theorem.id)).toEqual([
        'main-lv4-01',
        'main-lv4-10',
        'main-lv4-16',
      ]);
      expect(mainPrefix.theorems[0]!.score).toBeGreaterThan(mainPrefix.theorems[1]!.score);

      const laPrefix = searchCurriculum('LA 1', SAMPLE_THEOREMS, SAMPLE_AXIOMS);
      expect(laPrefix.theorems.map((r) => r.theorem.id)).toEqual([
        'side-la-01',
        'side-la-19',
      ]);
      expect(laPrefix.theorems[0]!.score).toBeGreaterThan(laPrefix.theorems[1]!.score);

      const idPrefix = searchCurriculum('main-lv4-1', SAMPLE_THEOREMS, SAMPLE_AXIOMS);
      expect(idPrefix.theorems.map((r) => r.theorem.id)).toEqual([
        'main-lv4-01',
        'main-lv4-10',
        'main-lv4-16',
      ]);
      expect(idPrefix.theorems[0]!.score).toBeGreaterThan(idPrefix.theorems[1]!.score);

      const levelOnly = searchCurriculum('theorem 4', SAMPLE_THEOREMS, SAMPLE_AXIOMS);
      expect(levelOnly.theorems.every((r) => r.theorem.level === 4 && r.theorem.track === 'main')).toBe(true);
      expect(levelOnly.theorems).toHaveLength(6);

      const dotPrefix = searchCurriculum('4.', SAMPLE_THEOREMS, SAMPLE_AXIOMS);
      expect(dotPrefix.theorems).toHaveLength(6);

      const codePrefix = searchCurriculum('LA ·', SAMPLE_THEOREMS, SAMPLE_AXIOMS);
      expect(codePrefix.theorems.map((r) => r.theorem.id)).toEqual([
        'side-la-01',
        'side-la-19',
      ]);
    });

    it('does not leak non-matching results on invalid or nonexistent label queries', () => {
      expect(searchCurriculum('4.99', SAMPLE_THEOREMS, SAMPLE_AXIOMS).totalCount).toBe(0);
      expect(searchCurriculum('9.1', SAMPLE_THEOREMS, SAMPLE_AXIOMS).totalCount).toBe(0);
      expect(searchCurriculum('4.0', SAMPLE_THEOREMS, SAMPLE_AXIOMS).totalCount).toBe(0);
    });
  });

  describe('relevance ranking and deterministic tie-breaking', () => {
    it('ranks theorem title exact > prefix > substring > all-tokens > tag > combined', () => {
      const rankingSet: readonly Theorem[] = [
        makeTheorem({
          id: 'main-lv1-05',
          order: 5,
          title: 'Combined Fallback',
          tags: ['alpha-beta'],
        }),
        makeTheorem({
          id: 'main-lv1-04',
          order: 4,
          title: 'Unrelated Entry',
          tags: ['gamma'],
          level: 1,
          track: 'topology',
        }),
        makeTheorem({
          id: 'main-lv1-03',
          order: 3,
          title: 'Alpha Extra Gamma',
          tags: ['misc'],
        }),
        makeTheorem({
          id: 'main-lv1-02',
          order: 2,
          title: 'Intro to Alpha Gamma',
          tags: ['misc'],
        }),
        makeTheorem({
          id: 'main-lv1-06',
          order: 6,
          title: 'Alpha Gamma Extended',
          tags: ['misc'],
        }),
        makeTheorem({
          id: 'main-lv1-01',
          order: 1,
          title: 'Alpha Gamma',
          tags: ['misc'],
        }),
      ];

      const exactTagSet: readonly Theorem[] = [
        ...rankingSet,
        makeTheorem({
          id: 'main-lv1-07',
          order: 7,
          title: 'Tag Exact Holder',
          tags: ['alpha gamma'],
        }),
      ];

      const res = searchCurriculum('alpha gamma', exactTagSet, []);
      expect(res.theorems.map((r) => r.theorem.id)).toEqual([
        'main-lv1-01', // title exact
        'main-lv1-06', // title prefix
        'main-lv1-02', // title substring
        'main-lv1-03', // all tokens in title
        'main-lv1-07', // tag exact
      ]);
      expect(res.theorems[0]!.score).toBeGreaterThan(res.theorems[1]!.score);
      expect(res.theorems[1]!.score).toBeGreaterThan(res.theorems[2]!.score);
      expect(res.theorems[2]!.score).toBeGreaterThan(res.theorems[3]!.score);
      expect(res.theorems[3]!.score).toBeGreaterThan(res.theorems[4]!.score);
      expect(res.theorems[4]!.matchReason).toBe('tag');
    });

    it('supports combined title + tag + section multi-token matching and deterministic tie-breaking', () => {
      const mvt = searchCurriculum('mean value', SAMPLE_THEOREMS, SAMPLE_AXIOMS);
      expect(mvt.theorems.map((r) => r.theorem.id)).toEqual([
        'main-lv4-16',
        'main-lv4-20',
      ]);
      expect(mvt.theorems[0]!.score).toBe(mvt.theorems[1]!.score);

      const combined = searchCurriculum('sylow algebra', SAMPLE_THEOREMS, SAMPLE_AXIOMS);
      expect(combined.theorems.map((r) => r.theorem.id)).toEqual(['side-aa-32']);
      expect(combined.theorems[0]!.matchReason).toBe('title');
    });

    it('ranks axioms by title exact > title prefix > title substring > alias > category > tag', () => {
      const resExact = searchCurriculum('Even & Odd Integers', SAMPLE_THEOREMS, SAMPLE_AXIOMS);
      expect(resExact.axioms[0]?.axiom.id).toBe('axiom-even-odd');
      expect(resExact.axioms[0]?.matchReason).toBe('title');
      expect(resExact.axioms[0]?.score).toBe(700);

      const resPrefix = searchCurriculum('Cauchy Sequence', SAMPLE_THEOREMS, SAMPLE_AXIOMS);
      expect(resPrefix.axioms[0]?.axiom.id).toBe('axiom-cauchy-sequence');
      expect(resPrefix.axioms[0]?.matchReason).toBe('title');
      expect(resPrefix.axioms[0]?.score).toBe(600);

      const resSub = searchCurriculum('Complete Metric Space', SAMPLE_THEOREMS, SAMPLE_AXIOMS);
      expect(resSub.axioms[0]?.axiom.id).toBe('axiom-cauchy-sequence');
      expect(resSub.axioms[0]?.matchReason).toBe('title');
      expect(resSub.axioms[0]?.score).toBe(500);

      const resAlias = searchCurriculum('Cauchy Condition', SAMPLE_THEOREMS, SAMPLE_AXIOMS);
      expect(resAlias.axioms[0]?.axiom.id).toBe('axiom-cauchy-sequence');
      expect(resAlias.axioms[0]?.matchReason).toBe('alias');
      expect(resAlias.axioms[0]?.score).toBe(460);

      const resCat = searchCurriculum('structures', SAMPLE_THEOREMS, SAMPLE_AXIOMS);
      expect(resCat.axioms.map((r) => r.axiom.id)).toEqual(['axiom-vector-space']);
      expect(resCat.axioms[0]?.matchReason).toBe('category');

      const resTag = searchCurriculum('divisibility', SAMPLE_THEOREMS, SAMPLE_AXIOMS);
      expect(resTag.axioms.map((r) => r.axiom.id)).toEqual(['axiom-even-odd']);
      expect(resTag.axioms[0]?.matchReason).toBe('tag');

      // Deterministic tie-breaking by axiom.order
      const resAnalysis = searchCurriculum('analysis', [], SAMPLE_AXIOMS);
      expect(resAnalysis.axioms.map((r) => r.axiom.id)).toEqual([
        'axiom-cauchy-sequence',
        'axiom-completeness',
      ]);
    });

    it('matches both theorems and axioms on shared concept queries like Cauchy', () => {
      const res = searchCurriculum('Cauchy', SAMPLE_THEOREMS, SAMPLE_AXIOMS);
      expect(res.theorems.map((r) => r.theorem.id)).toEqual(['main-lv4-20']);
      expect(res.axioms.map((r) => r.axiom.id)).toEqual(['axiom-cauchy-sequence']);
      expect(res.totalCount).toBe(2);
    });
  });

  describe('limit handling, WeakMap caching, and fail-closed safety', () => {
    it('applies per-group limit while preserving totalCount and fails closed on invalid limits', () => {
      const limited = searchCurriculum('a', SAMPLE_THEOREMS, SAMPLE_AXIOMS, 2);
      expect(limited.theorems.length).toBe(2);
      expect(limited.axioms.length).toBe(2);
      expect(limited.totalCount).toBeGreaterThan(4);

      expect(searchCurriculum('a', SAMPLE_THEOREMS, SAMPLE_AXIOMS, 0).totalCount).toBe(0);
      expect(searchCurriculum('a', SAMPLE_THEOREMS, SAMPLE_AXIOMS, 0.5)).toEqual({
        query: 'a',
        theorems: [],
        axioms: [],
        totalCount: 0,
      });
      expect(searchCurriculum('a', SAMPLE_THEOREMS, SAMPLE_AXIOMS, 0.99)).toEqual({
        query: 'a',
        theorems: [],
        axioms: [],
        totalCount: 0,
      });
      const floored = searchCurriculum('a', SAMPLE_THEOREMS, SAMPLE_AXIOMS, 1.5);
      expect(floored.theorems).toHaveLength(1);
      expect(floored.axioms).toHaveLength(1);
      expect(floored.totalCount).toBeGreaterThan(2);

      expect(searchCurriculum('a', SAMPLE_THEOREMS, SAMPLE_AXIOMS, -3).totalCount).toBe(0);
      expect(searchCurriculum('a', SAMPLE_THEOREMS, SAMPLE_AXIOMS, Number.NaN).totalCount).toBe(0);
      expect(
        searchCurriculum('a', SAMPLE_THEOREMS, SAMPLE_AXIOMS, Number.POSITIVE_INFINITY).totalCount,
      ).toBe(0);
    });

    it('maintains WeakMap cache consistency and invalidates on head/tail mutation or length change', () => {
      const mutableTheorems = [
        makeTheorem({ id: 'main-lv1-01', order: 1, title: 'Original Alpha' }),
        makeTheorem({ id: 'main-lv1-02', order: 2, title: 'Original Beta' }),
      ];
      const mutableAxioms = [
        makeAxiom({ id: 'ax-1', order: 1, title: 'Original Axiom One' }),
      ];

      expect(searchCurriculum('Original Alpha', mutableTheorems, mutableAxioms).theorems).toHaveLength(1);
      expect(searchCurriculum('Renamed Gamma', mutableTheorems, mutableAxioms).theorems).toHaveLength(0);

      // Mutate head title in place -> title guard invalidates WeakMap cache
      mutableTheorems[0] = makeTheorem({ id: 'main-lv1-01', order: 1, title: 'Renamed Gamma' });
      expect(searchCurriculum('Original Alpha', mutableTheorems, mutableAxioms).theorems).toHaveLength(0);
      expect(searchCurriculum('Renamed Gamma', mutableTheorems, mutableAxioms).theorems).toHaveLength(1);

      // Append item -> length guard invalidates WeakMap cache
      mutableTheorems.push(makeTheorem({ id: 'main-lv1-03', order: 3, title: 'Added Delta' }));
      expect(searchCurriculum('Added Delta', mutableTheorems, mutableAxioms).theorems).toHaveLength(1);

      // Mutate axiom title in place -> axiom title guard invalidates WeakMap cache
      mutableAxioms[0] = makeAxiom({ id: 'ax-1', order: 1, title: 'Updated Axiom Two' });
      expect(searchCurriculum('Original Axiom', mutableTheorems, mutableAxioms).axioms).toHaveLength(0);
      expect(searchCurriculum('Updated Axiom', mutableTheorems, mutableAxioms).axioms).toHaveLength(1);
    });

    it('fails closed on empty/invalid queries, null arrays, and corrupt entries without throwing', () => {
      expect(searchCurriculum('', SAMPLE_THEOREMS, SAMPLE_AXIOMS).totalCount).toBe(0);
      expect(searchCurriculum('   ', SAMPLE_THEOREMS, SAMPLE_AXIOMS).totalCount).toBe(0);
      expect(searchCurriculum('!!!', SAMPLE_THEOREMS, SAMPLE_AXIOMS).totalCount).toBe(0);
      expect(searchCurriculum(null as unknown as string, SAMPLE_THEOREMS, SAMPLE_AXIOMS).totalCount).toBe(0);
      expect(
        searchCurriculum('cauchy', null as unknown as Theorem[], null as unknown as AxiomEntry[]),
      ).toEqual({
        query: 'cauchy',
        theorems: [],
        axioms: [],
        totalCount: 0,
      });

      const corruptTheorems = [
        null,
        { id: '' },
        { id: 'bad', track: 'bogus', level: 1, order: 1, title: 'Bad' },
        SAMPLE_THEOREMS[0],
        SAMPLE_THEOREMS[0], // duplicate ID deduplicated
      ] as unknown as Theorem[];
      const corruptAxioms = [
        undefined,
        { id: 'bad-ax', category: 'bogus', order: 1, kind: 'axiom', title: 'Bad' },
        SAMPLE_AXIOMS[1],
        SAMPLE_AXIOMS[1], // duplicate ID deduplicated
      ] as unknown as AxiomEntry[];

      const res = searchCurriculum('even', corruptTheorems, corruptAxioms);
      expect(res.theorems).toHaveLength(1);
      expect(res.axioms).toHaveLength(1);
      expect(res.query).toBe('even');

      // Trims raw query string in result
      expect(searchCurriculum('  Hopital  ', SAMPLE_THEOREMS, SAMPLE_AXIOMS).query).toBe('Hopital');
    });
  });
});
