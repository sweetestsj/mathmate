import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { renderMathTextToHtml, validateMathTextStrict } from '../../src/core/math';
import { validateCurriculumPacks, type PackInput } from '../../src/core/validator';
import type { CurriculumPack } from '../../src/core/types';

function loadDiskPacks(packsDir: string): PackInput[] {
  const files = fs
    .readdirSync(packsDir)
    .filter((f) => f.endsWith('.json'))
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

    const validation = validateCurriculumPacks(inputs);
    expect(validation.ok).toBe(true);
    expect(validation.errors).toEqual([]);

    for (const input of inputs) {
      const pack = input.pack as CurriculumPack;
      for (const theorem of pack.theorems) {
        const fields: Array<{ label: string; text: string }> = [
          { label: 'title', text: theorem.title },
          { label: 'statement', text: theorem.statement },
          ...theorem.definitions.flatMap((def, idx) => [
            { label: `definitions[${idx}].term`, text: def.term },
            { label: `definitions[${idx}].body`, text: def.body },
          ]),
          ...theorem.hints.map((hint, idx) => ({ label: `hints[${idx}]`, text: hint })),
          { label: 'proof', text: theorem.proof },
          { label: 'takeaway', text: theorem.takeaway },
        ];

        for (const field of fields) {
          expect(() =>
            validateMathTextStrict(field.text, `${theorem.id}.${field.label}`),
          ).not.toThrow();

          const html = renderMathTextToHtml(field.text);
          expect(html.length).toBeGreaterThan(0);
          expect(html).not.toContain('katex-error');
          if (field.text.includes('$')) {
            expect(html).toContain('class="katex"');
          }
        }
      }
    }
  });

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
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
