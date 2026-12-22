import { getAxiomCategoryMeta, isValidAxiomCategory } from './axioms';
import { compareTheorems, getSectionMetaForTheorem, getTheoremNumberLabel } from './curriculum';
import {
  TRACK_IDS,
  type AxiomEntry,
  type Theorem,
  type TrackId,
} from './types';

export type TheoremSearchMatchReason = 'label' | 'title' | 'tag';
export type AxiomSearchMatchReason = 'title' | 'alias' | 'category' | 'tag';

export interface SearchTheoremResult {
  readonly theorem: Theorem;
  readonly score: number;
  readonly matchReason: TheoremSearchMatchReason;
}

export interface SearchAxiomResult {
  readonly axiom: AxiomEntry;
  readonly score: number;
  readonly matchReason: AxiomSearchMatchReason;
}

export interface CurriculumSearchResults {
  readonly query: string;
  readonly theorems: readonly SearchTheoremResult[];
  readonly axioms: readonly SearchAxiomResult[];
  readonly totalCount: number;
}

const VALID_TRACK_SET: ReadonlySet<string> = new Set<TrackId>(TRACK_IDS);

const SIDE_TRACK_CODE_TO_TRACK: Readonly<Record<string, TrackId>> = {
  LA: 'linear-algebra',
  NT: 'number-theory',
  AA: 'abstract-algebra',
  TOP: 'topology',
};

const SCORE_LABEL_EXACT = 1000;
const SCORE_LABEL_PADDED_ID = 980;
const SCORE_LABEL_PREFIX = 850;
const SCORE_TITLE_EXACT = 700;
const SCORE_TITLE_PREFIX = 600;
const SCORE_TITLE_SUBSTRING = 500;
const SCORE_ALIAS_EXACT = 460;
const SCORE_ALIAS_PREFIX = 430;
const SCORE_TITLE_ALL_TOKENS = 420;
const SCORE_ALIAS_SUBSTRING = 400;
const SCORE_AXIOM_TITLE_ALL_TOKENS = 370;
const SCORE_ALIAS_ALL_TOKENS = 340;
const SCORE_TAG_EXACT = 340;
const SCORE_TAG_PREFIX = 310;
const SCORE_TAG_SUBSTRING = 280;
const SCORE_CATEGORY_EXACT = 280;
const SCORE_TAGS_ALL_TOKENS = 250;
const SCORE_CATEGORY_SUBSTRING = 250;
const SCORE_AXIOM_TAG_EXACT = 240;
const SCORE_AXIOM_TAG_SUBSTRING = 210;
const SCORE_THEOREM_COMBINED = 200;
const SCORE_AXIOM_COMBINED = 180;

const WRAPPER_COMMAND_PATTERN =
  /\\(?:operatorname|mathrm|mathbf|mathit|mathbb|mathcal|text|textbf|textit|textrm|textsf|texttt|textnormal|overline|underline|widetilde|tilde|widehat|hat|vec|bar)\s*\{([^{}]*)\}/g;

const MAIN_LABEL_PATTERN = /^(?:(?:theorem|thm)\.?\s+)?(\d+)\.(\d*)$/i;
const MAIN_LEVEL_ONLY_PATTERN = /^(?:theorem|thm)\.?\s+(\d+)$/i;
const SIDE_LABEL_PATTERN = /^(LA|NT|AA|TOP)(?:\s*[·•.\-:—–]\s*|\s+|(?=\d))(\d*)$/i;
const THEOREM_ID_PATTERN = /^(main-lv(\d+)(?:-(\d*))?|side-(la|nt|aa|top)(?:-(\d*))?)$/i;

type ParsedLabelQuery =
  | {
      readonly kind: 'main';
      readonly level: number;
      readonly orderStr: string;
      readonly orderNum: number | null;
    }
  | {
      readonly kind: 'side';
      readonly track: TrackId;
      readonly orderStr: string;
      readonly orderNum: number | null;
    }
  | {
      readonly kind: 'id';
      readonly normalizedId: string;
      readonly track: TrackId;
      readonly level: number;
      readonly orderStr: string;
      readonly orderNum: number | null;
    };

interface IndexedTheorem {
  readonly theorem: Theorem;
  readonly lowerId: string;
  readonly orderStr: string;
  readonly compactCodeLower: string;
  readonly normTitle: string;
  readonly normTags: readonly string[];
  readonly normTagsJoined: string;
  readonly combinedText: string;
}

interface CachedTheoremSearchIndex {
  readonly length: number;
  readonly firstId: string | undefined;
  readonly lastId: string | undefined;
  readonly firstTitle: string | undefined;
  readonly lastTitle: string | undefined;
  readonly items: readonly IndexedTheorem[];
}

interface IndexedAxiom {
  readonly axiom: AxiomEntry;
  readonly normTitle: string;
  readonly normAliases: readonly string[];
  readonly normCategoryText: readonly string[];
  readonly normCategoryJoined: string;
  readonly normTags: readonly string[];
  readonly normTagsJoined: string;
  readonly combinedText: string;
}

interface CachedAxiomSearchIndex {
  readonly length: number;
  readonly firstId: string | undefined;
  readonly lastId: string | undefined;
  readonly firstTitle: string | undefined;
  readonly lastTitle: string | undefined;
  readonly items: readonly IndexedAxiom[];
}

const theoremSearchCache = new WeakMap<readonly Theorem[], CachedTheoremSearchIndex>();
const axiomSearchCache = new WeakMap<readonly AxiomEntry[], CachedAxiomSearchIndex>();

const EMPTY_RESULTS: CurriculumSearchResults = Object.freeze({
  query: '',
  theorems: Object.freeze([]),
  axioms: Object.freeze([]),
  totalCount: 0,
});

function createEmptyResults(query = ''): CurriculumSearchResults {
  if (query.length === 0) return EMPTY_RESULTS;
  return {
    query,
    theorems: [],
    axioms: [],
    totalCount: 0,
  };
}

function isValidTheoremForSearch(value: unknown): value is Theorem {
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

function isValidAxiomForSearch(value: unknown): value is AxiomEntry {
  if (!value || typeof value !== 'object') return false;
  const a = value as Partial<AxiomEntry>;
  return (
    typeof a.id === 'string' &&
    a.id.length > 0 &&
    isValidAxiomCategory(a.category) &&
    typeof a.order === 'number' &&
    Number.isInteger(a.order) &&
    (a.kind === 'axiom' || a.kind === 'definition') &&
    typeof a.title === 'string'
  );
}

function stripLatexWrappers(raw: string): string {
  let text = raw;
  for (let pass = 0; pass < 4; pass += 1) {
    const next = text.replace(WRAPPER_COMMAND_PATTERN, ' $1 ');
    if (next === text) break;
    text = next;
  }
  return text;
}

/**
 * Normalizes theorem/axiom/query text for diacritic-insensitive, case-insensitive,
 * LaTeX-light search matching. Never throws; fails closed to `''` on invalid input.
 */
export function normalizeSearchText(raw: string): string {
  if (typeof raw !== 'string' || raw.length === 0) return '';

  let text = /[^\x00-\x7f]/.test(raw)
    ? raw.normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    : raw;

  if (text.includes('$')) {
    text = text.replace(/\$\$([\s\S]*?)\$\$/g, ' $1 ');
    text = text.replace(/\$([^$]+)\$/g, ' $1 ');
  }
  if (text.includes('\\')) {
    text = stripLatexWrappers(text);
    text = text.replace(/\\[a-zA-Z]+/g, ' ');
    text = text.replace(/\\[^a-zA-Z]/g, ' ');
  }

  text = text.toLowerCase();
  if (text.includes("'") || text.includes('\u2019')) {
    text = text.replace(/['’]s\b/g, '');
  }
  return text.replace(/[^a-z0-9]+/g, ' ').trim();
}

function parseLabelQuery(trimmedRaw: string): ParsedLabelQuery | null {
  const idMatch = THEOREM_ID_PATTERN.exec(trimmedRaw);
  if (idMatch) {
    const normalizedId = idMatch[1]!.toLowerCase();
    if (idMatch[2] !== undefined) {
      const level = Number(idMatch[2]);
      const orderStr = idMatch[3] ?? '';
      return {
        kind: 'id',
        normalizedId,
        track: 'main',
        level,
        orderStr,
        orderNum: orderStr.length > 0 ? Number(orderStr) : null,
      };
    }
    const sideCode = (idMatch[4] ?? '').toUpperCase();
    const track = SIDE_TRACK_CODE_TO_TRACK[sideCode];
    if (!track) return null;
    const orderStr = idMatch[5] ?? '';
    return {
      kind: 'id',
      normalizedId,
      track,
      level: 1,
      orderStr,
      orderNum: orderStr.length > 0 ? Number(orderStr) : null,
    };
  }

  const mainMatch = MAIN_LABEL_PATTERN.exec(trimmedRaw);
  if (mainMatch) {
    const level = Number(mainMatch[1]);
    const orderStr = mainMatch[2] ?? '';
    return {
      kind: 'main',
      level,
      orderStr,
      orderNum: orderStr.length > 0 ? Number(orderStr) : null,
    };
  }

  const mainLevelMatch = MAIN_LEVEL_ONLY_PATTERN.exec(trimmedRaw);
  if (mainLevelMatch) {
    return {
      kind: 'main',
      level: Number(mainLevelMatch[1]),
      orderStr: '',
      orderNum: null,
    };
  }

  const sideMatch = SIDE_LABEL_PATTERN.exec(trimmedRaw);
  if (sideMatch) {
    const track = SIDE_TRACK_CODE_TO_TRACK[sideMatch[1]!.toUpperCase()];
    if (!track) return null;
    const orderStr = sideMatch[2] ?? '';
    return {
      kind: 'side',
      track,
      orderStr,
      orderNum: orderStr.length > 0 ? Number(orderStr) : null,
    };
  }

  return null;
}

function getSafeHeadTail(items: readonly { readonly id?: unknown; readonly title?: unknown }[]) {
  const first = items[0];
  const last = items[items.length - 1];
  return {
    firstId:
      first && typeof first === 'object' && typeof first.id === 'string' ? first.id : undefined,
    lastId:
      last && typeof last === 'object' && typeof last.id === 'string' ? last.id : undefined,
    firstTitle:
      first && typeof first === 'object' && typeof first.title === 'string'
        ? first.title
        : undefined,
    lastTitle:
      last && typeof last === 'object' && typeof last.title === 'string'
        ? last.title
        : undefined,
  };
}

function getTheoremSearchIndex(theorems: readonly Theorem[]): CachedTheoremSearchIndex {
  const { firstId, lastId, firstTitle, lastTitle } = getSafeHeadTail(theorems);
  const cached = theoremSearchCache.get(theorems);
  if (
    cached &&
    cached.length === theorems.length &&
    cached.firstId === firstId &&
    cached.lastId === lastId &&
    cached.firstTitle === firstTitle &&
    cached.lastTitle === lastTitle
  ) {
    return cached;
  }

  const items: IndexedTheorem[] = [];
  const seenIds = new Set<string>();

  for (const theorem of theorems) {
    if (!isValidTheoremForSearch(theorem)) continue;
    if (seenIds.has(theorem.id)) continue;
    seenIds.add(theorem.id);

    const meta = getSectionMetaForTheorem(theorem);
    const label = getTheoremNumberLabel(theorem);
    const compactCodeLower = meta ? meta.compactCode.toLowerCase() : '';
    const normTitle = normalizeSearchText(theorem.title);
    const normTags = Array.isArray(theorem.tags)
      ? theorem.tags
          .filter((tag): tag is string => typeof tag === 'string')
          .map((tag) => normalizeSearchText(tag))
          .filter((tag) => tag.length > 0)
      : [];
    const normTagsJoined = normTags.join(' ');
    const normSection = meta
      ? `${normalizeSearchText(meta.displayName)} ${normalizeSearchText(meta.shortLabel)} ${normalizeSearchText(meta.compactCode)}`
      : '';
    const normLabel = normalizeSearchText(label);
    const normId = normalizeSearchText(theorem.id);
    const combinedText = [normLabel, normId, normSection, normTitle, normTagsJoined]
      .filter((part) => part.length > 0)
      .join(' ');

    items.push({
      theorem,
      lowerId: theorem.id.toLowerCase(),
      orderStr: String(theorem.order),
      compactCodeLower,
      normTitle,
      normTags,
      normTagsJoined,
      combinedText,
    });
  }

  const built: CachedTheoremSearchIndex = {
    length: theorems.length,
    firstId,
    lastId,
    firstTitle,
    lastTitle,
    items,
  };
  theoremSearchCache.set(theorems, built);
  return built;
}

function getAxiomSearchIndex(axioms: readonly AxiomEntry[]): CachedAxiomSearchIndex {
  const { firstId, lastId, firstTitle, lastTitle } = getSafeHeadTail(axioms);
  const cached = axiomSearchCache.get(axioms);
  if (
    cached &&
    cached.length === axioms.length &&
    cached.firstId === firstId &&
    cached.lastId === lastId &&
    cached.firstTitle === firstTitle &&
    cached.lastTitle === lastTitle
  ) {
    return cached;
  }

  const items: IndexedAxiom[] = [];
  const seenIds = new Set<string>();

  for (const axiom of axioms) {
    if (!isValidAxiomForSearch(axiom)) continue;
    if (seenIds.has(axiom.id)) continue;
    seenIds.add(axiom.id);

    const meta = getAxiomCategoryMeta(axiom.category);
    const normTitle = normalizeSearchText(axiom.title);
    const normAliases = Array.isArray(axiom.aliases)
      ? axiom.aliases
          .filter((alias): alias is string => typeof alias === 'string')
          .map((alias) => normalizeSearchText(alias))
          .filter((alias) => alias.length > 0)
      : [];
    const normCategoryText = [
      normalizeSearchText(axiom.category),
      meta ? normalizeSearchText(meta.shortLabel) : '',
      meta ? normalizeSearchText(meta.displayName) : '',
    ].filter((part) => part.length > 0);
    const normCategoryJoined = normCategoryText.join(' ');
    const normTags = Array.isArray(axiom.tags)
      ? axiom.tags
          .filter((tag): tag is string => typeof tag === 'string')
          .map((tag) => normalizeSearchText(tag))
          .filter((tag) => tag.length > 0)
      : [];
    const normTagsJoined = normTags.join(' ');
    const combinedText = [
      normTitle,
      normAliases.join(' '),
      normCategoryJoined,
      normTagsJoined,
    ]
      .filter((part) => part.length > 0)
      .join(' ');

    items.push({
      axiom,
      normTitle,
      normAliases,
      normCategoryText,
      normCategoryJoined,
      normTags,
      normTagsJoined,
      combinedText,
    });
  }

  const built: CachedAxiomSearchIndex = {
    length: axioms.length,
    firstId,
    lastId,
    firstTitle,
    lastTitle,
    items,
  };
  axiomSearchCache.set(axioms, built);
  return built;
}

function allTokensMatch(haystack: string, tokens: readonly string[]): boolean {
  if (tokens.length === 0 || haystack.length === 0) return false;
  for (const token of tokens) {
    if (!haystack.includes(token)) return false;
  }
  return true;
}

function scoreTheoremByLabel(
  entry: IndexedTheorem,
  parsed: ParsedLabelQuery,
): number {
  const { theorem, lowerId, orderStr } = entry;

  if (parsed.kind === 'id') {
    if (lowerId === parsed.normalizedId) return SCORE_LABEL_EXACT;
    if (
      parsed.orderNum !== null &&
      theorem.track === parsed.track &&
      theorem.level === parsed.level &&
      theorem.order === parsed.orderNum
    ) {
      return SCORE_LABEL_PADDED_ID;
    }
    if (lowerId.startsWith(parsed.normalizedId)) return SCORE_LABEL_PREFIX;
    return 0;
  }

  if (parsed.kind === 'main') {
    if (theorem.track !== 'main' || theorem.level !== parsed.level) return 0;
    if (parsed.orderStr.length === 0) return SCORE_LABEL_PREFIX;
    if (parsed.orderNum !== null && theorem.order === parsed.orderNum) {
      return SCORE_LABEL_EXACT;
    }
    if (!parsed.orderStr.startsWith('0') && orderStr.startsWith(parsed.orderStr)) {
      return SCORE_LABEL_PREFIX;
    }
    return 0;
  }

  if (theorem.track !== parsed.track) return 0;
  if (parsed.orderStr.length === 0) return SCORE_LABEL_PREFIX;
  if (parsed.orderNum !== null && theorem.order === parsed.orderNum) {
    return SCORE_LABEL_EXACT;
  }
  if (!parsed.orderStr.startsWith('0') && orderStr.startsWith(parsed.orderStr)) {
    return SCORE_LABEL_PREFIX;
  }
  return 0;
}

function scoreTheoremByText(
  entry: IndexedTheorem,
  normQuery: string,
  tokens: readonly string[],
): SearchTheoremResult | null {
  const { theorem, compactCodeLower, normTitle, normTags, normTagsJoined, combinedText } =
    entry;

  if (normTitle.length > 0) {
    if (normTitle === normQuery) {
      return { theorem, score: SCORE_TITLE_EXACT, matchReason: 'title' };
    }
    if (normTitle.startsWith(normQuery)) {
      return { theorem, score: SCORE_TITLE_PREFIX, matchReason: 'title' };
    }
    if (normTitle.includes(normQuery)) {
      return { theorem, score: SCORE_TITLE_SUBSTRING, matchReason: 'title' };
    }
    if (allTokensMatch(normTitle, tokens)) {
      return { theorem, score: SCORE_TITLE_ALL_TOKENS, matchReason: 'title' };
    }
  }

  for (const tag of normTags) {
    if (tag === normQuery) {
      return { theorem, score: SCORE_TAG_EXACT, matchReason: 'tag' };
    }
  }
  for (const tag of normTags) {
    if (tag.startsWith(normQuery)) {
      return { theorem, score: SCORE_TAG_PREFIX, matchReason: 'tag' };
    }
  }
  for (const tag of normTags) {
    if (tag.includes(normQuery)) {
      return { theorem, score: SCORE_TAG_SUBSTRING, matchReason: 'tag' };
    }
  }
  if (allTokensMatch(normTagsJoined, tokens)) {
    return { theorem, score: SCORE_TAGS_ALL_TOKENS, matchReason: 'tag' };
  }

  if (compactCodeLower.length > 0 && compactCodeLower === normQuery) {
    return { theorem, score: SCORE_THEOREM_COMBINED, matchReason: 'label' };
  }

  if (allTokensMatch(combinedText, tokens)) {
    const matchedTitle = tokens.some((tok) => normTitle.includes(tok));
    return {
      theorem,
      score: SCORE_THEOREM_COMBINED,
      matchReason: matchedTitle ? 'title' : 'tag',
    };
  }

  return null;
}

function scoreAxiomByText(
  entry: IndexedAxiom,
  normQuery: string,
  tokens: readonly string[],
): SearchAxiomResult | null {
  const {
    axiom,
    normTitle,
    normAliases,
    normCategoryText,
    normCategoryJoined,
    normTags,
    normTagsJoined,
    combinedText,
  } = entry;

  if (normTitle.length > 0) {
    if (normTitle === normQuery) {
      return { axiom, score: SCORE_TITLE_EXACT, matchReason: 'title' };
    }
    if (normTitle.startsWith(normQuery)) {
      return { axiom, score: SCORE_TITLE_PREFIX, matchReason: 'title' };
    }
    if (normTitle.includes(normQuery)) {
      return { axiom, score: SCORE_TITLE_SUBSTRING, matchReason: 'title' };
    }
  }

  for (const alias of normAliases) {
    if (alias === normQuery) {
      return { axiom, score: SCORE_ALIAS_EXACT, matchReason: 'alias' };
    }
  }
  for (const alias of normAliases) {
    if (alias.startsWith(normQuery)) {
      return { axiom, score: SCORE_ALIAS_PREFIX, matchReason: 'alias' };
    }
  }
  for (const alias of normAliases) {
    if (alias.includes(normQuery)) {
      return { axiom, score: SCORE_ALIAS_SUBSTRING, matchReason: 'alias' };
    }
  }

  if (allTokensMatch(normTitle, tokens)) {
    return { axiom, score: SCORE_AXIOM_TITLE_ALL_TOKENS, matchReason: 'title' };
  }

  for (const alias of normAliases) {
    if (allTokensMatch(alias, tokens)) {
      return { axiom, score: SCORE_ALIAS_ALL_TOKENS, matchReason: 'alias' };
    }
  }

  for (const cat of normCategoryText) {
    if (cat === normQuery || cat.startsWith(normQuery)) {
      return { axiom, score: SCORE_CATEGORY_EXACT, matchReason: 'category' };
    }
  }
  if (normCategoryJoined.includes(normQuery) || allTokensMatch(normCategoryJoined, tokens)) {
    return { axiom, score: SCORE_CATEGORY_SUBSTRING, matchReason: 'category' };
  }

  for (const tag of normTags) {
    if (tag === normQuery) {
      return { axiom, score: SCORE_AXIOM_TAG_EXACT, matchReason: 'tag' };
    }
  }
  for (const tag of normTags) {
    if (tag.includes(normQuery)) {
      return { axiom, score: SCORE_AXIOM_TAG_SUBSTRING, matchReason: 'tag' };
    }
  }
  if (allTokensMatch(normTagsJoined, tokens)) {
    return { axiom, score: SCORE_AXIOM_TAG_SUBSTRING, matchReason: 'tag' };
  }

  if (allTokensMatch(combinedText, tokens)) {
    const matchReason: AxiomSearchMatchReason = tokens.some((tok) => normTitle.includes(tok))
      ? 'title'
      : tokens.some((tok) => normAliases.some((a) => a.includes(tok)))
        ? 'alias'
        : tokens.some((tok) => normCategoryJoined.includes(tok))
          ? 'category'
          : 'tag';
    return { axiom, score: SCORE_AXIOM_COMBINED, matchReason };
  }

  return null;
}

function compareTheoremResults(a: SearchTheoremResult, b: SearchTheoremResult): number {
  if (a.score !== b.score) return b.score - a.score;
  return compareTheorems(a.theorem, b.theorem);
}

function compareAxiomResults(a: SearchAxiomResult, b: SearchAxiomResult): number {
  if (a.score !== b.score) return b.score - a.score;
  if (a.axiom.order !== b.axiom.order) return a.axiom.order - b.axiom.order;
  if (a.axiom.id < b.axiom.id) return -1;
  if (a.axiom.id > b.axiom.id) return 1;
  return 0;
}

/**
 * Pure, deterministic, WeakMap-cached search across theorems and bedrock axioms.
 * Fails closed on invalid/empty/non-string queries or invalid arrays without throwing.
 */
export function searchCurriculum(
  query: string,
  theorems: readonly Theorem[],
  axioms: readonly AxiomEntry[],
  limit?: number,
): CurriculumSearchResults {
  if (typeof query !== 'string') return EMPTY_RESULTS;
  const trimmed = query.trim();
  if (trimmed.length === 0) return EMPTY_RESULTS;

  const hasValidTheorems = Array.isArray(theorems) && theorems.length > 0;
  const hasValidAxioms = Array.isArray(axioms) && axioms.length > 0;
  if (!hasValidTheorems && !hasValidAxioms) {
    return createEmptyResults(trimmed);
  }

  let effectiveLimit = Number.POSITIVE_INFINITY;
  if (limit !== undefined) {
    if (typeof limit !== 'number' || !Number.isFinite(limit)) {
      return createEmptyResults(trimmed);
    }
    effectiveLimit = Math.floor(limit);
    if (effectiveLimit <= 0) {
      return createEmptyResults(trimmed);
    }
  }

  const parsedLabel = parseLabelQuery(trimmed);
  const normQuery = normalizeSearchText(trimmed);
  if (!parsedLabel && normQuery.length === 0) {
    return createEmptyResults(trimmed);
  }
  const tokens = normQuery.length > 0 ? normQuery.split(' ') : [];

  const matchedTheorems: SearchTheoremResult[] = [];
  if (hasValidTheorems) {
    const theoremIndex = getTheoremSearchIndex(theorems);
    for (const entry of theoremIndex.items) {
      if (parsedLabel) {
        const labelScore = scoreTheoremByLabel(entry, parsedLabel);
        if (labelScore > 0) {
          matchedTheorems.push({
            theorem: entry.theorem,
            score: labelScore,
            matchReason: 'label',
          });
        }
      } else {
        const scored = scoreTheoremByText(entry, normQuery, tokens);
        if (scored) matchedTheorems.push(scored);
      }
    }
    if (matchedTheorems.length > 1) {
      matchedTheorems.sort(compareTheoremResults);
    }
  }

  const matchedAxioms: SearchAxiomResult[] = [];
  if (hasValidAxioms && !parsedLabel && normQuery.length > 0) {
    const axiomIndex = getAxiomSearchIndex(axioms);
    for (const entry of axiomIndex.items) {
      const scored = scoreAxiomByText(entry, normQuery, tokens);
      if (scored) matchedAxioms.push(scored);
    }
    if (matchedAxioms.length > 1) {
      matchedAxioms.sort(compareAxiomResults);
    }
  }

  const totalCount = matchedTheorems.length + matchedAxioms.length;
  const slicedTheorems =
    matchedTheorems.length > effectiveLimit
      ? matchedTheorems.slice(0, effectiveLimit)
      : matchedTheorems;
  const slicedAxioms =
    matchedAxioms.length > effectiveLimit
      ? matchedAxioms.slice(0, effectiveLimit)
      : matchedAxioms;

  return {
    query: trimmed,
    theorems: slicedTheorems,
    axioms: slicedAxioms,
    totalCount,
  };
}
