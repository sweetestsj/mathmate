import { sortTheorems } from '../core/curriculum';
import type { CurriculumPack, Theorem } from '../core/types';

const packModules = import.meta.glob<CurriculumPack>('../../packs/*.json', {
  eager: true,
  import: 'default',
});

export function loadCurriculumPacks(): CurriculumPack[] {
  return Object.entries(packModules)
    .filter(([filePath]) => !filePath.endsWith('/axioms.json'))
    .sort(([pathA], [pathB]) => pathA.localeCompare(pathB))
    .map(([, pack]) => pack);
}

export function loadAllTheorems(): Theorem[] {
  const packs = loadCurriculumPacks();
  return sortTheorems(packs.flatMap((pack) => pack.theorems));
}
