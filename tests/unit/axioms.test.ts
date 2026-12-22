import { describe, expect, it } from 'vitest';
import {
  createAxiomIndex,
  filterAxiomGroupsByCategory,
  getAxiomById,
  getAxiomCategoryMeta,
  getTheoremsUsingAxiom,
  groupAxiomsByCategory,
  isValidAxiomCategory,
  matchAxiomByTerm,
  resolveDefinitionTarget,
} from '../../src/core/axioms';
import { createTheoremIndex } from '../../src/core/curriculum';
import type { AxiomEntry, Theorem } from '../../src/core/types';
import { validateAxiomsPack } from '../../src/core/validator';

function makeAxiom(overrides: Partial<AxiomEntry> & { id: string }): AxiomEntry {
  return {
    category: 'integers',
    order: 1,
    kind: 'definition',
    title: 'Even & Odd Integers',
    aliases: ['Even Integer', 'Odd Integer'],
    statement: 'An integer $n$ is even if $n = 2k$ for some $k \\in \\mathbb{Z}$.',
    intuition: 'Unpack evenness into $n = 2k$ to compute algebraically.',
    tags: ['integers', 'parity'],
    ...overrides,
  };
}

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
    takeaway: 'Remember this.',
    ...overrides,
  };
}

describe('axioms pure core and validator', () => {
  describe('validateAxiomsPack', () => {
    it('accepts a valid axioms pack', () => {
      const pack = {
        packId: 'test-axioms',
        title: 'Test Axioms',
        axioms: [
          makeAxiom({ id: 'ax-1', order: 1, category: 'logic', kind: 'axiom', title: 'Direct Proof', aliases: ['Rule of Direct Proof'] }),
          makeAxiom({ id: 'ax-2', order: 2, category: 'integers', kind: 'definition', title: 'Even Integer', aliases: ['Parity'] }),
        ],
      };

      const res = validateAxiomsPack(pack, 'test.json');
      expect(res.ok).toBe(true);
      expect(res.axiomCount).toBe(2);
      expect(res.errors).toEqual([]);
    });

    it('rejects non-object root, bad packId, empty axioms, and reserved IDs', () => {
      expect(validateAxiomsPack(null).ok).toBe(false);
      expect(validateAxiomsPack([]).ok).toBe(false);

      const bad = validateAxiomsPack({
        packId: '../escape',
        title: '',
        axioms: [],
      });
      expect(bad.ok).toBe(false);
      expect(bad.errors.some((e) => e.field === 'packId')).toBe(true);
      expect(bad.errors.some((e) => e.field === 'title')).toBe(true);
      expect(bad.errors.some((e) => e.field === 'axioms')).toBe(true);

      const reserved = validateAxiomsPack({
        packId: 'ok',
        title: 'Title',
        axioms: [makeAxiom({ id: '__proto__', order: 1 })],
      });
      expect(reserved.ok).toBe(false);
      expect(reserved.errors.some((e) => e.message.includes('reserved'))).toBe(true);
    });

    it('rejects invalid category, invalid kind, gaps/duplicates in order, and duplicate IDs', () => {
      const res = validateAxiomsPack({
        packId: 'ok',
        title: 'Title',
        axioms: [
          makeAxiom({ id: 'ax-1', order: 1, category: 'bogus' as AxiomEntry['category'], kind: 'lemma' as AxiomEntry['kind'] }),
          makeAxiom({ id: 'ax-1', order: 3, title: 'Other', aliases: [] }),
        ],
      });
      expect(res.ok).toBe(false);
      expect(res.errors.some((e) => e.field === 'category')).toBe(true);
      expect(res.errors.some((e) => e.field === 'kind')).toBe(true);
      expect(res.errors.some((e) => e.message.includes('Duplicate axiom id'))).toBe(true);
      expect(res.errors.some((e) => e.message.includes('exceeds pack size'))).toBe(true);
      expect(res.errors.some((e) => e.message.includes('Missing order 2'))).toBe(true);
    });

    it('rejects strict KaTeX errors, unclosed delimiters, empty math, raw ** Markdown, and alias collisions', () => {
      const res = validateAxiomsPack({
        packId: 'ok',
        title: 'Title **bold**',
        axioms: [
          makeAxiom({
            id: 'ax-1',
            order: 1,
            title: 'Bad $\\nonexistentMacro$',
            aliases: ['Shared Term', 'shared term'],
            statement: 'Unclosed $x > 0',
            intuition: 'Has **markdown** and $$ $$.',
            tags: [],
          }),
          makeAxiom({
            id: 'ax-2',
            order: 2,
            title: 'Second',
            aliases: ['Shared Term'],
            statement: 'Valid $x = 1$.',
            intuition: 'Valid intuition.',
            tags: ['ok'],
          }),
        ],
      });
      expect(res.ok).toBe(false);
      expect(res.errors.some((e) => e.message.includes('raw Markdown "**"'))).toBe(true);
      expect(res.errors.some((e) => e.message.includes('Unclosed math delimiter'))).toBe(true);
      expect(res.errors.some((e) => e.message.includes('Empty math expression'))).toBe(true);
      expect(res.errors.some((e) => e.message.includes('Duplicate normalized term/alias'))).toBe(true);
      expect(res.errors.some((e) => e.message.includes('collides with axiom "ax-1"'))).toBe(true);
      expect(res.errors.some((e) => e.field === 'tags')).toBe(true);
    });
  });

  describe('lookup, grouping, and resolution', () => {
    const axEven = makeAxiom({
      id: 'ax-even',
      category: 'integers',
      order: 2,
      kind: 'definition',
      title: 'Even & Odd Integers',
      aliases: ['Even Integer', 'Odd Integer'],
    });
    const axLogic = makeAxiom({
      id: 'ax-logic',
      category: 'logic',
      order: 1,
      kind: 'axiom',
      title: 'Direct Proof',
      aliases: ['Rule of Direct Proof'],
    });
    const axDiv = makeAxiom({
      id: 'ax-div',
      category: 'integers',
      order: 3,
      kind: 'axiom',
      title: 'Division Algorithm (Euclidean Division)',
      aliases: ['Euclidean Division'],
    });
    const axioms: readonly AxiomEntry[] = [axDiv, axEven, axLogic];

    const t1 = makeTheorem({
      id: 'main-lv1-01',
      order: 1,
      title: 'Division Algorithm',
      definitions: [
        { term: 'Even Integer', body: '$n = 2k$.' },
        { term: 'Local Notation', body: '$x^* = x + 1$.' },
      ],
    });
    const t2 = makeTheorem({
      id: 'main-lv1-02',
      order: 2,
      title: 'Follow-Up',
      prerequisites: ['main-lv1-01'],
      definitions: [
        { term: 'Division Algorithm', body: 'By Theorem 1.1, $a = dq + r$.' },
        { term: 'Odd Integer', body: '$n = 2k + 1$.' },
        { term: 'Even Integer', body: '$m = 2j$.' },
      ],
    });
    const theorems: readonly Theorem[] = [t1, t2];
    const theoremIndex = createTheoremIndex(theorems);

    it('matches normalized titles and aliases and fails closed on invalid inputs', () => {
      expect(matchAxiomByTerm('Even Integer', axioms)?.id).toBe('ax-even');
      expect(matchAxiomByTerm('division algorithm (euclidean division)', axioms)?.id).toBe('ax-div');
      expect(matchAxiomByTerm('Unknown Concept', axioms)).toBeNull();
      expect(matchAxiomByTerm('', axioms)).toBeNull();
      expect(matchAxiomByTerm('Even Integer', [])).toBeNull();
      expect(matchAxiomByTerm(null as unknown as string, axioms)).toBeNull();
      expect(matchAxiomByTerm('Even Integer', null as unknown as AxiomEntry[])).toBeNull();

      const mathAxioms: readonly AxiomEntry[] = [
        makeAxiom({
          id: 'ax-eigen',
          category: 'structures',
          order: 1,
          title: 'Eigenvalue & Eigenvector',
          aliases: ['Eigenspace $E_\\lambda$'],
        }),
        makeAxiom({
          id: 'ax-lcm',
          category: 'integers',
          order: 2,
          title: 'Least Common Multiple ($\\operatorname{lcm}$)',
          aliases: ['LCM'],
        }),
      ];
      expect(matchAxiomByTerm('Eigenspace $E_\\lambda$', mathAxioms)?.id).toBe('ax-eigen');
      expect(matchAxiomByTerm('Least Common Multiple', mathAxioms)?.id).toBe('ax-lcm');
      expect(matchAxiomByTerm('LCM', mathAxioms)?.id).toBe('ax-lcm');
      // Parenthetical stripping rejects duplicate alias matching title stem
      expect(
        validateAxiomsPack({
          packId: 'dup-stem',
          title: 'Dup Stem',
          axioms: [
            makeAxiom({
              id: 'ax-lcm-dup',
              order: 1,
              title: 'Least Common Multiple ($\\operatorname{lcm}$)',
              aliases: ['Least Common Multiple'],
            }),
          ],
        }).ok,
      ).toBe(false);
    });

    it('resolves definition targets with strict precedence: theorem > axiom > local-definition', () => {
      // Strictly prior theorem takes precedence over matching axiom
      const thmTarget = resolveDefinitionTarget(t2, t2.definitions[0]!, theorems, theoremIndex, axioms);
      expect(thmTarget).toEqual({ kind: 'theorem', theorem: t1 });

      // Canonical axiom matches when no prior theorem matches
      const axTarget = resolveDefinitionTarget(t1, t1.definitions[0]!, theorems, theoremIndex, axioms);
      expect(axTarget).toEqual({ kind: 'axiom', axiom: axEven });

      // Local definition fallback preserves sourceTheoremId
      const localTarget = resolveDefinitionTarget(t1, t1.definitions[1]!, theorems, theoremIndex, axioms);
      expect(localTarget).toEqual({
        kind: 'local-definition',
        definition: t1.definitions[1]!,
        sourceTheoremId: 'main-lv1-01',
      });

      // Structurally invalid inputs fail closed to null
      expect(resolveDefinitionTarget(null as unknown as Theorem, t1.definitions[0]!, theorems, theoremIndex, axioms)).toBeNull();
      expect(resolveDefinitionTarget(t1, { term: 123 as unknown as string, body: 'b' }, theorems, theoremIndex, axioms)).toBeNull();
      expect(resolveDefinitionTarget(t1, t1.definitions[0]!, theorems, null as unknown as ReadonlyMap<string, Theorem>, axioms)).toBeNull();
    });

    it('builds deduplicated reverse index, omits theorem-shadowed uses, and returns safe copies', () => {
      const evenUsers = getTheoremsUsingAxiom(axEven, theorems, theoremIndex, axioms);
      expect(evenUsers.map((t) => t.id)).toEqual(['main-lv1-01', 'main-lv1-02']);

      // Mutating returned array must not corrupt WeakMap cache
      evenUsers.pop();
      expect(getTheoremsUsingAxiom(axEven, theorems, theoremIndex, axioms).map((t) => t.id)).toEqual([
        'main-lv1-01',
        'main-lv1-02',
      ]);

      // Division Algorithm in t2 resolved to theorem t1, NOT axiom ax-div
      expect(getTheoremsUsingAxiom(axDiv, theorems, theoremIndex, axioms)).toEqual([]);

      // Fail-closed invalid inputs
      expect(getTheoremsUsingAxiom(null as unknown as AxiomEntry, theorems, theoremIndex, axioms)).toEqual([]);
      expect(getTheoremsUsingAxiom(axEven, theorems, theoremIndex, [])).toEqual([]);
    });

    it('indexes and groups axioms cleanly by canonical category order', () => {
      const index = createAxiomIndex(axioms);
      expect(index.get('ax-even')).toBe(axEven);
      expect(getAxiomById(axioms, 'ax-logic')).toBe(axLogic);
      expect(getAxiomById(axioms, 'missing')).toBeNull();
      expect(getAxiomById(axioms, null)).toBeNull();
      expect(getAxiomCategoryMeta('analysis')?.displayName).toBe('Real Analysis & Ordered Field');
      expect(getAxiomCategoryMeta('nope' as AxiomEntry['category'])).toBeNull();

      const groups = groupAxiomsByCategory(axioms);
      expect(groups.map((g) => g.meta.key)).toEqual([
        'logic',
        'integers',
        'sets',
        'analysis',
        'structures',
      ]);
      expect(groups[0]!.axioms.map((a) => a.id)).toEqual(['ax-logic']);
      expect(groups[1]!.axioms.map((a) => a.id)).toEqual(['ax-even', 'ax-div']);
      expect(groups[2]!.axioms).toEqual([]);
      expect(groupAxiomsByCategory(null as unknown as AxiomEntry[])).toEqual([]);
    });

    it('filters axiom groups by category and fails closed on invalid categories', () => {
      expect(isValidAxiomCategory('logic')).toBe(true);
      expect(isValidAxiomCategory('integers')).toBe(true);
      expect(isValidAxiomCategory('all')).toBe(false);
      expect(isValidAxiomCategory('invalid')).toBe(false);
      expect(isValidAxiomCategory(null)).toBe(false);

      const allGroups = filterAxiomGroupsByCategory(axioms, 'all');
      expect(allGroups.map((g) => g.meta.key)).toEqual([
        'logic',
        'integers',
        'sets',
        'analysis',
        'structures',
      ]);

      const intGroups = filterAxiomGroupsByCategory(axioms, 'integers');
      expect(intGroups).toHaveLength(1);
      expect(intGroups[0]!.meta.key).toBe('integers');
      expect(intGroups[0]!.axioms.map((a) => a.id)).toEqual(['ax-even', 'ax-div']);

      const emptyGroups = filterAxiomGroupsByCategory(axioms, 'topology' as AxiomEntry['category']);
      expect(emptyGroups).toHaveLength(5);

      const setsGroups = filterAxiomGroupsByCategory(axioms, 'sets');
      expect(setsGroups).toHaveLength(1);
      expect(setsGroups[0]!.axioms).toEqual([]);

      expect(filterAxiomGroupsByCategory(axioms, '__proto__' as AxiomEntry['category'])).toHaveLength(5);
      expect(filterAxiomGroupsByCategory(null as unknown as AxiomEntry[], 'integers')).toEqual([]);
    });

    it('invalidates WeakMap cache if array identity changes', () => {
      const subset: AxiomEntry[] = [axLogic];
      expect(matchAxiomByTerm('Even Integer', subset)).toBeNull();
      expect(matchAxiomByTerm('Direct Proof', subset)?.id).toBe('ax-logic');

      // Mutating first/last/length triggers cache rebuild cleanly
      subset.push(axEven);
      expect(matchAxiomByTerm('Even Integer', subset)?.id).toBe('ax-even');
    });

    it('keys reverseIndexCache on theoremIndex so empty Map never poisons createTheoremIndex lookups', () => {
      const axCustom = makeAxiom({
        id: 'ax-foo',
        order: 1,
        title: 'Custom Term',
        aliases: [],
      });
      const earlier = makeTheorem({
        id: 'main-lv1-01',
        order: 1,
        title: 'Earlier Theorem',
        definitions: [],
      });
      const later = makeTheorem({
        id: 'main-lv1-02',
        order: 2,
        title: 'Later Theorem',
        prerequisites: ['main-lv1-01'],
        definitions: [{ term: 'Custom Term', body: 'See earlier', theoremId: 'main-lv1-01' }],
      });
      const thms: readonly Theorem[] = [earlier, later];
      const axs: readonly AxiomEntry[] = [axCustom];

      // First call with empty Map cannot resolve theoremId -> falls back to matching axiom
      expect(getTheoremsUsingAxiom(axCustom, thms, new Map(), axs).map((t) => t.id)).toEqual([
        'main-lv1-02',
      ]);

      // Subsequent call with real theoremIndex on identical thms/axs must resolve theoremId -> []
      const realIndex = createTheoremIndex(thms);
      expect(getTheoremsUsingAxiom(axCustom, thms, realIndex, axs)).toEqual([]);

      // Fresh shallow copy of thms also returns []
      expect(getTheoremsUsingAxiom(axCustom, [...thms], realIndex, axs)).toEqual([]);
    });
  });
});
