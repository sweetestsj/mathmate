import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseBackup, serializeBackup } from '../../src/core/backup';
import {
  compareTheorems,
  createTheoremIndex,
  getHeaderLabel,
  getNextTheorem,
  getReviewQueue,
  getSectionsSummary,
  getTheoremNumberLabel,
} from '../../src/core/curriculum';
import {
  buildPrerequisiteLineage,
  getPrerequisiteAncestors,
  getUnderlyingProofCount,
  isStrictlyPriorTheorem,
  resolveDefinitionTheorem,
} from '../../src/core/drilldown';
import { computeMaxHintTier, revealNextHint } from '../../src/core/hints';
import { parseMathSegments } from '../../src/core/math';
import {
  getTheoremsUsingAxiom,
  groupAxiomsByCategory,
  resolveDefinitionTarget,
} from '../../src/core/axioms';
import { searchCurriculum } from '../../src/core/search';
import { validateAxiomsPack, validateCurriculum } from '../../src/core/validator';
import type { AppSettings, ProgressMap } from '../../src/core/types';
import { loadAllAxioms, loadAxiomsPack } from '../../src/data/axioms';
import { loadAllTheorems, loadCurriculumPacks } from '../../src/data/packs';

describe('packs-loader integration', () => {
  it('loads packs eagerly via Vite glob and passes curriculum validator', () => {
    const packs = loadCurriculumPacks();
    expect(packs).toHaveLength(12);

    const validation = validateCurriculum(packs);
    expect(validation.ok).toBe(true);
    expect(validation.errors).toEqual([]);
    expect(validation.theoremCount).toBe(475);

    const theorems = loadAllTheorems();
    expect(theorems).toHaveLength(475);
    expect(theorems[0]?.id).toBe('main-lv1-01');

    const lv1 = theorems.filter((t) => t.track === 'main' && t.level === 1);
    const lv2 = theorems.filter((t) => t.track === 'main' && t.level === 2);
    const lv3 = theorems.filter((t) => t.track === 'main' && t.level === 3);
    const lv4 = theorems.filter((t) => t.track === 'main' && t.level === 4);
    const lv5 = theorems.filter((t) => t.track === 'main' && t.level === 5);
    const lv6 = theorems.filter((t) => t.track === 'main' && t.level === 6);
    const lv7 = theorems.filter((t) => t.track === 'main' && t.level === 7);
    const lv8 = theorems.filter((t) => t.track === 'main' && t.level === 8);
    const la = theorems.filter((t) => t.track === 'linear-algebra');
    const nt = theorems.filter((t) => t.track === 'number-theory');
    const aa = theorems.filter((t) => t.track === 'abstract-algebra');
    const top = theorems.filter((t) => t.track === 'topology');
    expect(lv1).toHaveLength(35);
    expect(lv2).toHaveLength(35);
    expect(lv3).toHaveLength(40);
    expect(lv4).toHaveLength(45);
    expect(lv5).toHaveLength(35);
    expect(lv6).toHaveLength(45);
    expect(lv7).toHaveLength(35);
    expect(lv8).toHaveLength(35);
    expect(la).toHaveLength(45);
    expect(nt).toHaveLength(40);
    expect(aa).toHaveLength(45);
    expect(top).toHaveLength(40);
    expect(lv5[0]?.id).toBe('main-lv5-01');
    expect(lv5[lv5.length - 1]?.id).toBe('main-lv5-35');
    expect(lv6[0]?.id).toBe('main-lv6-01');
    expect(lv6[lv6.length - 1]?.id).toBe('main-lv6-45');
    expect(lv7[0]?.id).toBe('main-lv7-01');
    expect(lv7[lv7.length - 1]?.id).toBe('main-lv7-35');
    expect(lv8[0]?.id).toBe('main-lv8-01');
    expect(lv8[lv8.length - 1]?.id).toBe('main-lv8-35');
    expect(la[0]?.id).toBe('side-la-01');
    expect(la[la.length - 1]?.id).toBe('side-la-45');
    expect(nt[0]?.id).toBe('side-nt-01');
    expect(nt[nt.length - 1]?.id).toBe('side-nt-40');
    expect(aa[0]?.id).toBe('side-aa-01');
    expect(aa[aa.length - 1]?.id).toBe('side-aa-45');
    expect(top[0]?.id).toBe('side-top-01');
    expect(top[top.length - 1]?.id).toBe('side-top-40');
  }, 30_000);

  it('wires curriculum, hints, review queue, and backup end-to-end', () => {
    const theorems = loadAllTheorems();
    expect(theorems).toHaveLength(475);

    const first = theorems[0]!;
    const second = theorems[1]!;

    expect(getTheoremNumberLabel(first)).toBe('THEOREM 1.1');
    const lv1Count = theorems.filter((t) => t.track === 'main' && t.level === 1).length;
    expect(getHeaderLabel(first, lv1Count)).toBe(`Main · Lv. 1 · 1/${lv1Count}`);

    let tier = revealNextHint(0);
    tier = revealNextHint(tier);
    const maxTier = computeMaxHintTier(0, tier);
    expect(maxTier).toBe(2);

    const progress: ProgressMap = {
      [first.id]: { status: 'with-hints', maxHintTier: maxTier, updatedAt: 100 },
      [second.id]: { status: 'revisit', maxHintTier: 1, updatedAt: 200 },
    };

    const next = getNextTheorem(theorems, progress, first.id);
    expect(next?.id).toBe(second.id);

    const review = getReviewQueue(theorems, progress);
    expect(review.map((t) => t.id)).toEqual([first.id, second.id]);

    const summaries = getSectionsSummary(theorems, progress);
    const lv1 = summaries.find((s) => s.meta.key === 'main-1')!;
    expect(lv1.withHints).toBe(1);
    expect(lv1.revisit).toBe(1);
    expect(lv1.attempted).toBe(2);

    const settings: AppSettings = {
      theme: 'light',
      currentTheoremId: next?.id ?? null,
      wakeLockPreferred: false,
      fontScale: 'standard',
    };
    const serialized = serializeBackup({ settings, progress, exportedAt: 12345 });
    const restored = parseBackup(serialized, {
      knownTheoremIds: new Set(theorems.map((t) => t.id)),
    });
    expect(restored.ok).toBe(true);
    if (restored.ok) {
      expect(restored.payload.progress).toEqual(progress);
      expect(restored.payload.settings.currentTheoremId).toBe(second.id);
    }
  });

  it('keeps src/core/ strictly free of DOM, network, storage, and Node side effects', () => {
    const coreDir = path.resolve(process.cwd(), 'src/core');
    const files = fs.readdirSync(coreDir).filter((f) => f.endsWith('.ts'));
    expect(files.length).toBeGreaterThanOrEqual(6);

    const forbiddenPatterns = [
      /\bwindow\b/,
      /\bdocument\b/,
      /\blocalStorage\b/,
      /\bsessionStorage\b/,
      /\bindexedDB\b/,
      /\bfetch\s*\(/,
      /\bXMLHttpRequest\b/,
      /\bnavigator\b/,
      /['"]node:/,
    ];

    for (const file of files) {
      const content = fs.readFileSync(path.join(coreDir, file), 'utf8');
      for (const pattern of forbiddenPatterns) {
        expect(content).not.toMatch(pattern);
      }
    }
  });

  it('forbids forward Theorem L.O and side-track citations across theorem prose', () => {
    const theorems = loadAllTheorems();
    const mainTheorems = theorems.filter((t) => t.track === 'main');
    const mainKeys = new Set(mainTheorems.map((t) => `${t.level}.${t.order}`));

    for (const theorem of mainTheorems) {
      const fields = [
        theorem.title,
        theorem.statement,
        ...theorem.definitions.flatMap((d) => [d.term, d.body]),
        ...theorem.hints,
        theorem.proof,
        ...(theorem.examProof !== undefined ? [theorem.examProof] : []),
        theorem.takeaway,
      ];

      for (const text of fields) {
        const citationGroups = text.matchAll(
          /(?:Theorems?|Thm\.\s*\}?)\s*([0-9]+\.[0-9]+(?:\s*(?:,|and)\s*[0-9]+\.[0-9]+)*)/g,
        );
        for (const group of citationGroups) {
          const refs = group[1]!.matchAll(/([0-9]+)\.([0-9]+)/g);
          for (const ref of refs) {
            const refLevel = Number(ref[1]);
            const refOrder = Number(ref[2]);
            expect(
              mainKeys.has(`${refLevel}.${refOrder}`),
              `${theorem.id} references nonexistent Theorem ${refLevel}.${refOrder}`,
            ).toBe(true);
            const isPriorTheorem =
              refLevel < theorem.level ||
              (refLevel === theorem.level && refOrder < theorem.order);
            expect(
              isPriorTheorem,
              `${theorem.id} contains forward or self citation Theorem ${refLevel}.${refOrder}`,
            ).toBe(true);
          }
        }
      }
    }

    const sideTracks = [
      { track: 'linear-algebra' as const, code: 'LA', prefix: 'side-la-' },
      { track: 'number-theory' as const, code: 'NT', prefix: 'side-nt-' },
      { track: 'abstract-algebra' as const, code: 'AA', prefix: 'side-aa-' },
      { track: 'topology' as const, code: 'TOP', prefix: 'side-top-' },
    ];

    for (const { track, code, prefix } of sideTracks) {
      const trackTheorems = theorems.filter((t) => t.track === track);
      const trackOrders = new Set(trackTheorems.map((t) => t.order));

      for (const theorem of trackTheorems) {
        for (const prereq of theorem.prerequisites) {
          expect(
            prereq.startsWith(prefix),
            `${theorem.id} has non-self-contained prerequisite "${prereq}"`,
          ).toBe(true);
        }

        const fields = [
          theorem.title,
          theorem.statement,
          ...theorem.definitions.flatMap((d) => [d.term, d.body]),
          ...theorem.hints,
          theorem.proof,
          ...(theorem.examProof !== undefined ? [theorem.examProof] : []),
          theorem.takeaway,
        ];

        const codePattern = new RegExp(`\\b${code}\\s*·\\s*([0-9]+)`, 'g');
        for (const text of fields) {
          expect(
            text,
            `${theorem.id} cites Main-track Theorem L.O instead of remaining self-contained`,
          ).not.toMatch(/(?:Theorems?|Thm\.\s*\}?)\s*[0-9]+\.[0-9]+/);

          for (const match of text.matchAll(codePattern)) {
            const refOrder = Number(match[1]);
            expect(
              trackOrders.has(refOrder),
              `${theorem.id} references nonexistent ${code} · ${refOrder}`,
            ).toBe(true);
            expect(
              refOrder < theorem.order,
              `${theorem.id} contains forward or self citation ${code} · ${refOrder}`,
            ).toBe(true);
          }
        }
      }
    }
  });

  it('forbids raw Markdown ** tokens in non-math prose across all 475 theorems', () => {
    const theorems = loadAllTheorems();
    expect(theorems).toHaveLength(475);

    for (const theorem of theorems) {
      const fields = [
        theorem.title,
        theorem.statement,
        ...theorem.definitions.flatMap((d) => [d.term, d.body]),
        ...theorem.hints,
        theorem.proof,
        ...(theorem.examProof !== undefined ? [theorem.examProof] : []),
        theorem.takeaway,
      ];

      for (const text of fields) {
        const segments = parseMathSegments(text);
        for (const seg of segments) {
          if (seg.type === 'text') {
            expect(
              seg.value,
              `${theorem.id} contains raw Markdown ** token in non-math prose`,
            ).not.toContain('**');
          }
        }
      }
    }
  });

  it('provides rigorous symbolic examProof ending in \\blacksquare for all 475 theorems across all 12 packs', () => {
    const theorems = loadAllTheorems();
    const mainSpine = theorems.filter(
      (t) => t.track === 'main' && t.level >= 1 && t.level <= 8,
    );
    const laTrack = theorems.filter((t) => t.track === 'linear-algebra');
    const ntTrack = theorems.filter((t) => t.track === 'number-theory');
    const aaTrack = theorems.filter((t) => t.track === 'abstract-algebra');
    const topTrack = theorems.filter((t) => t.track === 'topology');
    expect(mainSpine).toHaveLength(305);
    expect(mainSpine.filter((t) => t.level === 1)).toHaveLength(35);
    expect(mainSpine.filter((t) => t.level === 2)).toHaveLength(35);
    expect(mainSpine.filter((t) => t.level === 3)).toHaveLength(40);
    expect(mainSpine.filter((t) => t.level === 4)).toHaveLength(45);
    expect(mainSpine.filter((t) => t.level === 5)).toHaveLength(35);
    expect(mainSpine.filter((t) => t.level === 6)).toHaveLength(45);
    expect(mainSpine.filter((t) => t.level === 7)).toHaveLength(35);
    expect(mainSpine.filter((t) => t.level === 8)).toHaveLength(35);
    expect(laTrack).toHaveLength(45);
    expect(ntTrack).toHaveLength(40);
    expect(aaTrack).toHaveLength(45);
    expect(topTrack).toHaveLength(40);

    const covered = [...mainSpine, ...laTrack, ...ntTrack, ...aaTrack, ...topTrack];
    expect(covered).toHaveLength(475);
    expect(covered).toHaveLength(theorems.length);

    const mainKeys = new Set(
      theorems.filter((t) => t.track === 'main').map((t) => `${t.level}.${t.order}`),
    );
    const sideMeta: Partial<
      Record<
        (typeof covered)[number]['track'],
        { code: string; orders: Set<number>; forbiddenCodes: string[] }
      >
    > = {
      'linear-algebra': {
        code: 'LA',
        orders: new Set(laTrack.map((t) => t.order)),
        forbiddenCodes: ['NT', 'AA', 'TOP'],
      },
      'number-theory': {
        code: 'NT',
        orders: new Set(ntTrack.map((t) => t.order)),
        forbiddenCodes: ['LA', 'AA', 'TOP'],
      },
      'abstract-algebra': {
        code: 'AA',
        orders: new Set(aaTrack.map((t) => t.order)),
        forbiddenCodes: ['LA', 'NT', 'TOP'],
      },
      topology: {
        code: 'TOP',
        orders: new Set(topTrack.map((t) => t.order)),
        forbiddenCodes: ['LA', 'NT', 'AA'],
      },
    };

    for (const theorem of covered) {
      expect(typeof theorem.examProof, `${theorem.id} missing examProof`).toBe('string');
      const exam = theorem.examProof!.trim();
      expect(exam.length, `${theorem.id} has empty examProof`).toBeGreaterThan(0);
      expect(exam, `${theorem.id} examProof must end with \\blacksquare`).toMatch(
        /\\blacksquare(?:\s*\\end\{aligned\})?\s*\$\$?$/,
      );
      expect(exam, `${theorem.id} examProof must not contain raw **`).not.toContain('**');

      const displayBlocks = exam.matchAll(/\$\$([\s\S]*?)\$\$/g);
      for (const block of displayBlocks) {
        expect(
          block[1],
          `${theorem.id} examProof must not contain blank line inside $$...$$`,
        ).not.toContain('\n\n');
      }

      if (theorem.track === 'main') {
        const citationGroups = exam.matchAll(
          /(?:Theorems?|Thm\.\s*\}?)\s*([0-9]+\.[0-9]+(?:\s*(?:,|and)\s*[0-9]+\.[0-9]+)*)/g,
        );
        for (const group of citationGroups) {
          for (const ref of group[1]!.matchAll(/([0-9]+)\.([0-9]+)/g)) {
            const refLevel = Number(ref[1]);
            const refOrder = Number(ref[2]);
            expect(
              mainKeys.has(`${refLevel}.${refOrder}`),
              `${theorem.id} examProof references nonexistent Theorem ${refLevel}.${refOrder}`,
            ).toBe(true);
            expect(
              refLevel < theorem.level ||
                (refLevel === theorem.level && refOrder < theorem.order),
              `${theorem.id} examProof contains forward or self citation Theorem ${refLevel}.${refOrder}`,
            ).toBe(true);
          }
        }
      } else {
        const meta = sideMeta[theorem.track]!;
        expect(
          exam,
          `${theorem.id} examProof must not cite Main-track Theorem L.O`,
        ).not.toMatch(/(?:Theorems?|Thm\.\s*\}?)\s*[0-9]+\.[0-9]+/);

        for (const forbidden of meta.forbiddenCodes) {
          const crossPattern = new RegExp(`\\b${forbidden}\\b\\}?\\s*(?:\\\\cdot|·)`);
          expect(
            exam,
            `${theorem.id} examProof must not cross-cite track ${forbidden}`,
          ).not.toMatch(crossPattern);
        }

        const sameTrackGroupPattern = new RegExp(
          `\\b${meta.code}\\}?\\s*(?:\\\\cdot|·)\\s*([0-9]+(?:\\s*(?:\\([0-9]+\\))?\\s*,\\s*[0-9]+)*)`,
          'g',
        );
        for (const match of exam.matchAll(sameTrackGroupPattern)) {
          const cleaned = match[1]!.replace(/\([0-9]+\)/g, '');
          for (const refMatch of cleaned.matchAll(/\b([0-9]+)\b/g)) {
            const refOrder = Number(refMatch[1]);
            expect(
              meta.orders.has(refOrder),
              `${theorem.id} examProof references nonexistent ${meta.code} · ${refOrder}`,
            ).toBe(true);
            expect(
              refOrder < theorem.order,
              `${theorem.id} examProof contains forward or self citation ${meta.code} · ${refOrder}`,
            ).toBe(true);
          }
        }
      }
    }

    // Regression lock-in (Issue #48 QA): TOP · 34 must not claim T_1 => T_4
    const top34 = theorems.find((t) => t.id === 'side-top-34')!;
    expect(top34.examProof).not.toMatch(/T_1\s*(?:\\Rightarrow|\\implies)\s*T_4/);
    expect(top34.examProof).toMatch(/Assuming\s*\}\s*T_1/);
  });

  it('formats all 475 examProofs in final-exam style with every top-level arrow on a newline and clean \\[8pt] breaks (Issue #55)', () => {
    const readBraceGroup = (str: string, start: number): number => {
      if (str[start] !== '{') return -1;
      let depth = 0;
      for (let i = start; i < str.length; i++) {
        if (str[i] === '\\') {
          i++;
          continue;
        }
        if (str[i] === '{') depth++;
        else if (str[i] === '}') {
          depth--;
          if (depth === 0) return i + 1;
        }
      }
      return -1;
    };

    const LOGICAL_ARROWS = new Set(['\\implies', '\\Rightarrow', '\\iff', '\\Leftrightarrow']);

    const matchLogicalArrowAt = (str: string, i: number): { end: number; text: string } | null => {
      if (str[i] !== '\\') return null;
      const cmdMatch = str.slice(i).match(/^\\([a-zA-Z]+)/);
      if (!cmdMatch) return null;
      const cmd = `\\${cmdMatch[1]}`;
      if (LOGICAL_ARROWS.has(cmd)) {
        return { end: i + cmd.length, text: cmd };
      }
      if (cmd === '\\overset' || cmd === '\\stackrel') {
        let pos = i + cmd.length;
        while (pos < str.length && /\s/.test(str[pos]!)) pos++;
        const end1 = readBraceGroup(str, pos);
        if (end1 < 0) return null;
        pos = end1;
        while (pos < str.length && /\s/.test(str[pos]!)) pos++;
        const end2 = readBraceGroup(str, pos);
        if (end2 < 0) return null;
        const target = str.slice(pos + 1, end2 - 1).trim();
        if (LOGICAL_ARROWS.has(target)) {
          return { end: end2, text: str.slice(i, end2) };
        }
      }
      return null;
    };

    const theorems = loadAllTheorems();
    expect(theorems).toHaveLength(475);

    for (const theorem of theorems) {
      const exam = theorem.examProof!.trim();
      expect(
        exam.startsWith('$$\\begin{aligned}\n') && exam.endsWith('\n\\end{aligned}$$'),
        `${theorem.id} examProof must be wrapped in $$\\begin{aligned}...\\end{aligned}$$`,
      ).toBe(true);

      const inner = exam
        .replace(/^\$\$\\begin\{aligned\}\n/, '')
        .replace(/\n\\end\{aligned\}\$\$$/, '');

      // No empty, duplicate, leading, trailing, or legacy tight \\[2pt]/\\[3pt]/\\[4pt] breaks
      expect(inner, `${theorem.id} has legacy tight line spacing`).not.toMatch(
        /\\\\\[(?:2|3|4)pt\]/,
      );
      expect(inner, `${theorem.id} has duplicate \\\\ breaks`).not.toMatch(
        /\\\\(?:\[[^\]]*\])?\s*\\\\/,
      );
      expect(inner, `${theorem.id} starts with \\\\`).not.toMatch(/^\s*\\\\/);
      expect(inner, `${theorem.id} ends with \\\\`).not.toMatch(/\\\\(?:\[[^\]]*\])?\s*$/);

      // Multi-step proofs (>= 6 lines) include at least one \\[8pt] or \\[6pt] paragraph break
      const lines = inner.split('\n');
      if (lines.length >= 6) {
        expect(
          /\\\\\[(?:6|8)pt\]/.test(inner),
          `${theorem.id} (${lines.length} lines) missing \\[8pt]/\\[6pt] paragraph break`,
        ).toBe(true);
      }

      let envDepth = 0;
      for (let lineIdx = 0; lineIdx < lines.length; lineIdx++) {
        const rawLine = lines[lineIdx]!;
        const body = rawLine.trim().replace(/\\\\(?:\[[^\]]*\])?\s*$/, '').trim();
        expect(body, `${theorem.id} line ${lineIdx + 1} is empty`).not.toMatch(/^&?\s*$/);

        // No broken direction headers split across \\ (Adversarial QA #1)
        expect(
          body,
          `${theorem.id} line ${lineIdx + 1} has broken opening direction header "${body}"`,
        ).not.toMatch(/\\text\{[^}]*\(\s*\}\s*$/);
        expect(
          body,
          `${theorem.id} line ${lineIdx + 1} has broken closing direction header "${body}"`,
        ).not.toMatch(/^&\s*(?:\\quad\s*|\\qquad\s*)?\\(?:Rightarrow|Leftarrow|implies|iff|Leftrightarrow)\s*\\text\{\s*\)/);

        // No bare arrow-colon / arrow-punctuation lines (Adversarial QA #2)
        expect(
          body,
          `${theorem.id} line ${lineIdx + 1} has bare arrow-punctuation line "${body}"`,
        ).not.toMatch(
          /^&\s*(?:\\quad\s*|\\qquad\s*)?(?:\\overset\{[^}]*\}\{[^}]*\}|\\(?:implies|Rightarrow|iff|Leftrightarrow))\s*[:;,.]?\s*$/,
        );

        // No arrow-only-with-citation lines (Adversarial QA #3)
        expect(
          body,
          `${theorem.id} line ${lineIdx + 1} has arrow-only-with-citation line "${body}"`,
        ).not.toMatch(
          /^&\s*(?:\\quad\s*|\\qquad\s*)?(?:\\overset\{[^}]*\}\{[^}]*\}|\\(?:implies|Rightarrow|iff|Leftrightarrow))\s*\(\s*(?:\\text\{\s*(?:Thm\.|Theorem|MCT|DCT|B-W|Lemma|IH\b|by\b|def\.|LA|NT|AA|TOP)|(?:LA|NT|AA|TOP)\s*\\cdot)[^)]*\)\s*[.,;:]?\s*(?:(?:\\quad|\\;)\s*\\bot)?\s*$/i,
        );

        const begins = (rawLine.match(/\\begin\{cases\}/g) ?? []).length;
        const ends = (rawLine.match(/\\end\{cases\}/g) ?? []).length;
        if (envDepth > 0) {
          envDepth = Math.max(0, envDepth + begins - ends);
          continue;
        }

        // Strip leading alignment tab & horizontal spacing
        const stripped = body.replace(/^&\s*(?:\\quad\s*|\\qquad\s*|\\;\s*|\\,\s*)*/, '');

        // Disallow standalone arrow-only lines
        const leadArrow = matchLogicalArrowAt(stripped, 0);
        if (leadArrow) {
          expect(
            stripped.slice(leadArrow.end).trim().length,
            `${theorem.id} line ${lineIdx + 1} has standalone dangling arrow "${body}"`,
          ).toBeGreaterThan(0);
        }

        // Scan remainder after optional leading arrow for any top-level mid-line logical arrow
        const scan = leadArrow ? stripped.slice(leadArrow.end) : stripped;
        let braceDepth = 0;
        let delimDepth = 0;
        let textMode = false;
        let textBraceDepth = 0;
        let hasPrecedingContent = leadArrow !== null;

        for (let i = 0; i < scan.length; ) {
          if (scan.startsWith('\\begin{cases}', i)) {
            envDepth++;
            hasPrecedingContent = true;
            i += '\\begin{cases}'.length;
            continue;
          }
          if (scan.startsWith('\\end{cases}', i)) {
            envDepth = Math.max(0, envDepth - 1);
            hasPrecedingContent = true;
            i += '\\end{cases}'.length;
            continue;
          }
          if (envDepth === 0 && braceDepth === 0 && delimDepth === 0) {
            const dir = scan
              .slice(i)
              .match(
                /^(?:\\text\{\s*\(\s*\}\s*\\(?:Rightarrow|Leftarrow|implies|iff|Leftrightarrow)\s*\\text\{\s*\)|\((?:\\;|\\,|\s)*(?:\\(?:Rightarrow|Leftarrow|implies|iff|Leftrightarrow)|[0-9a-zA-Z]+\s*\\(?:Rightarrow|Leftarrow|implies|iff|Leftrightarrow)\s*[0-9a-zA-Z]+)(?:\\;|\\,|\s)*\))/,
              );
            if (dir) {
              if (dir[0].startsWith('\\text{') && !dir[0].endsWith('}')) {
                textMode = true;
                textBraceDepth = 1;
                braceDepth = 1;
              }
              hasPrecedingContent = true;
              i += dir[0].length;
              continue;
            }
          }

          const ch = scan[i]!;
          if (ch === '\\') {
            if (envDepth === 0 && braceDepth === 0 && delimDepth === 0) {
              const arr = matchLogicalArrowAt(scan, i);
              if (arr && hasPrecedingContent) {
                throw new Error(
                  `${theorem.id} line ${lineIdx + 1} has top-level mid-line arrow "${arr.text}": ${body}`,
                );
              }
            }

            const sizedOpen = scan.slice(i).match(/^\\(?:left|bigl|Bigl|biggl|Biggl)\s*([([])/);
            if (sizedOpen) {
              if (!textMode) delimDepth++;
              hasPrecedingContent = true;
              i += sizedOpen[0].length;
              continue;
            }
            const sizedClose = scan.slice(i).match(/^\\(?:right|bigr|Bigr|biggr|Biggr)\s*([)\]])/);
            if (sizedClose) {
              if (!textMode) delimDepth = Math.max(0, delimDepth - 1);
              hasPrecedingContent = true;
              i += sizedClose[0].length;
              continue;
            }

            const textCmd = scan
              .slice(i)
              .match(
                /^\\(?:text|textbf|textit|textrm|textsf|texttt|textnormal|operatorname|mathrm|mathbf|mathit|mathcal|mathbb|mathscr|mathsf)\s*\{/,
              );
            if (textCmd && !textMode) {
              textMode = true;
              textBraceDepth = braceDepth + 1;
              braceDepth++;
              hasPrecedingContent = true;
              i += textCmd[0].length;
              continue;
            }

            if (i + 1 < scan.length && !/[a-zA-Z]/.test(scan[i + 1]!)) {
              const esc = scan.slice(i, i + 2);
              if (esc !== '\\;' && esc !== '\\,' && esc !== '\\:' && esc !== '\\ ') {
                hasPrecedingContent = true;
              }
              i += 2;
              continue;
            }
            const word = scan.slice(i).match(/^\\[a-zA-Z]+/);
            if (word) {
              if (word[0] !== '\\quad' && word[0] !== '\\qquad') {
                hasPrecedingContent = true;
              }
              i += word[0].length;
              continue;
            }
          }

          if (ch === '{') {
            braceDepth++;
          } else if (ch === '}') {
            if (textMode && braceDepth === textBraceDepth) {
              textMode = false;
              textBraceDepth = 0;
            }
            braceDepth = Math.max(0, braceDepth - 1);
          } else if ((ch === '(' || ch === '[') && !textMode) {
            delimDepth++;
            hasPrecedingContent = true;
          } else if ((ch === ')' || ch === ']') && !textMode) {
            delimDepth = Math.max(0, delimDepth - 1);
            hasPrecedingContent = true;
          } else if (!/\s/.test(ch)) {
            hasPrecedingContent = true;
          }
          i++;
        }
      }
    }

    // Regression lock-in (Issue #55): THEOREM 1.3 has no standalone orphan (Thm. 1.2) line
    const lv103 = theorems.find((t) => t.id === 'main-lv1-03')!;
    expect(lv103.examProof).not.toMatch(/^\s*&\s*(?:\\quad\s*)?\(\\text\{Thm\.\s*\}\s*1\.2\)\s*(?:\\\\|$)/m);
    expect(lv103.examProof).toContain('&\\implies p \\text{ even} \\quad (\\text{Thm. } 1.2)');
    expect(lv103.examProof).toContain('\\\\[8pt]\n&\\therefore \\sqrt{2} \\notin \\mathbb{Q}.');

    // Regression lock-in (Issue #55 QA #4 & Issue #58 + QA): zero standalone orphan citation lines
    // across ALL 475/475 examProof entries across all 12 packs (no subset allowlist, no
    // derivation-operator blind spot, and forbidding unparenthesized standalone "by ... Thm." lines).
    const orphanLinePattern =
      /^&\s*(?:\\quad\s*|\\qquad\s*)?(?:\((?:\\text\{[^}]*\}|[^)])*(?:Thm\.|LA\s*\\cdot|NT\s*\\cdot|AA\s*\\cdot|TOP\s*\\cdot|Lemma|both monic|by\s+\(1\)|by\s+TOP)[^)]*\)|\\text\{\(both monic\)\})\s*[.,;:]?\s*(?:(?:\\quad|\\;)\s*(?:\\bot|\\blacksquare|\\checkmark))?\s*$/;
    const orphanCitationKeyword =
      /(?:Thm\.|Theorem|Lemma|Lem\.|Cor\.|Prop\.|(?:LA|NT|AA|TOP)\s*\}?\s*(?:\\cdot|·)|both monic|\bby\s+(?:\(|TOP|LA|NT|AA|Thm|def\.|IH|two-sided|induction|symmetry|min\.)|\breindex\b|\bArchimedean\b|\bIH\b|\bdef\.)/i;
    const unparenByCitationPattern =
      /^&\s*(?:\\quad\s*|\\qquad\s*|\\;\s*|\\,\s*)*\\text\{\s*by\b(?:\s*\(\d+\)\s*(?:,|and|\\&)?\s*|\s+)*(?:(?:Thm\.|Theorem|Lemma|Lem\.|Cor\.|Prop\.)\s*\}?\s*|(?:LA|NT|AA|TOP)\s*\}?\s*(?:\\cdot|·)\s*)[0-9.,()\s]*(?:(?:and|\\&)\s*[0-9.,()\s]+)*\.?\s*\}?\s*(?:(?:\\quad|\\qquad|\\;|\\,)\s*(?:\\bot|\\blacksquare|\\checkmark))?\s*$/i;

    const isStandaloneBalancedParen = (raw: string): boolean => {
      const normalized = raw
        .replace(/^&\s*(?:\\quad\s*|\\qquad\s*|\\;\s*|\\,\s*)*/, '')
        .replace(/[.,;:]?\s*(?:(?:\\quad|\\qquad|\\;|\\,)\s*(?:\\bot|\\blacksquare|\\checkmark))*\s*$/, '')
        .replace(/\\text\{\s*\(/g, '(\\text{')
        .replace(/\)\s*\}/g, '})')
        .replace(/\\text\{\}/g, '')
        .trim();
      if (!normalized.startsWith('(') || !normalized.endsWith(')')) return false;
      let depth = 0;
      for (let i = 0; i < normalized.length; i++) {
        const ch = normalized[i]!;
        if (ch === '\\') {
          i++;
          continue;
        }
        if (ch === '(') depth++;
        else if (ch === ')') {
          depth--;
          if (depth === 0 && i !== normalized.length - 1) return false;
        }
      }
      return depth === 0 && orphanCitationKeyword.test(normalized);
    };

    // Detector self-tests (Issue #58 QA): guard against future regex blind spots
    expect(isStandaloneBalancedParen('&\\quad (\\gcd(a\', m\') = 1,\\; \\text{NT} \\cdot 5).')).toBe(true);
    expect(isStandaloneBalancedParen('&\\quad (\\text{closed in } K_{\\beta_0} \\overset{\\text{TOP}\\cdot 23,24}{\\implies} \\text{compact}).')).toBe(true);
    expect(isStandaloneBalancedParen('&\\text{(Set } \\partial_t f(t_0, x) := 0 \\text{ on } N;\\text{ meas., Thm. } 8.7.)')).toBe(true);
    expect('&\\quad \\text{by (1) and Thm. } 4.34. \\quad \\blacksquare').toMatch(unparenByCitationPattern);
    expect('&\\quad \\text{By NT} \\cdot 7(2),\\text{ all solutions have}').not.toMatch(unparenByCitationPattern);

    for (const thm of theorems) {
      const lines = thm
        .examProof!.replace(/^\$\$\\begin\{aligned\}\n/, '')
        .replace(/\n\\end\{aligned\}\$\$$/, '')
        .split('\n');
      for (const [idx, raw] of lines.entries()) {
        const body = raw.trim().replace(/\\\\(?:\[[^\]]*\])?\s*$/, '').trim();
        expect(
          body,
          `${thm.id} line ${idx + 1} still has standalone orphan citation "${body}"`,
        ).not.toMatch(orphanLinePattern);
        expect(
          isStandaloneBalancedParen(body),
          `${thm.id} line ${idx + 1} still has standalone parenthesized citation "${body}"`,
        ).toBe(false);
        expect(
          body,
          `${thm.id} line ${idx + 1} still has unparenthesized standalone citation "${body}"`,
        ).not.toMatch(unparenByCitationPattern);
      }
    }

    // Regression lock-in (Issue #58): borderline wide display statements wrapped in \begin{aligned}
    expect(theorems.find((t) => t.id === 'main-lv7-12')!.statement).toContain(
      '$$\\begin{aligned}\nd(x_n, x^*) &\\le \\frac{c^n}{1 - c} d(x_1, x_0) \\quad (n \\ge 0), \\\\[4pt]\nd(x_n, x^*) &\\le \\frac{c}{1 - c} d(x_n, x_{n-1}) \\quad (n \\ge 1).\n\\end{aligned}$$',
    );
    expect(theorems.find((t) => t.id === 'main-lv8-18')!.statement).toContain(
      '$$\\begin{aligned}\n\\int_{X \\times Y} f\\, d(\\mu \\times \\nu) &= \\int_X \\left(\\int_Y f(x, y)\\, d\\nu(y)\\right) d\\mu(x) \\\\[4pt]\n&= \\int_Y \\left(\\int_X f(x, y)\\, d\\mu(x)\\right) d\\nu(y).\n\\end{aligned}$$',
    );

    // Spot-check QA #1/#2/#3 exact fixes
    expect(theorems.find((t) => t.id === 'main-lv6-06')!.examProof).toContain(
      '&(2)\\;(\\Rightarrow)\\; F \\text{ closed}',
    );
    expect(theorems.find((t) => t.id === 'main-lv6-08')!.examProof).toContain(
      '&(1)\\;(\\Rightarrow)\\; x \\in \\overline{A}',
    );
    expect(theorems.find((t) => t.id === 'main-lv6-27')!.examProof).toContain(
      '&(1)\\;(\\Rightarrow)\\; f_n \\to f',
    );
    expect(theorems.find((t) => t.id === 'main-lv4-03')!.examProof).toContain(
      '&\\implies g(a) = f(a) - a \\ge 0,',
    );
    expect(theorems.find((t) => t.id === 'main-lv5-13')!.examProof).toContain(
      '&\\quad \\implies \\tfrac{1}{k+1} < \\int_k^{k+1} \\tfrac{dt}{t} < \\tfrac{1}{k} \\; (\\text{Thm. } 4.35, 4.36).',
    );
  });

  it('resolves definition drill-down links cleanly across all 475 theorems with zero self or forward links', () => {
    const theorems = loadAllTheorems();
    const theoremIndex = createTheoremIndex(theorems);
    const linkedByTrack = new Map<string, number>();
    let totalLinked = 0;

    for (const theorem of theorems) {
      const ancestors = getPrerequisiteAncestors(theorem, theoremIndex);
      expect(getUnderlyingProofCount(theorem, theoremIndex)).toBe(ancestors.length);
      expect(ancestors.some((a) => a.id === theorem.id)).toBe(false);
      expect(new Set(ancestors.map((a) => a.id)).size).toBe(ancestors.length);

      for (const def of theorem.definitions) {
        const resolved = resolveDefinitionTheorem(theorem, def, theorems, theoremIndex);
        if (!resolved) continue;

        totalLinked += 1;
        linkedByTrack.set(theorem.track, (linkedByTrack.get(theorem.track) ?? 0) + 1);
        expect(resolved.id, `${theorem.id} resolved definition "${def.term}" to itself`).not.toBe(
          theorem.id,
        );
        expect(
          isStrictlyPriorTheorem(resolved, theorem),
          `${theorem.id} resolved definition "${def.term}" to non-prior ${resolved.id}`,
        ).toBe(true);
      }
    }

    // All 44 explicit citations + 2 high-confidence prerequisite phrase matches across Main + 4 Side tracks
    expect(totalLinked).toBeGreaterThanOrEqual(40);
    expect(linkedByTrack.get('main') ?? 0).toBeGreaterThan(0);
    expect(linkedByTrack.get('linear-algebra') ?? 0).toBeGreaterThan(0);
    expect(linkedByTrack.get('number-theory') ?? 0).toBeGreaterThan(0);
    expect(linkedByTrack.get('abstract-algebra') ?? 0).toBeGreaterThan(0);
    expect(linkedByTrack.get('topology') ?? 0).toBeGreaterThan(0);

    // Spot-check key multi-citation and primitive definitions
    const lv101 = theoremIndex.get('main-lv1-01')!;
    for (const def of lv101.definitions) {
      expect(resolveDefinitionTheorem(lv101, def, theorems, theoremIndex)).toBeNull();
    }

    const lv116 = theoremIndex.get('main-lv1-16')!;
    expect(
      resolveDefinitionTheorem(lv116, lv116.definitions[0]!, theorems, theoremIndex)?.id,
    ).toBe('main-lv1-10');

    const lv411 = theoremIndex.get('main-lv4-11')!;
    expect(
      resolveDefinitionTheorem(lv411, lv411.definitions[0]!, theorems, theoremIndex)?.id,
    ).toBe('main-lv3-33');
  });

  it('loads and validates packs/axioms.json separately and resolves 100% of all 477 theorem definitions', () => {
    const axiomsPack = loadAxiomsPack();
    const validation = validateAxiomsPack(axiomsPack, 'packs/axioms.json');
    expect(validation.ok).toBe(true);
    expect(validation.errors).toEqual([]);
    expect(validation.axiomCount).toBe(60);

    const axioms = loadAllAxioms();
    expect(axioms).toHaveLength(60);
    const groups = groupAxiomsByCategory(axioms);
    expect(groups).toHaveLength(5);
    expect(groups.map((g) => [g.meta.key, g.axioms.length])).toEqual([
      ['logic', 8],
      ['integers', 12],
      ['sets', 5],
      ['analysis', 17],
      ['structures', 18],
    ]);

    const theorems = loadAllTheorems();
    const theoremIndex = createTheoremIndex(theorems);
    const axiomIds = new Set(axioms.map((a) => a.id));

    let totalDefs = 0;
    let theoremCount = 0;
    let axiomCount = 0;
    let localCount = 0;

    for (const theorem of theorems) {
      for (const def of theorem.definitions) {
        totalDefs += 1;
        const target = resolveDefinitionTarget(theorem, def, theorems, theoremIndex, axioms);
        expect(target, `${theorem.id} definition "${def.term}" returned null`).not.toBeNull();
        if (!target) continue;

        if (target.kind === 'theorem') {
          theoremCount += 1;
          expect(isStrictlyPriorTheorem(target.theorem, theorem)).toBe(true);
        } else if (target.kind === 'axiom') {
          axiomCount += 1;
          expect(axiomIds.has(target.axiom.id)).toBe(true);
        } else {
          localCount += 1;
          expect(target.sourceTheoremId).toBe(theorem.id);
        }
      }
    }

    expect(totalDefs).toBe(477);
    expect(theoremCount + axiomCount + localCount).toBe(totalDefs);
    expect(theoremCount).toBeGreaterThanOrEqual(40);
    expect(axiomCount).toBe(86);
    expect(localCount).toBe(345);

    // Spot-check THEOREM 1.1 primitive definitions resolve to canonical axioms
    const lv101 = theoremIndex.get('main-lv1-01')!;
    const lv101Def0 = resolveDefinitionTarget(lv101, lv101.definitions[0]!, theorems, theoremIndex, axioms);
    const lv101Def1 = resolveDefinitionTarget(lv101, lv101.definitions[1]!, theorems, theoremIndex, axioms);
    expect(lv101Def0?.kind === 'axiom' && lv101Def0.axiom.id).toBe('axiom-even-odd');
    expect(lv101Def1?.kind === 'axiom' && lv101Def1.axiom.id).toBe('axiom-integer-closure');

    // Spot-check faithful side-track matches
    const aa35 = theoremIndex.get('side-aa-35')!;
    const aa35Target = resolveDefinitionTarget(aa35, aa35.definitions[0]!, theorems, theoremIndex, axioms);
    expect(aa35Target?.kind === 'axiom' && aa35Target.axiom.id).toBe('axiom-ring-field-axioms');

    const top01 = theoremIndex.get('side-top-01')!;
    const top01Target = resolveDefinitionTarget(top01, top01.definitions[0]!, theorems, theoremIndex, axioms);
    expect(top01Target?.kind === 'axiom' && top01Target.axiom.id).toBe('axiom-topological-space');

    // Spot-check newly promoted bedrock cross-links (Issue #59) across integers, analysis, and structures
    const expectedNewLinks: ReadonlyArray<readonly [string, string]> = [
      ['side-aa-13', 'axiom-lcm'],
      ['side-nt-06', 'axiom-lcm'],
      ['side-aa-10', 'axiom-euler-totient'],
      ['side-nt-12', 'axiom-euler-totient'],
      ['side-nt-30', 'axiom-primitive-root-order'],
      ['side-nt-31', 'axiom-quadratic-residue'],
      ['main-lv6-13', 'axiom-cauchy-sequence'],
      ['main-lv7-07', 'axiom-cauchy-sequence'],
      ['main-lv6-06', 'axiom-limit-point-closure'],
      ['main-lv7-04', 'axiom-limit-point-closure'],
      ['side-top-03', 'axiom-limit-point-closure'],
      ['side-top-06', 'axiom-limit-point-closure'],
      ['main-lv6-17', 'axiom-compactness'],
      ['main-lv4-19', 'axiom-uniform-continuity'],
      ['main-lv4-33', 'axiom-uniform-continuity'],
      ['main-lv6-24', 'axiom-uniform-continuity'],
      ['main-lv7-15', 'axiom-uniform-continuity'],
      ['main-lv6-29', 'axiom-uniform-convergence'],
      ['main-lv3-38', 'axiom-lipschitz-continuity'],
      ['main-lv7-06', 'axiom-lipschitz-continuity'],
      ['side-la-07', 'axiom-linear-independence-span'],
      ['side-la-08', 'axiom-linear-independence-span'],
      ['side-la-10', 'axiom-basis-dimension'],
      ['side-la-15', 'axiom-linear-map-kernel-image'],
      ['side-la-17', 'axiom-linear-map-kernel-image'],
      ['side-la-26', 'axiom-determinant-trace'],
      ['side-la-29', 'axiom-eigenvalue-eigenvector'],
      ['side-la-30', 'axiom-eigenvalue-eigenvector'],
      ['side-aa-03', 'axiom-subgroup-coset'],
      ['side-aa-15', 'axiom-subgroup-coset'],
      ['side-aa-21', 'axiom-normal-quotient-group'],
      ['side-aa-22', 'axiom-normal-quotient-group'],
      ['side-aa-09', 'axiom-group-homomorphism'],
      ['side-aa-17', 'axiom-group-homomorphism'],
      ['side-aa-36', 'axiom-ideal-quotient-ring'],
      ['side-aa-41', 'axiom-field-extension-degree'],
      ['side-top-16', 'axiom-homeomorphism'],
    ];
    for (const [thmId, expectedAxiomId] of expectedNewLinks) {
      const thm = theoremIndex.get(thmId)!;
      const target = resolveDefinitionTarget(thm, thm.definitions[0]!, theorems, theoremIndex, axioms);
      expect(
        target?.kind === 'axiom' ? target.axiom.id : target?.kind,
        `Expected ${thmId} ("${thm.definitions[0]!.term}") to resolve to ${expectedAxiomId}`,
      ).toBe(expectedAxiomId);
    }

    // Regression: specialized / distinct definitions must stay local-definition (never misleadingly match a broader axiom)
    const mustBeLocal = [
      'side-top-11', // Continuity (Open-Set Definition) != real epsilon-delta continuity
      'side-nt-05', // Prime & Coprime Integers
      'side-nt-08', // Prime Divisor Existence
      'main-lv1-21', // Prime Number and Prime Divisor Existence
      'main-lv3-33', // Open Neighborhood
      'main-lv6-05', // Open Set in R
      'main-lv8-04', // Monotonicity of a Measure
      'main-lv3-21', // Right-Hand and Left-Hand Limits
      'main-lv4-30', // Common Refinement and Darboux Integrals
      'side-top-09', // Subspace Topology
      'side-la-09', // Finite-Dimensional Vector Space
      'main-lv6-16', // Sequential Compactness != general topological compactness
      'main-lv6-28', // Uniformly Cauchy Sequence != uniform convergence definition
      'side-nt-27', // Order in (Z/mZ)^x (avoid vague normalized alias "order in")
      'main-lv6-07', // Closure and Interior (also covers interior)
    ];
    for (const id of mustBeLocal) {
      const thm = theoremIndex.get(id)!;
      const target = resolveDefinitionTarget(thm, thm.definitions[0]!, theorems, theoremIndex, axioms);
      expect(target?.kind, `Expected ${id} ("${thm.definitions[0]!.term}") to stay local-definition`).toBe(
        'local-definition',
      );
    }

    // Reverse index includes THEOREM 1.1 under Even & Odd Integers and 4 theorems under Uniform Continuity
    const evenAxiom = axioms.find((a) => a.id === 'axiom-even-odd')!;
    expect(getTheoremsUsingAxiom(evenAxiom, theorems, theoremIndex, axioms).some((t) => t.id === 'main-lv1-01')).toBe(
      true,
    );
    const ucAxiom = axioms.find((a) => a.id === 'axiom-uniform-continuity')!;
    expect(getTheoremsUsingAxiom(ucAxiom, theorems, theoremIndex, axioms).map((t) => t.id)).toEqual([
      'main-lv4-19',
      'main-lv4-33',
      'main-lv6-24',
      'main-lv7-15',
    ]);
  });

  it('builds valid, deduplicated, acyclic prerequisite lineage across all 475 theorems and 60 axioms', () => {
    const theorems = loadAllTheorems();
    const theoremIndex = createTheoremIndex(theorems);
    const axioms = loadAllAxioms();
    const axiomIds = new Set(axioms.map((a) => a.id));

    let withLineage = 0;
    let maxDepth = 0;
    let maxTheorems = 0;
    let maxAxioms = 0;

    for (const theorem of theorems) {
      const lineage = buildPrerequisiteLineage(theorem, theoremIndex, theorems, axioms);
      const ancestors = getPrerequisiteAncestors(theorem, theoremIndex);

      expect(lineage.totalTheorems).toBe(ancestors.length);
      expect(lineage.maxDepth).toBe(lineage.levels.length);
      expect(lineage.directCount).toBe(lineage.levels[0]?.theorems.length ?? 0);
      expect(lineage.totalAxioms).toBe(lineage.bedrockAxioms.length);

      const seenIds = new Set<string>();
      for (let i = 0; i < lineage.levels.length; i += 1) {
        const level = lineage.levels[i]!;
        expect(level.depth).toBe(i + 1);
        expect(level.theorems.length).toBeGreaterThan(0);

        for (let j = 0; j < level.theorems.length; j += 1) {
          const item = level.theorems[j]!;
          expect(item.id, `${theorem.id} lineage included itself`).not.toBe(theorem.id);
          expect(seenIds.has(item.id), `${theorem.id} lineage duplicated ${item.id}`).toBe(false);
          seenIds.add(item.id);
          if (j > 0) {
            expect(compareTheorems(level.theorems[j - 1]!, item)).toBeLessThanOrEqual(0);
          }
        }
      }
      expect(seenIds.size).toBe(lineage.totalTheorems);

      const seenAxioms = new Set<string>();
      for (let k = 0; k < lineage.bedrockAxioms.length; k += 1) {
        const ax = lineage.bedrockAxioms[k]!;
        expect(axiomIds.has(ax.id)).toBe(true);
        expect(seenAxioms.has(ax.id)).toBe(false);
        seenAxioms.add(ax.id);
        if (k > 0) {
          expect(ax.order).toBeGreaterThanOrEqual(lineage.bedrockAxioms[k - 1]!.order);
        }
      }

      if (lineage.totalTheorems > 0 || lineage.totalAxioms > 0) withLineage += 1;
      if (lineage.maxDepth > maxDepth) maxDepth = lineage.maxDepth;
      if (lineage.totalTheorems > maxTheorems) maxTheorems = lineage.totalTheorems;
      if (lineage.totalAxioms > maxAxioms) maxAxioms = lineage.totalAxioms;
    }

    expect(withLineage).toBe(464);
    expect(maxDepth).toBe(11);
    expect(maxTheorems).toBe(65);
    expect(maxAxioms).toBe(17);

    // Spot-check base theorem (axioms only), mid-spine theorem, and deepest/largest nodes
    const l101 = buildPrerequisiteLineage(theoremIndex.get('main-lv1-01')!, theoremIndex, theorems, axioms);
    expect(l101.totalTheorems).toBe(0);
    expect(l101.maxDepth).toBe(0);
    expect(l101.bedrockAxioms.map((a) => a.id)).toEqual(['axiom-even-odd', 'axiom-integer-closure']);

    const l116 = buildPrerequisiteLineage(theoremIndex.get('main-lv1-16')!, theoremIndex, theorems, axioms);
    expect(l116.directCount).toBe(1);
    expect(l116.totalTheorems).toBe(3);
    expect(l116.maxDepth).toBe(2);
    expect(l116.levels.map((lv) => lv.theorems.map((t) => t.id))).toEqual([
      ['main-lv1-10'],
      ['main-lv1-01', 'main-lv1-07'],
    ]);
    expect(l116.bedrockAxioms.map((a) => a.id)).toEqual([
      'axiom-even-odd',
      'axiom-integer-closure',
      'axiom-divisibility',
      'axiom-modular-congruence',
    ]);

    const l733 = buildPrerequisiteLineage(theoremIndex.get('main-lv7-33')!, theoremIndex, theorems, axioms);
    expect(l733.totalTheorems).toBe(65);
    expect(l733.totalAxioms).toBe(17);
    expect(l733.maxDepth).toBe(6);

    const l823 = buildPrerequisiteLineage(theoremIndex.get('main-lv8-23')!, theoremIndex, theorems, axioms);
    expect(l823.totalTheorems).toBe(33);
    expect(l823.totalAxioms).toBe(8);
    expect(l823.maxDepth).toBe(11);
  });

  it('searches all 475 real theorems and 60 axioms deterministically across labels, diacritics, and shared concepts', () => {
    const theorems = loadAllTheorems();
    const axioms = loadAllAxioms();
    expect(theorems).toHaveLength(475);
    expect(axioms).toHaveLength(60);

    // Exact label & ID lookups
    const labelCases: ReadonlyArray<readonly [string, string]> = [
      ['4.10', 'main-lv4-10'],
      ['THEOREM 4.10', 'main-lv4-10'],
      ['thm 4.10', 'main-lv4-10'],
      ['LA 19', 'side-la-19'],
      ['LA · 19', 'side-la-19'],
      ['NT 35', 'side-nt-35'],
      ['AA 16', 'side-aa-16'],
      ['TOP 23', 'side-top-23'],
      ['main-lv4-10', 'main-lv4-10'],
      ['side-la-19', 'side-la-19'],
    ];
    for (const [query, expectedId] of labelCases) {
      const res = searchCurriculum(query, theorems, axioms);
      expect(res.theorems[0]?.theorem.id, `query=${query}`).toBe(expectedId);
      expect(res.theorems[0]?.matchReason, `query=${query}`).toBe('label');
      expect(res.axioms, `query=${query}`).toHaveLength(0);
    }

    // Diacritic folding across real theorem packs
    expect(searchCurriculum('Hopital', theorems, axioms).theorems.map((r) => r.theorem.id)).toEqual([
      'main-lv4-26',
      'main-lv4-27',
    ]);
    expect(searchCurriculum('Erdos', theorems, axioms).theorems.some((r) => r.theorem.id === 'main-lv2-35')).toBe(
      true,
    );
    expect(searchCurriculum('Bezout', theorems, axioms).theorems.some((r) => r.theorem.id === 'side-nt-04')).toBe(
      true,
    );
    expect(searchCurriculum('Holder', theorems, axioms).theorems.some((r) => r.theorem.id === 'main-lv8-20')).toBe(
      true,
    );
    expect(searchCurriculum('Mobius', theorems, axioms).theorems.some((r) => r.theorem.id === 'side-nt-14')).toBe(
      true,
    );
    expect(searchCurriculum('Cesaro', theorems, axioms).theorems.some((r) => r.theorem.id === 'main-lv3-18')).toBe(
      true,
    );

    // Multi-token & shared concept queries
    const mvt = searchCurriculum('mean value', theorems, axioms);
    expect(mvt.theorems.some((r) => r.theorem.id === 'main-lv4-16')).toBe(true);
    expect(mvt.theorems.some((r) => r.theorem.id === 'main-lv4-20')).toBe(true);

    const sylow = searchCurriculum('sylow', theorems, axioms);
    expect(sylow.theorems.map((r) => r.theorem.id)).toEqual(['side-aa-32', 'side-aa-33']);

    const cauchy = searchCurriculum('Cauchy', theorems, axioms);
    expect(cauchy.theorems.length).toBeGreaterThan(0);
    expect(cauchy.axioms.some((r) => r.axiom.id === 'axiom-cauchy-sequence')).toBe(true);

    const compactness = searchCurriculum('compactness', theorems, axioms);
    expect(compactness.theorems.length).toBeGreaterThan(0);
    expect(compactness.axioms.some((r) => r.axiom.id === 'axiom-compactness')).toBe(true);

    // Deterministic repeatability across warm WeakMap cache hits
    const secondCauchy = searchCurriculum('Cauchy', theorems, axioms);
    expect(secondCauchy.theorems.map((r) => r.theorem.id)).toEqual(
      cauchy.theorems.map((r) => r.theorem.id),
    );
    expect(secondCauchy.axioms.map((r) => r.axiom.id)).toEqual(
      cauchy.axioms.map((r) => r.axiom.id),
    );
    expect(secondCauchy.totalCount).toBe(cauchy.totalCount);
  });
});
