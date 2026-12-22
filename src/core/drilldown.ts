import { resolveDefinitionTarget } from './axioms';
import { compareTheorems, getSectionMetaForTheorem } from './curriculum';
import type { AxiomEntry, Theorem, TheoremDefinition, TrackId } from './types';

const SIDE_TRACK_CODE_TO_TRACK: Readonly<Record<string, TrackId>> = {
  LA: 'linear-algebra',
  NT: 'number-theory',
  AA: 'abstract-algebra',
  TOP: 'topology',
};

const VALID_TRACK_SET: ReadonlySet<string> = new Set<TrackId>([
  'main',
  'linear-algebra',
  'number-theory',
  'abstract-algebra',
  'topology',
]);

const STOP_WORDS: ReadonlySet<string> = new Set([
  'a',
  'an',
  'and',
  'are',
  'as',
  'at',
  'be',
  'by',
  'for',
  'from',
  'if',
  'in',
  'into',
  'is',
  'its',
  'of',
  'on',
  'or',
  'that',
  'the',
  'their',
  'then',
  'to',
  'under',
  'via',
  'with',
]);

const MIN_PREREQ_PHRASE_LEN = 6;
const MIN_GLOBAL_TITLE_LEN = 4;

interface ParsedCitation {
  track: TrackId;
  level: number;
  order: number;
}

function isValidTheoremNode(value: unknown): value is Theorem {
  if (!value || typeof value !== 'object') return false;
  const t = value as Partial<Theorem>;
  return (
    typeof t.id === 'string' &&
    t.id.length > 0 &&
    typeof t.track === 'string' &&
    VALID_TRACK_SET.has(t.track) &&
    typeof t.level === 'number' &&
    Number.isInteger(t.level) &&
    typeof t.order === 'number' &&
    Number.isInteger(t.order) &&
    typeof t.title === 'string'
  );
}

function hasValidMap(index: unknown): index is ReadonlyMap<string, Theorem> {
  return Boolean(index) && typeof (index as ReadonlyMap<string, Theorem>).get === 'function';
}

function escapeRegExp(raw: string): string {
  return raw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function containsWholePhrase(haystack: string, needle: string): boolean {
  if (!haystack || !needle) return false;
  const candidateNeedle =
    needle.length >= 7 && needle.endsWith('s') && !needle.endsWith('ss')
      ? needle.slice(0, -1)
      : needle;
  const pattern = new RegExp(`(?:^| )${escapeRegExp(candidateNeedle)}(?:s)?(?: |$)`);
  return pattern.test(haystack);
}

function extractSignificantTokens(normalized: string): string[] {
  if (!normalized) return [];
  return normalized
    .split(' ')
    .filter((token) => token.length >= 3 && !STOP_WORDS.has(token));
}

function tokensMatch(a: string, b: string): boolean {
  if (a === b) return true;
  if (a.length >= 5 && b.length >= 5) {
    return a.startsWith(b) || b.startsWith(a);
  }
  return false;
}

function computeTokenOverlap(termTokens: readonly string[], titleTokens: readonly string[]): number {
  if (termTokens.length === 0 || titleTokens.length === 0) return 0;
  let count = 0;
  for (const termToken of termTokens) {
    if (titleTokens.some((titleToken) => tokensMatch(termToken, titleToken))) {
      count += 1;
    }
  }
  return count;
}

function stripLatexWrappers(raw: string): string {
  let text = raw;
  const wrapperPattern =
    /\\(?:operatorname|mathrm|mathbf|mathit|mathbb|mathcal|text|textbf|textit|textrm|textsf|texttt|textnormal|overline|underline|widetilde|tilde|widehat|hat|vec|bar)\s*\{([^{}]*)\}/g;
  // Iteratively unwrap nested commands (bounded to prevent runaway loops)
  for (let pass = 0; pass < 4; pass += 1) {
    const next = text.replace(wrapperPattern, ' $1 ');
    if (next === text) break;
    text = next;
  }
  return text;
}

function stripParentheticals(raw: string): string {
  let text = raw;
  const parenPattern = /\([^()]*\)/g;
  for (let pass = 0; pass < 4; pass += 1) {
    const next = text.replace(parenPattern, ' ');
    if (next === text) break;
    text = next;
  }
  return text;
}

/**
 * Normalizes theorem titles and definition terms into a canonical lowercase
 * phrase for deterministic matching without losing math identifiers such as
 * digits in `\sqrt{2}` vs `\sqrt{3}` or `Modulo $4$`.
 */
export function normalizeConceptTitle(raw: string): string {
  if (typeof raw !== 'string' || raw.length === 0) return '';

  let text = /[^\x00-\x7f]/.test(raw)
    ? raw.normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    : raw;
  // Remove display and inline LaTeX delimiters while keeping inner text
  if (text.includes('$')) {
    text = text.replace(/\$\$([\s\S]*?)\$\$/g, ' $1 ');
    text = text.replace(/\$([^$]+)\$/g, ' $1 ');
  }
  if (text.includes('\\')) {
    text = stripLatexWrappers(text);
    // Drop remaining LaTeX control words/symbols
    text = text.replace(/\\[a-zA-Z]+/g, ' ');
    text = text.replace(/\\[^a-zA-Z]/g, ' ');
  }
  if (text.includes('(')) {
    text = stripParentheticals(text);
  }
  text = text.toLowerCase();
  // Strip possessives and normalize dashes/punctuation
  if (text.includes("'") || text.includes('\u2019')) {
    text = text.replace(/['’]s\b/g, '');
  }
  text = text.replace(/[^a-z0-9]+/g, ' ').trim();
  // Drop leading articles
  if (text.startsWith('the ') || text.startsWith('a ') || text.startsWith('an ')) {
    text = text.replace(/^(?:the|a|an)\s+/, '').trim();
  }
  return text;
}

function parseLabelCitations(text: string): ParsedCitation[] {
  if (typeof text !== 'string' || text.length === 0) return [];

  const matches: Array<{ index: number; citation: ParsedCitation }> = [];

  const mainGroups = text.matchAll(
    /\bTheorems?\s+([0-9]+\.[0-9]+(?:\s*(?:,|and)\s*[0-9]+\.[0-9]+)*)/gi,
  );
  for (const group of mainGroups) {
    const groupStart = group.index ?? 0;
    const refsText = group[1];
    if (!refsText) continue;
    for (const ref of refsText.matchAll(/([0-9]+)\.([0-9]+)/g)) {
      const level = Number(ref[1]);
      const order = Number(ref[2]);
      if (Number.isInteger(level) && level >= 1 && level <= 8 && Number.isInteger(order) && order >= 1) {
        matches.push({
          index: groupStart + (ref.index ?? 0),
          citation: { track: 'main', level, order },
        });
      }
    }
  }

  const sidePattern = /\b(LA|NT|AA|TOP)\s*·\s*([0-9]+)/gi;
  for (const match of text.matchAll(sidePattern)) {
    const code = match[1]?.toUpperCase();
    const order = Number(match[2]);
    const track = code ? SIDE_TRACK_CODE_TO_TRACK[code] : undefined;
    if (track && Number.isInteger(order) && order >= 1) {
      matches.push({
        index: match.index ?? 0,
        citation: { track, level: 1, order },
      });
    }
  }

  matches.sort((a, b) => a.index - b.index);
  return matches.map((m) => m.citation);
}

interface CachedCurriculumLookup {
  length: number;
  firstId: string | undefined;
  lastId: string | undefined;
  byLabel: ReadonlyMap<string, Theorem>;
  byNormalizedTitle: ReadonlyMap<string, readonly Theorem[]>;
}

const curriculumLookupCache = new WeakMap<readonly Theorem[], CachedCurriculumLookup>();

function makeLabelKey(track: TrackId, level: number, order: number): string {
  return `${track}:${level}:${order}`;
}

function getCurriculumLookup(theorems: readonly Theorem[]): CachedCurriculumLookup {
  const firstId = theorems[0]?.id;
  const lastId = theorems[theorems.length - 1]?.id;
  const cached = curriculumLookupCache.get(theorems);
  if (
    cached &&
    cached.length === theorems.length &&
    cached.firstId === firstId &&
    cached.lastId === lastId
  ) {
    return cached;
  }

  const byLabel = new Map<string, Theorem>();
  const byTitleBuckets = new Map<string, Theorem[]>();

  for (const candidate of theorems) {
    if (!isValidTheoremNode(candidate)) continue;
    const labelKey = makeLabelKey(candidate.track, candidate.level, candidate.order);
    if (!byLabel.has(labelKey)) {
      byLabel.set(labelKey, candidate);
    }

    const normTitle = normalizeConceptTitle(candidate.title);
    if (normTitle.length >= MIN_GLOBAL_TITLE_LEN) {
      let bucket = byTitleBuckets.get(normTitle);
      if (!bucket) {
        bucket = [];
        byTitleBuckets.set(normTitle, bucket);
      }
      bucket.push(candidate);
    }
  }

  for (const bucket of byTitleBuckets.values()) {
    if (bucket.length > 1) {
      bucket.sort(compareTheorems);
    }
  }

  const built: CachedCurriculumLookup = {
    length: theorems.length,
    firstId,
    lastId,
    byLabel,
    byNormalizedTitle: byTitleBuckets,
  };
  curriculumLookupCache.set(theorems, built);
  return built;
}

function findTheoremByCitation(
  lookup: CachedCurriculumLookup,
  citation: ParsedCitation,
): Theorem | null {
  return lookup.byLabel.get(makeLabelKey(citation.track, citation.level, citation.order)) ?? null;
}

/**
 * Checks whether `candidate` is strictly allowed as an underlying drill-down
 * target from `current`:
 * - Never matches `candidate.id === current.id` (no self-links).
 * - Explicit entries in `current.prerequisites` are always allowed (excluding self).
 * - Same-track candidates must strictly precede `current` via `compareTheorems`.
 * - Side-track theorems may match foundational Main Spine theorems.
 * - Main Spine never implicitly matches into a Side Track (unless explicit prerequisite).
 */
export function isStrictlyPriorTheorem(candidate: Theorem, current: Theorem): boolean {
  if (!isValidTheoremNode(candidate) || !isValidTheoremNode(current)) return false;
  if (candidate.id === current.id) return false;

  if (Array.isArray(current.prerequisites) && current.prerequisites.includes(candidate.id)) {
    return true;
  }

  if (candidate.track === current.track) {
    return compareTheorems(candidate, current) < 0;
  }

  if (current.track !== 'main' && candidate.track === 'main') {
    return Boolean(getSectionMetaForTheorem(candidate));
  }

  return false;
}

function pickBestCitationCandidate(
  citations: readonly ParsedCitation[],
  lookup: CachedCurriculumLookup,
  current: Theorem,
  termForScoring: string,
): Theorem | null {
  const seenIds = new Set<string>();
  const validCandidates: Theorem[] = [];

  for (const citation of citations) {
    const target = findTheoremByCitation(lookup, citation);
    if (!target || seenIds.has(target.id)) continue;
    if (!isStrictlyPriorTheorem(target, current)) continue;
    seenIds.add(target.id);
    validCandidates.push(target);
  }

  if (validCandidates.length === 0) return null;
  if (validCandidates.length === 1) return validCandidates[0]!;

  const termTokens = extractSignificantTokens(normalizeConceptTitle(termForScoring));
  let best = validCandidates[0]!;
  let bestScore = computeTokenOverlap(
    termTokens,
    extractSignificantTokens(normalizeConceptTitle(best.title)),
  );

  for (let i = 1; i < validCandidates.length; i += 1) {
    const cand = validCandidates[i]!;
    const score = computeTokenOverlap(
      termTokens,
      extractSignificantTokens(normalizeConceptTitle(cand.title)),
    );
    if (score >= bestScore) {
      best = cand;
      bestScore = score;
    }
  }

  return best;
}

/**
 * Deterministically resolves a theorem definition / allowed tool to its
 * underlying strictly prior theorem, or `null` for primitive axioms/definitions.
 *
 * Resolution precedence:
 *   1. Explicit `definition.theoremId` (authoritative; fails closed if invalid or non-prior).
 *   2. Explicit theorem label citation in `definition.term` or `definition.body`
 *      (`Theorem 4.9`, `LA · 12`, `NT · 4`, `AA · 16`, `TOP · 23`).
 *   3. Direct match against `theorem.prerequisites` (exact normalized title match,
 *      then strong whole-phrase match where both titles have length >= 6).
 *   4. Exact normalized title match against any strictly prior theorem in the same
 *      track (or Main Spine for side tracks; never Main -> Side unless prerequisite).
 */
export function resolveDefinitionTheorem(
  theorem: Theorem,
  definition: TheoremDefinition,
  theorems: readonly Theorem[],
  theoremIndex: ReadonlyMap<string, Theorem>,
): Theorem | null {
  if (
    !isValidTheoremNode(theorem) ||
    !definition ||
    typeof definition !== 'object' ||
    typeof definition.term !== 'string' ||
    typeof definition.body !== 'string' ||
    !Array.isArray(theorems) ||
    !hasValidMap(theoremIndex)
  ) {
    return null;
  }

  // 1. Explicit theoremId (authoritative; fails closed on invalid or non-prior target)
  if (definition.theoremId !== undefined && definition.theoremId !== '') {
    if (typeof definition.theoremId !== 'string') return null;
    const explicit = theoremIndex.get(definition.theoremId);
    if (!explicit || !isStrictlyPriorTheorem(explicit, theorem)) return null;
    return explicit;
  }

  // 2. Explicit theorem label citation in term, then body
  const termCitations = parseLabelCitations(definition.term);
  const bodyCitations = parseLabelCitations(definition.body);
  if (termCitations.length > 0 || bodyCitations.length > 0) {
    const lookup = getCurriculumLookup(theorems);
    if (termCitations.length > 0) {
      const matchedFromTerm = pickBestCitationCandidate(
        termCitations,
        lookup,
        theorem,
        definition.term,
      );
      if (matchedFromTerm) return matchedFromTerm;
    }

    if (bodyCitations.length > 0) {
      const matchedFromBody = pickBestCitationCandidate(
        bodyCitations,
        lookup,
        theorem,
        definition.term,
      );
      if (matchedFromBody) return matchedFromBody;
    }
  }

  const normTerm = normalizeConceptTitle(definition.term);
  if (normTerm.length === 0) return null;

  // 3. Direct match against declared prerequisites
  if (Array.isArray(theorem.prerequisites) && theorem.prerequisites.length > 0) {
    const validPrereqs: Array<{ theorem: Theorem; normTitle: string }> = [];
    for (const prereqId of theorem.prerequisites) {
      if (typeof prereqId !== 'string' || prereqId.length === 0) continue;
      const prereq = theoremIndex.get(prereqId);
      if (!prereq || !isStrictlyPriorTheorem(prereq, theorem)) continue;
      const normTitle = normalizeConceptTitle(prereq.title);
      if (normTitle.length === 0) continue;
      validPrereqs.push({ theorem: prereq, normTitle });
    }

    // 3a. Exact match first
    const exactPrereqMatches = validPrereqs.filter((p) => p.normTitle === normTerm);
    if (exactPrereqMatches.length > 0) {
      exactPrereqMatches.sort((a, b) => compareTheorems(a.theorem, b.theorem));
      return exactPrereqMatches[0]!.theorem;
    }

    // 3b. Strong whole-phrase match (length >= 6 on both sides)
    if (normTerm.length >= MIN_PREREQ_PHRASE_LEN) {
      const phraseMatches = validPrereqs.filter(
        (p) =>
          p.normTitle.length >= MIN_PREREQ_PHRASE_LEN &&
          (containsWholePhrase(p.normTitle, normTerm) ||
            containsWholePhrase(normTerm, p.normTitle)),
      );
      if (phraseMatches.length > 0) {
        phraseMatches.sort((a, b) => {
          const ratioA =
            Math.min(normTerm.length, a.normTitle.length) /
            Math.max(normTerm.length, a.normTitle.length);
          const ratioB =
            Math.min(normTerm.length, b.normTitle.length) /
            Math.max(normTerm.length, b.normTitle.length);
          if (ratioB !== ratioA) return ratioB - ratioA;
          return compareTheorems(a.theorem, b.theorem);
        });
        return phraseMatches[0]!.theorem;
      }
    }
  }

  // 4. Exact normalized title match against any strictly prior theorem (O(1) via WeakMap cache)
  if (normTerm.length < MIN_GLOBAL_TITLE_LEN) return null;

  const lookup = getCurriculumLookup(theorems);
  const titleMatches = lookup.byNormalizedTitle.get(normTerm);
  if (!titleMatches || titleMatches.length === 0) return null;

  let firstMainSpineMatch: Theorem | null = null;
  for (const candidate of titleMatches) {
    if (!isStrictlyPriorTheorem(candidate, theorem)) continue;
    if (candidate.track === theorem.track) {
      return candidate;
    }
    if (candidate.track === 'main' && !firstMainSpineMatch) {
      firstMainSpineMatch = candidate;
    }
  }

  return firstMainSpineMatch;
}

/**
 * Cycle-safe iterative traversal over `prerequisites`, returning all unique
 * transitive ancestor theorems sorted by `compareTheorems` (excluding `theorem.id`).
 */
export function getPrerequisiteAncestors(
  theorem: Theorem,
  theoremIndex: ReadonlyMap<string, Theorem>,
): Theorem[] {
  if (!isValidTheoremNode(theorem) || !hasValidMap(theoremIndex)) return [];
  if (!Array.isArray(theorem.prerequisites) || theorem.prerequisites.length === 0) {
    return [];
  }

  const visited = new Set<string>([theorem.id]);
  const stack: string[] = [...theorem.prerequisites];
  const ancestors: Theorem[] = [];

  while (stack.length > 0) {
    const id = stack.pop();
    if (typeof id !== 'string' || id.length === 0 || visited.has(id)) continue;
    visited.add(id);

    const node = theoremIndex.get(id);
    if (!isValidTheoremNode(node) || node.id !== id) continue;

    ancestors.push(node);
    if (Array.isArray(node.prerequisites)) {
      for (const parentId of node.prerequisites) {
        if (typeof parentId === 'string' && parentId.length > 0 && !visited.has(parentId)) {
          stack.push(parentId);
        }
      }
    }
  }

  ancestors.sort(compareTheorems);
  return ancestors;
}

/**
 * Returns the number of unique transitive prerequisite proofs beneath `theorem`.
 * `0` denotes a foundational base proof.
 */
export function getUnderlyingProofCount(
  theorem: Theorem,
  theoremIndex: ReadonlyMap<string, Theorem>,
): number {
  return getPrerequisiteAncestors(theorem, theoremIndex).length;
}

export interface LineageTheoremNode {
  readonly kind: 'theorem';
  readonly theorem: Theorem;
  readonly depth: number;
  readonly isBaseProof: boolean;
}

export interface LineageAxiomNode {
  readonly kind: 'axiom';
  readonly axiom: AxiomEntry;
  readonly depth: number;
}

export interface PrerequisiteLineageLevel {
  readonly depth: number;
  readonly theorems: readonly Theorem[];
}

export interface PrerequisiteLineage {
  readonly directCount: number;
  readonly totalTheorems: number;
  readonly totalAxioms: number;
  readonly maxDepth: number;
  readonly levels: readonly PrerequisiteLineageLevel[];
  readonly bedrockAxioms: readonly AxiomEntry[];
}

const EMPTY_LINEAGE: PrerequisiteLineage = Object.freeze({
  directCount: 0,
  totalTheorems: 0,
  totalAxioms: 0,
  maxDepth: 0,
  levels: Object.freeze([]),
  bedrockAxioms: Object.freeze([]),
});

function isValidAxiomCandidate(value: unknown): value is AxiomEntry {
  if (!value || typeof value !== 'object') return false;
  const a = value as Partial<AxiomEntry>;
  return (
    typeof a.id === 'string' &&
    a.id.length > 0 &&
    typeof a.order === 'number' &&
    Number.isInteger(a.order)
  );
}

interface CachedDirectAxioms {
  theoremLen: number;
  theoremFirstId: string | undefined;
  theoremLastId: string | undefined;
  axiomLen: number;
  axiomFirstId: string | undefined;
  axiomLastId: string | undefined;
  indexSize: number;
  byTheorem: WeakMap<
    Theorem,
    { definitions: readonly TheoremDefinition[]; defCount: number; axioms: readonly AxiomEntry[] }
  >;
}

const directAxiomsCache = new WeakMap<
  readonly Theorem[],
  WeakMap<ReadonlyMap<string, Theorem>, WeakMap<readonly AxiomEntry[], CachedDirectAxioms>>
>();

function getDirectAxiomsCache(
  theorems: readonly Theorem[],
  theoremIndex: ReadonlyMap<string, Theorem>,
  axioms: readonly AxiomEntry[],
): CachedDirectAxioms {
  const theoremFirstId = theorems[0]?.id;
  const theoremLastId = theorems[theorems.length - 1]?.id;
  const axiomFirstId = axioms[0]?.id;
  const axiomLastId = axioms[axioms.length - 1]?.id;
  const indexSize = theoremIndex.size;

  let byIndex = directAxiomsCache.get(theorems);
  if (!byIndex) {
    byIndex = new WeakMap();
    directAxiomsCache.set(theorems, byIndex);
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
      cached.axiomLastId === axiomLastId &&
      cached.indexSize === indexSize
    ) {
      return cached;
    }
  } else {
    byAxioms = new WeakMap();
    byIndex.set(theoremIndex, byAxioms);
  }

  const built: CachedDirectAxioms = {
    theoremLen: theorems.length,
    theoremFirstId,
    theoremLastId,
    axiomLen: axioms.length,
    axiomFirstId,
    axiomLastId,
    indexSize,
    byTheorem: new WeakMap(),
  };
  byAxioms.set(axioms, built);
  return built;
}

/**
 * Deterministic, cycle-safe BFS builder returning the complete logical
 * dependency lineage beneath `theorem`:
 *   - `levels`: shortest-path BFS depth levels `1, 2, 3, ...`, deduplicated by
 *     theorem ID (so diamond DAGs show each ancestor once at its shortest depth)
 *     and sorted cleanly by `compareTheorems` within each depth level.
 *   - `bedrockAxioms`: deduplicated canonical `AxiomEntry` records collected via
 *     `resolveDefinitionTarget` across `theorem` and all transitive ancestor
 *     theorems, sorted cleanly by `axiom.order` (with ID tie-break).
 *
 * Fails closed to a frozen empty lineage on invalid inputs; never throws.
 */
export function buildPrerequisiteLineage(
  theorem: Theorem,
  theoremIndex: ReadonlyMap<string, Theorem>,
  theorems: readonly Theorem[] = [],
  axioms: readonly AxiomEntry[] = [],
): PrerequisiteLineage {
  if (!isValidTheoremNode(theorem) || !hasValidMap(theoremIndex)) {
    return EMPTY_LINEAGE;
  }

  const visited = new Set<string>([theorem.id]);
  const allAncestors: Theorem[] = [];
  const levels: PrerequisiteLineageLevel[] = [];
  let frontier: Theorem[] = [theorem];
  let depth = 1;

  while (frontier.length > 0) {
    const nextLevel: Theorem[] = [];
    for (const node of frontier) {
      if (!Array.isArray(node.prerequisites)) continue;
      for (const prereqId of node.prerequisites) {
        if (typeof prereqId !== 'string' || prereqId.length === 0 || visited.has(prereqId)) {
          continue;
        }
        visited.add(prereqId);
        const prereq = theoremIndex.get(prereqId);
        if (!isValidTheoremNode(prereq) || prereq.id !== prereqId) continue;
        nextLevel.push(prereq);
      }
    }
    if (nextLevel.length === 0) break;
    nextLevel.sort(compareTheorems);
    levels.push(
      Object.freeze({
        depth,
        theorems: Object.freeze(nextLevel),
      }),
    );
    for (const item of nextLevel) {
      allAncestors.push(item);
    }
    frontier = nextLevel;
    depth += 1;
  }

  const bedrockAxioms: AxiomEntry[] = [];
  if (
    Array.isArray(theorems) &&
    theorems.length > 0 &&
    Array.isArray(axioms) &&
    axioms.length > 0
  ) {
    const cache = getDirectAxiomsCache(theorems, theoremIndex, axioms);
    const seenAxiomIds = new Set<string>();
    const collectFromTheorem = (node: Theorem): void => {
      if (!Array.isArray(node.definitions)) return;
      const cachedNode = cache.byTheorem.get(node);
      let directAxioms: readonly AxiomEntry[];
      if (
        cachedNode &&
        cachedNode.definitions === node.definitions &&
        cachedNode.defCount === node.definitions.length
      ) {
        directAxioms = cachedNode.axioms;
      } else {
        const list: AxiomEntry[] = [];
        const localSeen = new Set<string>();
        for (const def of node.definitions) {
          const target = resolveDefinitionTarget(node, def, theorems, theoremIndex, axioms);
          if (!target || target.kind !== 'axiom') continue;
          if (!isValidAxiomCandidate(target.axiom) || localSeen.has(target.axiom.id)) {
            continue;
          }
          localSeen.add(target.axiom.id);
          list.push(target.axiom);
        }
        directAxioms = list;
        cache.byTheorem.set(node, {
          definitions: node.definitions,
          defCount: node.definitions.length,
          axioms: directAxioms,
        });
      }
      for (const axiom of directAxioms) {
        if (seenAxiomIds.has(axiom.id)) continue;
        seenAxiomIds.add(axiom.id);
        bedrockAxioms.push(axiom);
      }
    };

    collectFromTheorem(theorem);
    for (const ancestor of allAncestors) {
      collectFromTheorem(ancestor);
    }

    bedrockAxioms.sort((a, b) => {
      if (a.order !== b.order) return a.order - b.order;
      if (a.id < b.id) return -1;
      if (a.id > b.id) return 1;
      return 0;
    });
  }

  const directCount = levels[0]?.theorems.length ?? 0;
  const totalTheorems = allAncestors.length;
  const totalAxioms = bedrockAxioms.length;
  const maxDepth = levels.length;

  if (totalTheorems === 0 && totalAxioms === 0) {
    return EMPTY_LINEAGE;
  }

  return Object.freeze({
    directCount,
    totalTheorems,
    totalAxioms,
    maxDepth,
    levels: Object.freeze(levels),
    bedrockAxioms: Object.freeze(bedrockAxioms),
  });
}

function sanitizeDrillStack(stack: unknown): string[] {
  if (!Array.isArray(stack)) return [];
  const clean: string[] = [];
  for (const item of stack) {
    if (typeof item === 'string' && item.length > 0) {
      clean.push(item);
    }
  }
  return clean;
}

/**
 * Pushes `fromTheoremId` onto the drill-down stack when navigating to `toTheoremId`.
 * Fails closed on invalid/equal IDs and truncates cycles if `toTheoremId` already
 * exists in `stack`.
 */
export function pushDrillDown(
  stack: readonly string[],
  fromTheoremId: string,
  toTheoremId: string,
): string[] {
  const clean = sanitizeDrillStack(stack);
  if (
    typeof fromTheoremId !== 'string' ||
    fromTheoremId.length === 0 ||
    typeof toTheoremId !== 'string' ||
    toTheoremId.length === 0 ||
    fromTheoremId === toTheoremId
  ) {
    return clean;
  }

  const existingIdx = clean.indexOf(toTheoremId);
  if (existingIdx >= 0) {
    return clean.slice(0, existingIdx);
  }

  if (clean[clean.length - 1] === fromTheoremId) {
    return clean;
  }

  return [...clean, fromTheoremId];
}

/**
 * Pops the most recent parent theorem from the drill-down stack.
 */
export function popDrillDown(
  stack: readonly string[],
): { targetId: string | null; nextStack: string[] } {
  const clean = sanitizeDrillStack(stack);
  if (clean.length === 0) {
    return { targetId: null, nextStack: [] };
  }
  return {
    targetId: clean[clean.length - 1]!,
    nextStack: clean.slice(0, -1),
  };
}

/**
 * Jumps directly to an ancestor at `index` in `stack`, discarding descendants.
 */
export function jumpToDrillDownIndex(
  stack: readonly string[],
  index: number,
): { targetId: string | null; nextStack: string[] } {
  const clean = sanitizeDrillStack(stack);
  if (!Number.isInteger(index) || index < 0 || index >= clean.length) {
    return { targetId: null, nextStack: clean };
  }
  return {
    targetId: clean[index]!,
    nextStack: clean.slice(0, index),
  };
}

/**
 * Clears the drill-down stack cleanly.
 */
export function clearDrillDown(): string[] {
  return [];
}
