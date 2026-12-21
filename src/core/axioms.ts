import { compareTheorems } from './curriculum';
import { normalizeConceptTitle, resolveDefinitionTheorem } from './drilldown';
import {
  ALL_AXIOM_CATEGORIES,
  AXIOM_CATEGORIES,
  type AxiomCategory,
  type AxiomCategoryMeta,
  type AxiomEntry,
  type Theorem,
  type TheoremDefinition,
} from './types';

export type DefinitionTarget =
  | { kind: 'theorem'; theorem: Theorem }
  | { kind: 'axiom'; axiom: AxiomEntry }
  | { kind: 'local-definition'; definition: TheoremDefinition; sourceTheoremId: string };

export type AxiomCategoryFilter = AxiomCategory | 'all';

export interface AxiomCategoryGroup {
  meta: AxiomCategoryMeta;
  axioms: AxiomEntry[];
}

const VALID_CATEGORY_SET: ReadonlySet<string> = new Set(AXIOM_CATEGORIES);
const CATEGORY_META_MAP: ReadonlyMap<AxiomCategory, AxiomCategoryMeta> = new Map(
  ALL_AXIOM_CATEGORIES.map((meta) => [meta.key, meta]),
);

/**
 * Type guard verifying whether an unknown value is a canonical AxiomCategory.
 */
export function isValidAxiomCategory(value: unknown): value is AxiomCategory {
  return typeof value === 'string' && VALID_CATEGORY_SET.has(value);
}

function isValidAxiomEntry(value: unknown): value is AxiomEntry {
  if (!value || typeof value !== 'object') return false;
  const a = value as Partial<AxiomEntry>;
  return (
    typeof a.id === 'string' &&
    a.id.length > 0 &&
    typeof a.category === 'string' &&
    VALID_CATEGORY_SET.has(a.category) &&
    typeof a.order === 'number' &&
    Number.isInteger(a.order) &&
    (a.kind === 'axiom' || a.kind === 'definition') &&
    typeof a.title === 'string' &&
    typeof a.statement === 'string' &&
    typeof a.intuition === 'string' &&
    Array.isArray(a.aliases)
  );
}

function isValidDefinition(value: unknown): value is TheoremDefinition {
  if (!value || typeof value !== 'object') return false;
  const def = value as Partial<TheoremDefinition>;
  return typeof def.term === 'string' && typeof def.body === 'string';
}

function hasValidTheoremNode(value: unknown): value is Theorem {
  if (!value || typeof value !== 'object') return false;
  const t = value as Partial<Theorem>;
  return (
    typeof t.id === 'string' &&
    t.id.length > 0 &&
    typeof t.title === 'string' &&
    Array.isArray(t.definitions)
  );
}

function hasValidMap(index: unknown): index is ReadonlyMap<string, Theorem> {
  return Boolean(index) && typeof (index as ReadonlyMap<string, Theorem>).get === 'function';
}

interface CachedAxiomLookup {
  length: number;
  firstId: string | undefined;
  lastId: string | undefined;
  byNormalizedTerm: ReadonlyMap<string, AxiomEntry>;
}

const axiomLookupCache = new WeakMap<readonly AxiomEntry[], CachedAxiomLookup>();

function getAxiomLookup(axioms: readonly AxiomEntry[]): CachedAxiomLookup {
  const firstId = axioms[0]?.id;
  const lastId = axioms[axioms.length - 1]?.id;
  const cached = axiomLookupCache.get(axioms);
  if (
    cached &&
    cached.length === axioms.length &&
    cached.firstId === firstId &&
    cached.lastId === lastId
  ) {
    return cached;
  }

  const byNormalizedTerm = new Map<string, AxiomEntry>();

  for (const entry of axioms) {
    if (!isValidAxiomEntry(entry)) continue;

    const normTitle = normalizeConceptTitle(entry.title);
    if (normTitle.length > 0 && !byNormalizedTerm.has(normTitle)) {
      byNormalizedTerm.set(normTitle, entry);
    }

    for (const alias of entry.aliases) {
      if (typeof alias !== 'string') continue;
      const normAlias = normalizeConceptTitle(alias);
      if (normAlias.length > 0 && !byNormalizedTerm.has(normAlias)) {
        byNormalizedTerm.set(normAlias, entry);
      }
    }
  }

  const built: CachedAxiomLookup = {
    length: axioms.length,
    firstId,
    lastId,
    byNormalizedTerm,
  };
  axiomLookupCache.set(axioms, built);
  return built;
}

interface CachedReverseAxiomIndex {
  theoremLen: number;
  theoremFirstId: string | undefined;
  theoremLastId: string | undefined;
  axiomLen: number;
  axiomFirstId: string | undefined;
  axiomLastId: string | undefined;
  byAxiomId: ReadonlyMap<string, readonly Theorem[]>;
}

const reverseIndexCache = new WeakMap<
  readonly Theorem[],
  WeakMap<ReadonlyMap<string, Theorem>, WeakMap<readonly AxiomEntry[], CachedReverseAxiomIndex>>
>();

function getReverseAxiomIndex(
  theorems: readonly Theorem[],
  theoremIndex: ReadonlyMap<string, Theorem>,
  axioms: readonly AxiomEntry[],
): CachedReverseAxiomIndex {
  const theoremFirstId = theorems[0]?.id;
  const theoremLastId = theorems[theorems.length - 1]?.id;
  const axiomFirstId = axioms[0]?.id;
  const axiomLastId = axioms[axioms.length - 1]?.id;

  let byIndex = reverseIndexCache.get(theorems);
  if (!byIndex) {
    byIndex = new WeakMap();
    reverseIndexCache.set(theorems, byIndex);
  }

  let byAxioms = byIndex.get(theoremIndex);
  if (byAxioms) {
    const cached = byAxioms.get(axioms);
    if (
      cached &&
      cached.theoremLen === theorems.length &&
      cached.theoremFirstId === theoremFirstId &&
      cached.theoremLastId === theoremLastId &&
      cached.axiomLen === axioms.length &&
      cached.axiomFirstId === axiomFirstId &&
      cached.axiomLastId === axiomLastId
    ) {
      return cached;
    }
  } else {
    byAxioms = new WeakMap();
    byIndex.set(theoremIndex, byAxioms);
  }

  const byAxiomBuckets = new Map<string, Theorem[]>();

  for (const theorem of theorems) {
    if (!hasValidTheoremNode(theorem)) continue;
    const seenForTheorem = new Set<string>();

    for (const def of theorem.definitions) {
      const target = resolveDefinitionTarget(theorem, def, theorems, theoremIndex, axioms);
      if (!target || target.kind !== 'axiom') continue;
      if (seenForTheorem.has(target.axiom.id)) continue;
      seenForTheorem.add(target.axiom.id);

      let bucket = byAxiomBuckets.get(target.axiom.id);
      if (!bucket) {
        bucket = [];
        byAxiomBuckets.set(target.axiom.id, bucket);
      }
      bucket.push(theorem);
    }
  }

  for (const bucket of byAxiomBuckets.values()) {
    if (bucket.length > 1) {
      bucket.sort(compareTheorems);
    }
  }

  const built: CachedReverseAxiomIndex = {
    theoremLen: theorems.length,
    theoremFirstId,
    theoremLastId,
    axiomLen: axioms.length,
    axiomFirstId,
    axiomLastId,
    byAxiomId: byAxiomBuckets,
  };
  byAxioms.set(axioms, built);
  return built;
}

export function getAxiomCategoryMeta(category: AxiomCategory): AxiomCategoryMeta | null {
  return CATEGORY_META_MAP.get(category) ?? null;
}

export function createAxiomIndex(axioms: readonly AxiomEntry[]): Map<string, AxiomEntry> {
  const index = new Map<string, AxiomEntry>();
  if (!Array.isArray(axioms)) return index;
  for (const entry of axioms) {
    if (isValidAxiomEntry(entry)) {
      index.set(entry.id, entry);
    }
  }
  return index;
}

export function getAxiomById(
  axioms: readonly AxiomEntry[],
  id: string | null | undefined,
): AxiomEntry | null {
  if (!Array.isArray(axioms) || typeof id !== 'string' || id.length === 0) {
    return null;
  }
  return axioms.find((entry) => isValidAxiomEntry(entry) && entry.id === id) ?? null;
}

/**
 * Matches a definition term strictly against normalized axiom titles and
 * curated aliases using a WeakMap-cached O(1) lookup table. Fails closed.
 */
export function matchAxiomByTerm(
  term: string,
  axioms: readonly AxiomEntry[],
): AxiomEntry | null {
  if (typeof term !== 'string' || !Array.isArray(axioms) || axioms.length === 0) {
    return null;
  }
  const normTerm = normalizeConceptTitle(term);
  if (normTerm.length === 0) return null;

  const lookup = getAxiomLookup(axioms);
  return lookup.byNormalizedTerm.get(normTerm) ?? null;
}

/**
 * Resolves any entry in `Definitions & Allowed Tools` into a clickable target:
 *   1. Underlying strictly prior theorem (preserves existing drill-down precedence).
 *   2. Canonical primitive axiom / bedrock definition from `packs/axioms.json`.
 *   3. Local bedrock definition fallback so 100% of definitions remain drill-downable.
 *
 * Fails closed (`null`) only on structurally invalid inputs; never throws.
 */
export function resolveDefinitionTarget(
  theorem: Theorem,
  definition: TheoremDefinition,
  theorems: readonly Theorem[],
  theoremIndex: ReadonlyMap<string, Theorem>,
  axioms: readonly AxiomEntry[],
): DefinitionTarget | null {
  if (
    !hasValidTheoremNode(theorem) ||
    !isValidDefinition(definition) ||
    !Array.isArray(theorems) ||
    !hasValidMap(theoremIndex)
  ) {
    return null;
  }

  const matchedTheorem = resolveDefinitionTheorem(theorem, definition, theorems, theoremIndex);
  if (matchedTheorem) {
    return { kind: 'theorem', theorem: matchedTheorem };
  }

  if (Array.isArray(axioms) && axioms.length > 0) {
    const matchedAxiom = matchAxiomByTerm(definition.term, axioms);
    if (matchedAxiom) {
      return { kind: 'axiom', axiom: matchedAxiom };
    }
  }

  return {
    kind: 'local-definition',
    definition,
    sourceTheoremId: theorem.id,
  };
}

/**
 * Returns the sorted unique theorems whose `definitions` resolve directly to `axiom`.
 * Uses a WeakMap-cached reverse index for O(1) repeated lookups.
 */
export function getTheoremsUsingAxiom(
  axiom: AxiomEntry,
  theorems: readonly Theorem[],
  theoremIndex: ReadonlyMap<string, Theorem>,
  axioms: readonly AxiomEntry[],
): Theorem[] {
  if (
    !isValidAxiomEntry(axiom) ||
    !Array.isArray(theorems) ||
    !hasValidMap(theoremIndex) ||
    !Array.isArray(axioms) ||
    axioms.length === 0
  ) {
    return [];
  }

  const reverseIndex = getReverseAxiomIndex(theorems, theoremIndex, axioms);
  const matched = reverseIndex.byAxiomId.get(axiom.id);
  return matched ? [...matched] : [];
}

/**
 * Groups axioms by canonical category order for the dedicated Axioms tab.
 */
export function groupAxiomsByCategory(
  axioms: readonly AxiomEntry[],
): AxiomCategoryGroup[] {
  if (!Array.isArray(axioms)) return [];

  const buckets = new Map<AxiomCategory, AxiomEntry[]>();
  for (const meta of ALL_AXIOM_CATEGORIES) {
    buckets.set(meta.key, []);
  }

  for (const entry of axioms) {
    if (!isValidAxiomEntry(entry)) continue;
    buckets.get(entry.category)?.push(entry);
  }

  return ALL_AXIOM_CATEGORIES.map((meta) => {
    const list = buckets.get(meta.key) ?? [];
    list.sort((a, b) => a.order - b.order);
    return { meta, axioms: list };
  });
}

/**
 * Filters grouped axioms to a single category, or returns all groups for `'all'`.
 * Fails closed on invalid/untrusted category inputs by returning all groups.
 */
export function filterAxiomGroupsByCategory(
  axioms: readonly AxiomEntry[],
  category: AxiomCategoryFilter,
): AxiomCategoryGroup[] {
  const groups = groupAxiomsByCategory(axioms);
  if (category === 'all' || !isValidAxiomCategory(category)) {
    return groups;
  }
  return groups.filter((group) => group.meta.key === category);
}
