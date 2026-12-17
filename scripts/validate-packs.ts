import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { validateCurriculumPacks, type PackInput } from '../src/core/validator';

function parseDirArg(argv: readonly string[]): string {
  const dirFlagIdx = argv.indexOf('--dir');
  if (dirFlagIdx >= 0 && argv[dirFlagIdx + 1]) {
    return path.resolve(argv[dirFlagIdx + 1]!);
  }
  return path.resolve(process.cwd(), 'packs');
}

function main(): void {
  const packsDir = parseDirArg(process.argv.slice(2));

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
  const parseErrors: string[] = [];

  for (const file of files) {
    const fullPath = path.join(packsDir, file);
    const relPath = path.relative(process.cwd(), fullPath) || file;
    try {
      const raw = fs.readFileSync(fullPath, 'utf8');
      const parsed: unknown = JSON.parse(raw);
      inputs.push({ source: relPath, pack: parsed });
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

  const result = validateCurriculumPacks(inputs);

  if (!result.ok) {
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
    process.exitCode = 1;
    return;
  }

  console.log(
    `[validate:packs] OK — ${result.packCount} pack(s), ${result.theoremCount} theorem(s) validated with zero errors.`,
  );
}

main();
