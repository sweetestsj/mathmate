import { describe, expect, it } from 'vitest';
import { validateCurriculum, validateCurriculumPacks } from '../../src/core/validator';
import type { CurriculumPack, Theorem } from '../../src/core/types';

function makeValidTheorem(
  id: string,
  order: number,
  overrides: Partial<Theorem> = {},
): Theorem {
  return {
    id,
    track: 'main',
    level: 1,
    order,
    title: `Theorem ${order}: $n = ${order}$`,
    tags: ['foundations'],
    prerequisites: [],
    statement: `Show that $n + 0 = n$ for $n = ${order}$.`,
    definitions: [{ term: 'Integer', body: 'An element $n \\in \\mathbb{Z}$.' }],
    hints: [
      'Unpack the definition of $0$.',
      'Use additive identity in $\\mathbb{Z}$.',
      'Conclude $$n + 0 = n.$$',
    ],
    proof: 'By the additive identity axiom in $\\mathbb{Z}$, $$n + 0 = n.$$',
    takeaway: 'Identities simplify directly when matching $0$.',
    ...overrides,
  };
}

function makeValidPack(overrides: Partial<CurriculumPack> = {}): CurriculumPack {
  return {
    packId: 'main-lv1',
    track: 'main',
    level: 1,
    title: 'Proof Foundations',
    theorems: [
      makeValidTheorem('t1', 1),
      makeValidTheorem('t2', 2, { prerequisites: ['t1'] }),
    ],
    ...overrides,
  };
}

describe('curriculum pack validator', () => {
  it('accepts valid packs with DAG prerequisites and strict KaTeX', () => {
    const pack1 = makeValidPack();
    const pack2: CurriculumPack = {
      packId: 'side-la',
      track: 'linear-algebra',
      level: 1,
      title: 'Linear Algebra',
      theorems: [
        makeValidTheorem('la-1', 1, {
          track: 'linear-algebra',
          level: 1,
          prerequisites: ['t2'],
        }),
      ],
    };

    const res = validateCurriculum([pack1, pack2]);
    expect(res.ok).toBe(true);
    expect(res.errors).toEqual([]);
    expect(res.packCount).toBe(2);
    expect(res.theoremCount).toBe(3);
  });

  it('rejects empty packs, non-object packs, duplicate IDs, and track/level mismatches', () => {
    expect(validateCurriculumPacks([]).ok).toBe(false);

    const p1 = makeValidPack({
      theorems: [
        makeValidTheorem('dup-id', 1),
        makeValidTheorem('dup-id', 2, { track: 'topology', level: 3 }),
      ],
    });
    const res = validateCurriculum([p1]);
    expect(res.ok).toBe(false);
    expect(res.errors.some((e) => e.message.includes('Duplicate theorem id'))).toBe(true);
    expect(res.errors.some((e) => e.field === 'track')).toBe(true);
    expect(res.errors.some((e) => e.field === 'level')).toBe(true);

    const badSide = makeValidPack({
      packId: 'bad-side',
      track: 'number-theory',
      level: 2,
      theorems: [makeValidTheorem('nt-1', 1, { track: 'number-theory', level: 2 })],
    });
    const sideRes = validateCurriculum([badSide]);
    expect(sideRes.ok).toBe(false);
    expect(sideRes.errors.some((e) => e.message.includes('Side track level must be 1'))).toBe(
      true,
    );

    const dupSection = validateCurriculum([
      makeValidPack({ packId: 'p-a' }),
      makeValidPack({
        packId: 'p-a',
        theorems: [makeValidTheorem('other-id', 1)],
      }),
    ]);
    expect(dupSection.ok).toBe(false);
    expect(dupSection.errors.some((e) => e.message.includes('Duplicate packId'))).toBe(true);
    expect(dupSection.errors.some((e) => e.message.includes('Duplicate pack for track'))).toBe(
      true,
    );
  });

  it('rejects non-contiguous or duplicate theorem orders within a pack', () => {
    const gapPack = makeValidPack({
      theorems: [makeValidTheorem('t1', 1), makeValidTheorem('t3', 3)],
    });
    const gapRes = validateCurriculum([gapPack]);
    expect(gapRes.ok).toBe(false);
    expect(gapRes.errors.some((e) => e.message.includes('exceeds pack size'))).toBe(true);
    expect(gapRes.errors.some((e) => e.message.includes('Missing order 2'))).toBe(true);

    const dupOrderPack = makeValidPack({
      theorems: [makeValidTheorem('t1', 1), makeValidTheorem('t2', 1)],
    });
    const dupRes = validateCurriculum([dupOrderPack]);
    expect(dupRes.ok).toBe(false);
    expect(dupRes.errors.some((e) => e.message.includes('Duplicate order 1'))).toBe(true);
  });

  it('rejects missing prerequisites, self-references, forward same-pack prereqs, and cross-pack cycles', () => {
    const pack1 = makeValidPack({
      theorems: [
        makeValidTheorem('t1', 1, { prerequisites: ['t2'] }), // forward same-pack prereq!
        makeValidTheorem('t2', 2, { prerequisites: ['t2', 'missing-id'] }), // self-ref + missing!
      ],
    });
    const res1 = validateCurriculum([pack1]);
    expect(res1.ok).toBe(false);
    expect(res1.errors.some((e) => e.message.includes('must precede'))).toBe(true);
    expect(res1.errors.some((e) => e.message.includes('cannot list itself'))).toBe(true);
    expect(res1.errors.some((e) => e.message.includes('does not exist'))).toBe(true);

    // Cross-pack cycle: p1/t1 -> p2/t2 -> p1/t1
    const cyclePack1 = makeValidPack({
      packId: 'p1',
      track: 'main',
      level: 1,
      theorems: [makeValidTheorem('a1', 1, { prerequisites: ['b1'] })],
    });
    const cyclePack2 = makeValidPack({
      packId: 'p2',
      track: 'main',
      level: 2,
      theorems: [makeValidTheorem('b1', 1, { level: 2, prerequisites: ['a1'] })],
    });
    const cycleRes = validateCurriculum([cyclePack1, cyclePack2]);
    expect(cycleRes.ok).toBe(false);
    expect(cycleRes.errors.some((e) => e.message.includes('cycle detected'))).toBe(true);
  });

  it('catches broken LaTeX and missing schema fields across every text field', () => {
    const badLatexPack = makeValidPack({
      theorems: [
        makeValidTheorem('t1', 1, {
          title: 'Bad $\\nope$',
          statement: 'Unclosed $x > 0',
          definitions: [{ term: 'Bad $\\badterm$', body: 'Bad $$\\frac{1}$$' }],
          hints: ['Good hint', 'Bad $\\badhint$', 'Good hint 3'],
          proof: 'Bad $$\\unknownproof$$',
          takeaway: 'Bad $\\badtakeaway$',
        }),
      ],
    });

    const res = validateCurriculum([badLatexPack]);
    expect(res.ok).toBe(false);
    const fields = new Set(res.errors.map((e) => e.field));
    expect(fields).toEqual(
      new Set([
        'title',
        'statement',
        'definitions[0].term',
        'definitions[0].body',
        'hints[1]',
        'proof',
        'takeaway',
      ]),
    );
  });

  it('rejects forbidden Object.prototype keys and non-slug/control characters in IDs', () => {
    const badIds = [
      '__proto__',
      'constructor',
      'prototype',
      'toString',
      'valueOf',
      'bad id',
      'bad\nid',
      '../escape',
      '_leading',
    ];

    for (const badId of badIds) {
      const pack = makeValidPack({
        theorems: [makeValidTheorem(badId, 1)],
      });
      const res = validateCurriculum([pack]);
      expect(res.ok).toBe(false);
      expect(res.errors.some((e) => e.field.endsWith('.id'))).toBe(true);
    }

    const badPackId = validateCurriculum([makeValidPack({ packId: 'constructor' })]);
    expect(badPackId.ok).toBe(false);
    expect(badPackId.errors.some((e) => e.field === 'packId')).toBe(true);
  });

  it('validates optional examProof strictly when present and ignores when omitted', () => {
    const validWithExam = makeValidPack({
      theorems: [
        makeValidTheorem('t1', 1, {
          examProof: '$$n + 0 = n. \\quad \\blacksquare$$',
        }),
        makeValidTheorem('t2', 2, { prerequisites: ['t1'] }),
      ],
    });
    const okRes = validateCurriculum([validWithExam]);
    expect(okRes.ok).toBe(true);
    expect(okRes.errors).toEqual([]);

    const invalidCases: Array<{ label: string; value: unknown; expectedMsg: string }> = [
      { label: 'empty string', value: '', expectedMsg: 'non-empty string' },
      { label: 'whitespace only', value: '   \n\t ', expectedMsg: 'non-empty string' },
      { label: 'null', value: null, expectedMsg: 'non-empty string' },
      { label: 'number', value: 123, expectedMsg: 'non-empty string' },
      { label: 'unknown macro', value: '$$\\noSuchMacro$$', expectedMsg: 'Undefined control sequence' },
      { label: 'unclosed delimiter', value: 'Let $x > 0', expectedMsg: 'Unclosed math delimiter' },
      { label: 'empty math', value: '$$   $$', expectedMsg: 'Empty math expression' },
      { label: 'raw markdown bold', value: '**Step 1:** $x = 1$.', expectedMsg: 'raw Markdown "**"' },
      { label: 'escaped literal dollar outside math', value: 'Cost \\$5 and $x = 1$.', expectedMsg: 'unrendered "$"' },
    ];

    for (const testCase of invalidCases) {
      const pack = makeValidPack({
        theorems: [
          makeValidTheorem('t1', 1, {
            examProof: testCase.value as string,
          }),
        ],
      });
      const res = validateCurriculum([pack]);
      expect(res.ok, `Expected examProof (${testCase.label}) to fail`).toBe(false);
      expect(
        res.errors.some(
          (e) => e.field === 'examProof' && e.message.includes(testCase.expectedMsg),
        ),
        `Expected examProof error containing "${testCase.expectedMsg}" for ${testCase.label}, got ${JSON.stringify(res.errors)}`,
      ).toBe(true);
    }
  });
});
