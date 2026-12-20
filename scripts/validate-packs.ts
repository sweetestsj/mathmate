import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import {
  validateAxiomsPack,
  validateCurriculumPacks,
  type PackInput,
} from '../src/core/validator';

function parseArgs(argv: readonly string[]): { packsDir: string; hasExplicitDir: boolean } {
  const dirFlagIdx = argv.indexOf('--dir');
  if (dirFlagIdx >= 0 && argv[dirFlagIdx + 1]) {
    return { packsDir: path.resolve(argv[dirFlagIdx + 1]!), hasExplicitDir: true };
  }
  return { packsDir: path.resolve(process.cwd(), 'packs'), hasExplicitDir: false };
}

function main(): void {
  const { packsDir, hasExplicitDir } = parseArgs(process.argv.slice(2));

  if (!fs.existsSync(packsDir) || !fs.statSync(packsDir).isDirectory()) {
    console.error(`[validate:packs] Packs directory does not exist: ${packsDir}`);
    process.exitCode = 1;
    return;
  }

  const files = fs
    .readdirSync(packsDir)
    .filter((name) => name.endsWith('.json'))
    .sort((a, b) => a.localeCompare(b));

  if (files.length === 0) {
    console.error(`[validate:packs] No .json pack files found in: ${packsDir}`);
    process.exitCode = 1;
    return;
  }

  const inputs: PackInput[] = [];
  let axiomsInput: { source: string; data: unknown } | null = null;
  const parseErrors: string[] = [];

  for (const file of files) {
    const fullPath = path.join(packsDir, file);
    const relPath = path.relative(process.cwd(), fullPath) || file;
    try {
      const raw = fs.readFileSync(fullPath, 'utf8');
      const parsed: unknown = JSON.parse(raw);
      if (file === 'axioms.json') {
        axiomsInput = { source: relPath, data: parsed };
      } else {
        inputs.push({ source: relPath, pack: parsed });
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      parseErrors.push(`[${relPath}] Invalid JSON: ${msg}`);
    }
  }

  if (parseErrors.length > 0) {
    for (const line of parseErrors) {
      console.error(line);
    }
    process.exitCode = 1;
    return;
  }

  if (!hasExplicitDir && !axiomsInput) {
    console.error('[validate:packs] Required axioms pack not found: packs/axioms.json');
    process.exitCode = 1;
    return;
  }

  let hasErrors = false;
  let theoremSummary = '';
  let axiomSummary = '';

  if (inputs.length > 0 || !axiomsInput) {
    const result = validateCurriculumPacks(inputs);
    if (!result.ok) {
      hasErrors = true;
      console.error(
        `[validate:packs] Validation failed with ${result.errors.length} error(s) across ${result.packCount} pack(s):`,
      );
      for (const err of result.errors) {
        const loc = [err.source, err.packId, err.theoremId, err.field]
          .filter((part): part is string => Boolean(part))
          .join(' › ');
        const offsetNote = err.offset !== undefined ? ` (offset ${err.offset})` : '';
        console.error(`  - [${loc}]${offsetNote}: ${err.message}`);
      }
    } else {
      theoremSummary = `${result.packCount} pack(s), ${result.theoremCount} theorem(s)`;
    }
  }

  if (axiomsInput) {
    const axiomResult = validateAxiomsPack(axiomsInput.data, axiomsInput.source);
    if (!axiomResult.ok) {
      hasErrors = true;
      console.error(
        `[validate:packs] Axioms validation failed with ${axiomResult.errors.length} error(s) in ${axiomsInput.source}:`,
      );
      for (const err of axiomResult.errors) {
        const loc = [err.source, err.packId, err.theoremId, err.field]
          .filter((part): part is string => Boolean(part))
          .join(' › ');
        const offsetNote = err.offset !== undefined ? ` (offset ${err.offset})` : '';
        console.error(`  - [${loc}]${offsetNote}: ${err.message}`);
      }
    } else {
      axiomSummary = `${axiomResult.axiomCount} axiom(s)`;
    }
  }

  if (hasErrors) {
    process.exitCode = 1;
    return;
  }

  const parts = [theoremSummary, axiomSummary].filter(Boolean).join(', ');
  console.log(`[validate:packs] OK — ${parts} validated with zero errors.`);
}

main();
