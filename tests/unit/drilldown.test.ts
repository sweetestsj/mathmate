import { describe, expect, it } from 'vitest';
import { createTheoremIndex } from '../../src/core/curriculum';
import {
  buildPrerequisiteLineage,
  clearDrillDown,
  getPrerequisiteAncestors,
  getUnderlyingProofCount,
  isStrictlyPriorTheorem,
  jumpToDrillDownIndex,
  normalizeConceptTitle,
  popDrillDown,
  pushDrillDown,
  resolveDefinitionTheorem,
} from '../../src/core/drilldown';
import type { AxiomEntry, Theorem, TheoremDefinition, TrackId } from '../../src/core/types';

function makeTheorem(overrides: Partial<Theorem> & Pick<Theorem, 'id' | 'track' | 'level' | 'order' | 'title'>): Theorem {
  return {
    tags: ['test'],
    prerequisites: [],
    statement: 'Statement.',
    definitions: [],
    hints: ['h1', 'h2', 'h3'],
    proof: 'Proof.',
    takeaway: 'Takeaway.',
    ...overrides,
  };
}

function makeFixture() {
  const theorems: Theorem[] = [
    makeTheorem({ id: 'main-lv1-01', track: 'main', level: 1, order: 1, title: 'The Triangle Inequality' }),
    makeTheorem({ id: 'main-lv1-02', track: 'main', level: 1, order: 2, title: 'Irrationality of $\\sqrt{2}$', prerequisites: ['main-lv1-01'] }),
    makeTheorem({ id: 'main-lv1-03', track: 'main', level: 1, order: 3, title: 'Irrationality of $\\sqrt{3}$', prerequisites: ['main-lv1-01', 'main-lv1-02'] }),
    makeTheorem({ id: 'main-lv2-01', track: 'main', level: 2, order: 1, title: "Rolle's Theorem (Classical)", prerequisites: ['main-lv1-02'] }),
    makeTheorem({ id: 'main-lv3-01', track: 'main', level: 3, order: 1, title: 'Cauchy–Schwarz Inequality', prerequisites: ['main-lv1-01'] }),
    makeTheorem({ id: 'main-lv4-09', track: 'main', level: 4, order: 9, title: 'Mean Value Theorem', prerequisites: ['main-lv2-01'] }),
    makeTheorem({ id: 'main-lv4-10', track: 'main', level: 4, order: 10, title: 'Monotonicity Criterion', prerequisites: ['main-lv4-09'] }),
    makeTheorem({ id: 'main-lv4-11', track: 'main', level: 4, order: 11, title: 'Finite Difference Bound', prerequisites: ['main-lv4-10'] }),
    makeTheorem({ id: 'main-lv4-12', track: 'main', level: 4, order: 12, title: 'Infinite Series Tail', prerequisites: ['main-lv4-11'] }),
    makeTheorem({ id: 'side-la-01', track: 'linear-algebra', level: 1, order: 1, title: 'Zero Vector Uniqueness' }),
    makeTheorem({ id: 'side-la-02', track: 'linear-algebra', level: 1, order: 2, title: 'Cauchy–Schwarz Inequality', prerequisites: ['side-la-01'] }),
    makeTheorem({ id: 'side-la-03', track: 'linear-algebra', level: 1, order: 3, title: 'Norm Positivity', prerequisites: ['side-la-02'] }),
    makeTheorem({ id: 'side-la-12', track: 'linear-algebra', level: 1, order: 12, title: 'Basis Extension Lemma', prerequisites: ['side-la-01'] }),
    makeTheorem({ id: 'side-la-13', track: 'linear-algebra', level: 1, order: 13, title: 'Dimension Theorem', prerequisites: ['side-la-12'] }),
    makeTheorem({ id: 'side-nt-04', track: 'number-theory', level: 1, order: 4, title: 'Euclid Lemma' }),
    makeTheorem({ id: 'side-nt-05', track: 'number-theory', level: 1, order: 5, title: 'FTA Application', prerequisites: ['side-nt-04'] }),
    makeTheorem({ id: 'side-aa-16', track: 'abstract-algebra', level: 1, order: 16, title: 'Order of Elements' }),
    makeTheorem({ id: 'side-aa-17', track: 'abstract-algebra', level: 1, order: 17, title: 'Lagrange Application', prerequisites: ['side-aa-16'] }),
    makeTheorem({ id: 'side-top-23', track: 'topology', level: 1, order: 23, title: 'Compact Subspace Criterion' }),
    makeTheorem({ id: 'side-top-24', track: 'topology', level: 1, order: 24, title: 'Compact Hausdorff Theorem', prerequisites: ['side-top-23'] }),
  ];
  const index = createTheoremIndex(theorems);
  return { theorems, index };
}

describe('drilldown core engine', () => {
  describe('normalizeConceptTitle', () => {
    it('normalizes casing, articles, possessives, dashes, diacritics, and parentheticals', () => {
      expect(normalizeConceptTitle('The Triangle Inequality')).toBe('triangle inequality');
      expect(normalizeConceptTitle("Rolle's Theorem (Classical)")).toBe('rolle theorem');
      expect(normalizeConceptTitle('Cauchy–Schwarz Inequality')).toBe('cauchy schwarz inequality');
      expect(normalizeConceptTitle('Arzelà–Ascoli / Hölder’s Bound')).toBe('arzela ascoli holder bound');
      expect(normalizeConceptTitle('  A   Uniform  Map! ')).toBe('uniform map');
    });

    it('unwraps LaTeX delimiters/commands gently while keeping distinguishing math tokens', () => {
      expect(normalizeConceptTitle('Irrationality of $\\sqrt{2}$')).not.toBe(
        normalizeConceptTitle('Irrationality of $\\sqrt{3}$'),
      );
      expect(normalizeConceptTitle('Kernel ($\\ker\\varphi$)')).toBe('kernel');
      expect(normalizeConceptTitle('$\\operatorname{lcm}$ of $k$ Integers')).toBe('lcm of k integers');
      expect(normalizeConceptTitle('Quadratic Residues Modulo $4$')).toBe('quadratic residues modulo 4');
    });

    it('fails closed on empty or non-string inputs', () => {
      expect(normalizeConceptTitle('')).toBe('');
      expect(normalizeConceptTitle('()')).toBe('');
      expect(normalizeConceptTitle(null as unknown as string)).toBe('');
      expect(normalizeConceptTitle(undefined as unknown as string)).toBe('');
      expect(normalizeConceptTitle(42 as unknown as string)).toBe('');
    });
  });

  describe('isStrictlyPriorTheorem', () => {
    const { index } = makeFixture();

    it('blocks self-links and forward/later same-track links', () => {
      const t49 = index.get('main-lv4-09')!;
      const t410 = index.get('main-lv4-10')!;
      expect(isStrictlyPriorTheorem(t49, t49)).toBe(false);
      expect(isStrictlyPriorTheorem(t49, t410)).toBe(true);
      expect(isStrictlyPriorTheorem(t410, t49)).toBe(false);
    });

    it('allows side -> main, forbids main -> side and side -> other side unless explicit prerequisite', () => {
      const mainTri = index.get('main-lv1-01')!;
      const la03 = index.get('side-la-03')!;
      const nt04 = index.get('side-nt-04')!;

      expect(isStrictlyPriorTheorem(mainTri, la03)).toBe(true);
      expect(isStrictlyPriorTheorem(la03, mainTri)).toBe(false);
      expect(isStrictlyPriorTheorem(nt04, la03)).toBe(false);

      const mainWithExplicitSidePrereq = makeTheorem({
        id: 'main-lv8-99',
        track: 'main',
        level: 8,
        order: 99,
        title: 'Cross Track Example',
        prerequisites: ['side-la-03'],
      });
      expect(isStrictlyPriorTheorem(la03, mainWithExplicitSidePrereq)).toBe(true);
    });

    it('fails closed on corrupt inputs and self-referencing prerequisites', () => {
      const corruptSelf = makeTheorem({
        id: 'main-lv1-99',
        track: 'main',
        level: 1,
        order: 99,
        title: 'Corrupt',
        prerequisites: ['main-lv1-99'],
      });
      expect(isStrictlyPriorTheorem(corruptSelf, corruptSelf)).toBe(false);
      expect(isStrictlyPriorTheorem(null as unknown as Theorem, corruptSelf)).toBe(false);
      expect(
        isStrictlyPriorTheorem(
          { id: 'x', track: 'bad' as TrackId, level: 1, order: 1, title: 'Bad' } as Theorem,
          corruptSelf,
        ),
      ).toBe(false);
    });
  });

  describe('resolveDefinitionTheorem', () => {
    const { theorems, index } = makeFixture();

    it('resolves priority 1: explicit definition.theoremId and fails closed if invalid/self/forward', () => {
      const current = index.get('main-lv4-10')!;
      expect(
        resolveDefinitionTheorem(
          current,
          { term: 'Arbitrary Name', body: 'Desc', theoremId: 'main-lv1-01' },
          theorems,
          index,
        )?.id,
      ).toBe('main-lv1-01');

      // Explicit self, forward, nonexistent, prototype key, and Main -> Side all fail closed
      for (const badId of ['main-lv4-10', 'main-lv4-11', 'does-not-exist', '__proto__', 'side-la-01']) {
        expect(
          resolveDefinitionTheorem(
            current,
            { term: 'Triangle Inequality', body: 'By Theorem 4.9', theoremId: badId },
            theorems,
            index,
          ),
        ).toBeNull();
      }

      // Empty string theoremId is treated as omitted and falls through to citation matching
      expect(
        resolveDefinitionTheorem(
          current,
          { term: 'Mean Value Bound', body: 'By Theorem 4.9', theoremId: '' },
          theorems,
          index,
        )?.id,
      ).toBe('main-lv4-09');
    });

    it('resolves priority 2: explicit label citations across main and all 4 side tracks', () => {
      expect(
        resolveDefinitionTheorem(
          index.get('main-lv4-10')!,
          { term: 'Key Result', body: 'Follows from Theorem 4.9 directly.' },
          theorems,
          index,
        )?.id,
      ).toBe('main-lv4-09');

      // Citation in term takes precedence over citation in body
      expect(
        resolveDefinitionTheorem(
          index.get('main-lv4-10')!,
          { term: 'Result (Theorem 1.1)', body: 'See also Theorem 4.9.' },
          theorems,
          index,
        )?.id,
      ).toBe('main-lv1-01');

      // Side-track citations LA · N, NT · N, AA · N, TOP · N
      expect(
        resolveDefinitionTheorem(
          index.get('side-la-13')!,
          { term: 'Extension', body: 'By LA · 12, extend the basis.' },
          theorems,
          index,
        )?.id,
      ).toBe('side-la-12');
      expect(
        resolveDefinitionTheorem(
          index.get('side-nt-05')!,
          { term: 'Prime Property', body: 'By NT · 4, p divides a factor.' },
          theorems,
          index,
        )?.id,
      ).toBe('side-nt-04');
      expect(
        resolveDefinitionTheorem(
          index.get('side-aa-17')!,
          { term: 'Element Order', body: 'By AA · 16(2), the order divides.' },
          theorems,
          index,
        )?.id,
      ).toBe('side-aa-16');
      expect(
        resolveDefinitionTheorem(
          index.get('side-top-24')!,
          { term: 'Compactness', body: 'By TOP · 23, every closed subset is compact.' },
          theorems,
          index,
        )?.id,
      ).toBe('side-top-23');

      // Multiple citations pick strongest token overlap with term, breaking ties toward concluding theorem
      expect(
        resolveDefinitionTheorem(
          index.get('main-lv4-10')!,
          { term: 'Triangle Bound', body: 'By Theorem 4.9 and Theorem 1.1, this holds.' },
          theorems,
          index,
        )?.id,
      ).toBe('main-lv1-01');
      expect(
        resolveDefinitionTheorem(
          index.get('main-lv4-10')!,
          { term: 'Helper Fact', body: 'Using Theorem 1.1, Theorem 4.9 yields the claim.' },
          theorems,
          index,
        )?.id,
      ).toBe('main-lv4-09');

      // Self and forward citations are ignored
      expect(
        resolveDefinitionTheorem(
          index.get('main-lv4-09')!,
          { term: 'Forbidden', body: 'See Theorem 4.9 and Theorem 4.10 and Theorem 9.1.' },
          theorems,
          index,
        ),
      ).toBeNull();
    });

    it('resolves priority 3: exact and whole-phrase prerequisite title matches without substring false positives', () => {
      expect(
        resolveDefinitionTheorem(
          index.get('main-lv4-10')!,
          { term: 'Mean Value', body: 'Slope equals derivative.' },
          theorems,
          index,
        )?.id,
      ).toBe('main-lv4-09');

      // Pluralization handled cleanly at word boundary
      const pluralDef: TheoremDefinition = { term: 'Compact Subspaces', body: 'Definition.' };
      expect(
        resolveDefinitionTheorem(index.get('side-top-24')!, pluralDef, theorems, index)?.id,
      ).toBe('side-top-23');

      // Non-word-boundary substring "finite" must NOT match "infinite" (either direction)
      expect(
        resolveDefinitionTheorem(
          index.get('main-lv4-12')!,
          { term: 'Infinite', body: 'Unbounded.' },
          theorems,
          index,
        ),
      ).toBeNull();
      const afterInfinite = makeTheorem({
        id: 'main-lv4-13',
        track: 'main',
        level: 4,
        order: 13,
        title: 'Tail Estimate',
        prerequisites: ['main-lv4-12'],
      });
      expect(
        resolveDefinitionTheorem(
          afterInfinite,
          { term: 'Finite', body: 'Bounded.' },
          [...theorems, afterInfinite],
          new Map([...index, [afterInfinite.id, afterInfinite]]),
        ),
      ).toBeNull();

      // Short < 6 chars term should not trigger phrase match against longer prerequisite title
      expect(
        resolveDefinitionTheorem(
          index.get('main-lv4-10')!,
          { term: 'Value', body: 'A number.' },
          theorems,
          index,
        ),
      ).toBeNull();
    });

    it('resolves priority 4: exact prior title match preferring same track over Main Spine', () => {
      // Side track prefers its own prior Cauchy–Schwarz (side-la-02) over Main Spine (main-lv3-01)
      expect(
        resolveDefinitionTheorem(
          index.get('side-la-03')!,
          { term: 'Cauchy-Schwarz Inequality', body: 'Inner product bound.' },
          theorems,
          index,
        )?.id,
      ).toBe('side-la-02');

      // Side track matches foundational Main Spine theorem when no same-track exact match exists
      expect(
        resolveDefinitionTheorem(
          index.get('side-la-03')!,
          { term: 'Triangle Inequality', body: 'Distance bound.' },
          theorems,
          index,
        )?.id,
      ).toBe('main-lv1-01');

      // Main track does NOT match side track theorem by title
      expect(
        resolveDefinitionTheorem(
          index.get('main-lv4-10')!,
          { term: 'Dimension Theorem', body: 'Linear map rank.' },
          theorems,
          index,
        ),
      ).toBeNull();

      // Never matches a later same-track theorem
      expect(
        resolveDefinitionTheorem(
          index.get('main-lv1-01')!,
          { term: "Rolle's Theorem", body: 'Derivative zero.' },
          theorems,
          index,
        ),
      ).toBeNull();
    });

    it('fails closed without throwing on invalid arguments', () => {
      const t = index.get('main-lv1-01')!;
      expect(
        resolveDefinitionTheorem(null as unknown as Theorem, { term: 'X', body: 'Y' }, theorems, index),
      ).toBeNull();
      expect(
        resolveDefinitionTheorem(t, null as unknown as TheoremDefinition, theorems, index),
      ).toBeNull();
      expect(
        resolveDefinitionTheorem(
          t,
          { term: 123 as unknown as string, body: 'Y' },
          theorems,
          index,
        ),
      ).toBeNull();
      expect(
        resolveDefinitionTheorem(
          t,
          { term: 'X', body: 'Y' },
          null as unknown as Theorem[],
          index,
        ),
      ).toBeNull();
      expect(
        resolveDefinitionTheorem(
          t,
          { term: 'X', body: 'Y' },
          theorems,
          null as unknown as ReadonlyMap<string, Theorem>,
        ),
      ).toBeNull();
    });

    it('keeps WeakMap lookup cache consistent across repeated calls and array mutations', () => {
      const mutableTheorems = [...theorems];
      const current = index.get('side-la-03')!;

      // Repeated warm lookup hits WeakMap cache cleanly
      expect(
        resolveDefinitionTheorem(
          current,
          { term: 'Triangle Inequality', body: 'Distance bound.' },
          mutableTheorems,
          index,
        )?.id,
      ).toBe('main-lv1-01');
      expect(
        resolveDefinitionTheorem(
          current,
          { term: 'Triangle Inequality', body: 'Distance bound.' },
          mutableTheorems,
          index,
        )?.id,
      ).toBe('main-lv1-01');

      // Mutating array length invalidates cached lookup
      const extra = makeTheorem({
        id: 'main-lv9-01',
        track: 'main',
        level: 8,
        order: 50,
        title: 'Unique Extra Lemma',
      });
      mutableTheorems.push(extra);
      const nextIndex = new Map([...index, [extra.id, extra]]);
      expect(
        resolveDefinitionTheorem(
          current,
          { term: 'Unique Extra Lemma', body: 'Added later.' },
          mutableTheorems,
          nextIndex,
        )?.id,
      ).toBe('main-lv9-01');
    });
  });

  describe('getPrerequisiteAncestors & getUnderlyingProofCount', () => {
    it('returns sorted unique transitive ancestors in a diamond DAG and 0 for base proofs', () => {
      const { index } = makeFixture();
      const base = index.get('main-lv1-01')!;
      expect(getPrerequisiteAncestors(base, index)).toEqual([]);
      expect(getUnderlyingProofCount(base, index)).toBe(0);

      const diamond = index.get('main-lv1-03')!;
      const ancestors = getPrerequisiteAncestors(diamond, index);
      expect(ancestors.map((t) => t.id)).toEqual(['main-lv1-01', 'main-lv1-02']);
      expect(getUnderlyingProofCount(diamond, index)).toBe(2);

      const deep = index.get('main-lv4-10')!;
      expect(getPrerequisiteAncestors(deep, index).map((t) => t.id)).toEqual([
        'main-lv1-01',
        'main-lv1-02',
        'main-lv2-01',
        'main-lv4-09',
      ]);
      expect(getUnderlyingProofCount(deep, index)).toBe(4);
    });

    it('handles self-cycles, mutual cycles, 3-cycles, missing IDs, and corrupt inputs safely', () => {
      const a = makeTheorem({ id: 'a', track: 'main', level: 1, order: 1, title: 'A', prerequisites: ['a', 'c', 'missing'] });
      const b = makeTheorem({ id: 'b', track: 'main', level: 1, order: 2, title: 'B', prerequisites: ['a'] });
      const c = makeTheorem({ id: 'c', track: 'main', level: 1, order: 3, title: 'C', prerequisites: ['b'] });
      const cycleIndex = new Map<string, Theorem>([
        ['a', a],
        ['b', b],
        ['c', c],
      ]);

      expect(getPrerequisiteAncestors(c, cycleIndex).map((t) => t.id)).toEqual(['a', 'b']);
      expect(getPrerequisiteAncestors(a, cycleIndex).map((t) => t.id)).toEqual(['b', 'c']);
      expect(getUnderlyingProofCount(a, cycleIndex)).toBe(2);
      expect(getPrerequisiteAncestors(null as unknown as Theorem, cycleIndex)).toEqual([]);
      expect(getPrerequisiteAncestors(a, null as unknown as ReadonlyMap<string, Theorem>)).toEqual([]);
    });
  });

  describe('buildPrerequisiteLineage', () => {
    const sampleAxioms: AxiomEntry[] = [
      {
        id: 'axiom-alpha',
        category: 'logic',
        order: 2,
        kind: 'axiom',
        title: 'Alpha Rule',
        aliases: [],
        statement: 'Alpha.',
        intuition: 'Base alpha.',
        tags: ['logic'],
      },
      {
        id: 'axiom-beta',
        category: 'integers',
        order: 1,
        kind: 'definition',
        title: 'Beta Definition',
        aliases: ['Beta'],
        statement: 'Beta.',
        intuition: 'Base beta.',
        tags: ['integers'],
      },
      {
        id: 'axiom-gamma',
        category: 'sets',
        order: 3,
        kind: 'axiom',
        title: 'Gamma Axiom',
        aliases: [],
        statement: 'Gamma.',
        intuition: 'Base gamma.',
        tags: ['sets'],
      },
      {
        id: 'axiom-tie',
        category: 'sets',
        order: 2,
        kind: 'axiom',
        title: 'Tie Rule',
        aliases: [],
        statement: 'Tie.',
        intuition: 'Tie.',
        tags: ['sets'],
      },
    ];

    it('builds exact BFS depth levels for linear chains and sorts bedrock axioms by order', () => {
      const t1 = makeTheorem({
        id: 'main-lv1-01',
        track: 'main',
        level: 1,
        order: 1,
        title: 'Base Lemma',
        definitions: [{ term: 'Gamma Axiom', body: 'Gamma.' }],
      });
      const t2 = makeTheorem({
        id: 'main-lv1-02',
        track: 'main',
        level: 1,
        order: 2,
        title: 'Step Two',
        prerequisites: ['main-lv1-01'],
        definitions: [{ term: 'Alpha Rule', body: 'Alpha.' }],
      });
      const t3 = makeTheorem({
        id: 'main-lv1-03',
        track: 'main',
        level: 1,
        order: 3,
        title: 'Step Three',
        prerequisites: ['main-lv1-02'],
        definitions: [
          { term: 'Beta', body: 'Beta alias.' },
          { term: 'Alpha Rule', body: 'Duplicate alpha should deduplicate.' },
          { term: 'Tie Rule', body: 'Same order as alpha, breaks ties by id.' },
        ],
      });
      const list = [t1, t2, t3];
      const idx = createTheoremIndex(list);

      const lineage = buildPrerequisiteLineage(t3, idx, list, sampleAxioms);
      expect(lineage.directCount).toBe(1);
      expect(lineage.totalTheorems).toBe(2);
      expect(lineage.maxDepth).toBe(2);
      expect(lineage.totalAxioms).toBe(4);
      expect(lineage.levels.map((lv) => ({ depth: lv.depth, ids: lv.theorems.map((t) => t.id) }))).toEqual([
        { depth: 1, ids: ['main-lv1-02'] },
        { depth: 2, ids: ['main-lv1-01'] },
      ]);
      expect(lineage.bedrockAxioms.map((a) => a.id)).toEqual([
        'axiom-beta',
        'axiom-alpha',
        'axiom-tie',
        'axiom-gamma',
      ]);
      expect(Object.isFrozen(lineage)).toBe(true);
      expect(Object.isFrozen(lineage.levels)).toBe(true);
      expect(Object.isFrozen(lineage.levels[0]!)).toBe(true);
      expect(Object.isFrozen(lineage.levels[0]!.theorems)).toBe(true);
      expect(Object.isFrozen(lineage.bedrockAxioms)).toBe(true);
    });

    it('deduplicates diamond DAG ancestors at shortest-path depth and sorts within levels', () => {
      const a = makeTheorem({ id: 'main-lv1-01', track: 'main', level: 1, order: 1, title: 'A' });
      const b = makeTheorem({ id: 'main-lv1-02', track: 'main', level: 1, order: 2, title: 'B', prerequisites: ['main-lv1-01'] });
      const c = makeTheorem({ id: 'main-lv1-03', track: 'main', level: 1, order: 3, title: 'C', prerequisites: ['main-lv1-01'] });
      const d = makeTheorem({
        id: 'main-lv1-04',
        track: 'main',
        level: 1,
        order: 4,
        title: 'D',
        prerequisites: ['main-lv1-03', 'main-lv1-02', 'main-lv1-02'],
      });
      const e = makeTheorem({
        id: 'main-lv1-05',
        track: 'main',
        level: 1,
        order: 5,
        title: 'E',
        prerequisites: ['main-lv1-02', 'main-lv1-01'],
      });
      const list = [a, b, c, d, e];
      const idx = createTheoremIndex(list);

      const dLineage = buildPrerequisiteLineage(d, idx, list, sampleAxioms);
      expect(dLineage.directCount).toBe(2);
      expect(dLineage.totalTheorems).toBe(3);
      expect(dLineage.maxDepth).toBe(2);
      expect(dLineage.levels.map((lv) => ({ depth: lv.depth, ids: lv.theorems.map((t) => t.id) }))).toEqual([
        { depth: 1, ids: ['main-lv1-02', 'main-lv1-03'] },
        { depth: 2, ids: ['main-lv1-01'] },
      ]);

      // Shortcut diamond: main-lv1-01 is directly referenced by E AND indirectly via B -> stays at depth 1 only
      const eLineage = buildPrerequisiteLineage(e, idx, list, sampleAxioms);
      expect(eLineage.directCount).toBe(2);
      expect(eLineage.totalTheorems).toBe(2);
      expect(eLineage.maxDepth).toBe(1);
      expect(eLineage.levels.map((lv) => ({ depth: lv.depth, ids: lv.theorems.map((t) => t.id) }))).toEqual([
        { depth: 1, ids: ['main-lv1-01', 'main-lv1-02'] },
      ]);
    });

    it('terminates safely on self-cycles, mutual cycles, 3-cycles, and missing IDs', () => {
      const a = makeTheorem({ id: 'a', track: 'main', level: 1, order: 1, title: 'A', prerequisites: ['a', 'c', 'missing'] });
      const b = makeTheorem({ id: 'b', track: 'main', level: 1, order: 2, title: 'B', prerequisites: ['a'] });
      const c = makeTheorem({ id: 'c', track: 'main', level: 1, order: 3, title: 'C', prerequisites: ['b'] });
      const list = [a, b, c];
      const cycleIdx = new Map<string, Theorem>([
        ['a', a],
        ['b', b],
        ['c', c],
      ]);

      const lineageA = buildPrerequisiteLineage(a, cycleIdx, list, sampleAxioms);
      expect(lineageA.directCount).toBe(1);
      expect(lineageA.totalTheorems).toBe(2);
      expect(lineageA.maxDepth).toBe(2);
      expect(lineageA.levels.map((lv) => ({ depth: lv.depth, ids: lv.theorems.map((t) => t.id) }))).toEqual([
        { depth: 1, ids: ['c'] },
        { depth: 2, ids: ['b'] },
      ]);
    });

    it('supports base theorems with axioms only, empty lineage, and cache invalidation on mutation', () => {
      const baseWithAxioms = makeTheorem({
        id: 'main-lv1-01',
        track: 'main',
        level: 1,
        order: 1,
        title: 'Base With Axioms',
        definitions: [
          { term: 'Alpha Rule', body: 'Alpha.' },
          { term: 'Beta', body: 'Beta.' },
        ],
      });
      const bare = makeTheorem({
        id: 'main-lv1-02',
        track: 'main',
        level: 1,
        order: 2,
        title: 'Bare Theorem',
        definitions: [{ term: 'Local Term', body: 'Local only.' }],
      });
      const list = [baseWithAxioms, bare];
      const idx = createTheoremIndex(list);

      const baseLineage = buildPrerequisiteLineage(baseWithAxioms, idx, list, sampleAxioms);
      expect(baseLineage.directCount).toBe(0);
      expect(baseLineage.totalTheorems).toBe(0);
      expect(baseLineage.maxDepth).toBe(0);
      expect(baseLineage.levels).toEqual([]);
      expect(baseLineage.totalAxioms).toBe(2);
      expect(baseLineage.bedrockAxioms.map((a) => a.id)).toEqual(['axiom-beta', 'axiom-alpha']);

      const bareLineage = buildPrerequisiteLineage(bare, idx, list, sampleAxioms);
      expect(bareLineage).toEqual({
        directCount: 0,
        totalTheorems: 0,
        totalAxioms: 0,
        maxDepth: 0,
        levels: [],
        bedrockAxioms: [],
      });

      // Mutating definitions array length invalidates cached direct axioms
      bare.definitions.push({ term: 'Gamma Axiom', body: 'Added.' });
      const updatedLineage = buildPrerequisiteLineage(bare, idx, list, sampleAxioms);
      expect(updatedLineage.bedrockAxioms.map((a) => a.id)).toEqual(['axiom-gamma']);
    });

    it('fails closed without throwing on null, undefined, or invalid inputs', () => {
      const { theorems, index } = makeFixture();
      const t = index.get('main-lv1-01')!;
      const empty = {
        directCount: 0,
        totalTheorems: 0,
        totalAxioms: 0,
        maxDepth: 0,
        levels: [],
        bedrockAxioms: [],
      };

      expect(buildPrerequisiteLineage(null as unknown as Theorem, index, theorems, sampleAxioms)).toEqual(empty);
      expect(buildPrerequisiteLineage(undefined as unknown as Theorem, index, theorems, sampleAxioms)).toEqual(empty);
      expect(
        buildPrerequisiteLineage(t, null as unknown as ReadonlyMap<string, Theorem>, theorems, sampleAxioms),
      ).toEqual(empty);
      expect(
        buildPrerequisiteLineage(
          { id: 'bad', track: 'invalid' as TrackId, level: 1, order: 1, title: 'Bad' } as Theorem,
          index,
          theorems,
          sampleAxioms,
        ),
      ).toEqual(empty);

      // Invalid theorems / axioms arrays degrade bedrockAxioms cleanly while preserving valid theorem levels
      const t2 = index.get('main-lv1-02')!;
      const degraded = buildPrerequisiteLineage(
        t2,
        index,
        null as unknown as Theorem[],
        null as unknown as AxiomEntry[],
      );
      expect(degraded.totalTheorems).toBe(1);
      expect(degraded.bedrockAxioms).toEqual([]);
      expect(degraded.totalAxioms).toBe(0);
    });
  });

  describe('drill-down stack state machine', () => {
    it('pushes, prevents consecutive duplicates, truncates cycles, and never mutates input', () => {
      const initial: readonly string[] = Object.freeze([]);
      const s1 = pushDrillDown(initial, 'a', 'b');
      expect(s1).toEqual(['a']);

      const s2 = pushDrillDown(s1, 'b', 'c');
      expect(s2).toEqual(['a', 'b']);

      // Consecutive duplicate of `fromTheoremId` is ignored
      expect(pushDrillDown(s2, 'b', 'd')).toEqual(['a', 'b']);

      // Drilling to an ancestor already in stack truncates cycle cleanly
      expect(pushDrillDown(s2, 'c', 'b')).toEqual(['a']);
      expect(pushDrillDown(s2, 'c', 'a')).toEqual([]);

      // Invalid / equal IDs fail closed
      expect(pushDrillDown(s2, '', 'c')).toEqual(['a', 'b']);
      expect(pushDrillDown(s2, 'c', '')).toEqual(['a', 'b']);
      expect(pushDrillDown(s2, 'c', 'c')).toEqual(['a', 'b']);
      expect(pushDrillDown(null as unknown as string[], 'a', 'b')).toEqual(['a']);
    });

    it('pops, jumps by index, and clears safely with fail-closed bounds checks', () => {
      expect(popDrillDown([])).toEqual({ targetId: null, nextStack: [] });
      expect(popDrillDown(['a', 'b'])).toEqual({ targetId: 'b', nextStack: ['a'] });
      expect(popDrillDown(['a'])).toEqual({ targetId: 'a', nextStack: [] });

      expect(jumpToDrillDownIndex(['a', 'b', 'c'], 1)).toEqual({
        targetId: 'b',
        nextStack: ['a'],
      });
      expect(jumpToDrillDownIndex(['a', 'b', 'c'], 0)).toEqual({
        targetId: 'a',
        nextStack: [],
      });
      expect(jumpToDrillDownIndex(['a', 'b'], -1)).toEqual({
        targetId: null,
        nextStack: ['a', 'b'],
      });
      expect(jumpToDrillDownIndex(['a', 'b'], 2)).toEqual({
        targetId: null,
        nextStack: ['a', 'b'],
      });
      expect(jumpToDrillDownIndex(['a', 'b'], 0.5)).toEqual({
        targetId: null,
        nextStack: ['a', 'b'],
      });
      expect(jumpToDrillDownIndex(['a', 'b'], Number.NaN)).toEqual({
        targetId: null,
        nextStack: ['a', 'b'],
      });
      expect(clearDrillDown()).toEqual([]);
    });
  });
});
