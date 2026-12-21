import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { renderMathTextToHtml, validateMathTextStrict } from '../../src/core/math';
import {
  validateAxiomsPack,
  validateCurriculumPacks,
  type PackInput,
} from '../../src/core/validator';
import type { AxiomsPack, CurriculumPack } from '../../src/core/types';

function loadDiskPacks(packsDir: string): PackInput[] {
  const files = fs
    .readdirSync(packsDir)
    .filter((f) => f.endsWith('.json') && f !== 'axioms.json')
    .sort((a, b) => a.localeCompare(b));

  return files.map((file) => {
    const fullPath = path.join(packsDir, file);
    const parsed: unknown = JSON.parse(fs.readFileSync(fullPath, 'utf8'));
    return { source: file, pack: parsed };
  });
}

describe('real-runtime KaTeX and pack validator CLI', () => {
  const repoRoot = process.cwd();
  const packsDir = path.join(repoRoot, 'packs');
  const tsxBin = path.join(repoRoot, 'node_modules', '.bin', 'tsx');
  const validatorScript = path.join(repoRoot, 'scripts', 'validate-packs.ts');

  it('validates and renders every real theorem pack on disk with real KaTeX', () => {
    const inputs = loadDiskPacks(packsDir);
    expect(inputs.length).toBeGreaterThanOrEqual(1);

    // validateCurriculumPacks already runs validateMathTextStrict on every math-bearing field
    const validation = validateCurriculumPacks(inputs);
    expect(validation.ok).toBe(true);
    expect(validation.errors).toEqual([]);

    for (const input of inputs) {
      const pack = input.pack as CurriculumPack;
      for (const theorem of pack.theorems) {
        const fields: string[] = [
          theorem.title,
          theorem.statement,
          ...theorem.definitions.flatMap((def) => [def.term, def.body]),
          ...theorem.hints,
          theorem.proof,
          ...(theorem.examProof !== undefined ? [theorem.examProof] : []),
          theorem.takeaway,
        ];

        for (const text of fields) {
          const html = renderMathTextToHtml(text);
          expect(html.length).toBeGreaterThan(0);
          expect(html).not.toContain('katex-error');
          const visibleHtml = html.replace(/<annotation[^>]*>[\s\S]*?<\/annotation>/g, '');
          expect(visibleHtml).not.toContain('$');
          if (text.includes('$')) {
            expect(html).toContain('class="katex"');
          }
        }
      }
    }
  }, 30_000);

  it('runs scripts/validate-packs.ts CLI with exit 0 on valid packs and exit 1 on invalid packs', () => {
    const okRun = spawnSync(tsxBin, [validatorScript], {
      cwd: repoRoot,
      encoding: 'utf8',
    });
    expect(okRun.status).toBe(0);
    expect(okRun.stdout).toContain('[validate:packs] OK');

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mathmate-bad-pack-'));
    try {
      const badPack = {
        packId: 'bad-pack',
        track: 'main',
        level: 1,
        title: 'Broken Pack',
        theorems: [
          {
            id: 'bad-1',
            track: 'main',
            level: 1,
            order: 1,
            title: 'Broken Math $\\nonexistentMacro$',
            tags: ['broken'],
            prerequisites: ['bad-2'],
            statement: 'Unclosed $x > 0',
            definitions: [],
            hints: ['h1', 'h2', 'h3'],
            proof: 'Proof.',
            examProof: 'Has **bold** and \\$5 and $\\badExam$.',
            takeaway: 'Takeaway.',
          },
          {
            id: 'bad-2',
            track: 'main',
            level: 1,
            order: 2,
            title: 'Valid Title',
            tags: ['broken'],
            prerequisites: ['bad-1'],
            statement: 'Valid $x = 1$.',
            definitions: [],
            hints: ['h1', 'h2', 'h3'],
            proof: 'Proof.',
            takeaway: 'Takeaway.',
          },
        ],
      };

      fs.writeFileSync(
        path.join(tmpDir, 'bad.json'),
        JSON.stringify(badPack, null, 2),
        'utf8',
      );

      const failRun = spawnSync(tsxBin, [validatorScript, '--dir', tmpDir], {
        cwd: repoRoot,
        encoding: 'utf8',
      });
      expect(failRun.status).toBe(1);
      expect(failRun.stderr).toContain('Validation failed');
      expect(failRun.stderr).toContain('must precede');
      expect(failRun.stderr).toContain('Unclosed math delimiter');
      expect(failRun.stderr).toContain('examProof');
      expect(failRun.stderr).toContain('raw Markdown "**"');
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  }, 30_000);

  it('validates and renders every entry in packs/axioms.json with real KaTeX and rejects broken axioms.json in CLI', () => {
    const axiomsPath = path.join(packsDir, 'axioms.json');
    const axiomsPack = JSON.parse(fs.readFileSync(axiomsPath, 'utf8')) as AxiomsPack;
    const validation = validateAxiomsPack(axiomsPack, 'packs/axioms.json');
    expect(validation.ok).toBe(true);
    expect(validation.errors).toEqual([]);
    expect(validation.axiomCount).toBe(39);

    for (const entry of axiomsPack.axioms) {
      const fields = [entry.title, ...entry.aliases, entry.statement, entry.intuition];
      for (const text of fields) {
        const html = renderMathTextToHtml(text);
        expect(html.length).toBeGreaterThan(0);
        expect(html).not.toContain('katex-error');
        const visibleHtml = html.replace(/<annotation[^>]*>[\s\S]*?<\/annotation>/g, '');
        expect(visibleHtml).not.toContain('$');
        if (text.includes('$')) {
          expect(html).toContain('class="katex"');
        }
      }
    }

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mathmate-bad-axioms-'));
    try {
      fs.writeFileSync(
        path.join(tmpDir, 'axioms.json'),
        JSON.stringify({
          packId: 'bad-axioms',
          title: 'Broken',
          axioms: [
            {
              id: 'bad-ax',
              category: 'logic',
              order: 1,
              kind: 'axiom',
              title: 'Unclosed $x',
              aliases: [],
              statement: 'Has **bold**.',
              intuition: 'Ok.',
              tags: ['logic'],
            },
          ],
        }),
        'utf8',
      );

      const failRun = spawnSync(tsxBin, [validatorScript, '--dir', tmpDir], {
        cwd: repoRoot,
        encoding: 'utf8',
      });
      expect(failRun.status).toBe(1);
      expect(failRun.stderr).toContain('Axioms validation failed');
      expect(failRun.stderr).toContain('Unclosed math delimiter');
      expect(failRun.stderr).toContain('raw Markdown "**"');
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  }, 30_000);

  it('renders and strictly validates nested $...$ inside \\text{...} with real KaTeX', () => {
    const validCases = [
      '$\\text{if $n$ is odd}$',
      '$\\text{if $n$ is odd and $m$ is even}$',
      '$S = \\{x \\in \\mathbb{R} : \\text{if $x > 0$ then } x^2 > 0\\}$',
      '$\\textbf{bold $x > 0$} and \\textit{italic $y < 1$}$',
      '$$\\text{if $n$ is odd and $m$ is even}$$',
    ];

    for (const expr of validCases) {
      expect(() => validateMathTextStrict(expr, 'nested-text-mode')).not.toThrow();
      const html = renderMathTextToHtml(expr);
      expect(html).toContain('class="katex"');
      expect(html).not.toContain('katex-error');
      const visibleHtml = html.replace(/<annotation[^>]*>[\s\S]*?<\/annotation>/g, '');
      expect(visibleHtml).not.toContain('$');
    }

    // Verify malformed/unclosed braces do not throw and still render subsequent valid math `$y$`
    const partialHtml = renderMathTextToHtml('$\\frac{1}{2$ and $y$');
    expect(partialHtml).toContain('$\\frac{1}{2$');
    expect(partialHtml).toContain('class="katex"');
    expect(partialHtml).not.toContain('katex-error');
  });
});
