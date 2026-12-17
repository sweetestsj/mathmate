import {
  ALL_SECTIONS,
  THEOREM_STATUSES,
  type CurriculumPack,
  type ProgressMap,
  type SectionKey,
  type SectionMeta,
  type SectionSummary,
  type Theorem,
  type TheoremStatus,
  type TrackId,
} from './types';

const TRACK_ORDER: Record<TrackId, number> = {
  main: 0,
  'linear-algebra': 1,
  'number-theory': 2,
  'abstract-algebra': 3,
  topology: 4,
};

const SECTION_BY_KEY: ReadonlyMap<SectionKey, SectionMeta> = new Map(
  ALL_SECTIONS.map((section) => [section.key, section]),
);

const VALID_STATUS_SET: ReadonlySet<string> = new Set(THEOREM_STATUSES);

function isValidTrack(track: unknown): track is TrackId {
  return typeof track === 'string' && Object.prototype.hasOwnProperty.call(TRACK_ORDER, track);
}

function isValidTheoremLike(value: unknown): value is Theorem {
  if (!value || typeof value !== 'object') return false;
  const t = value as Partial<Theorem>;
  return (
    typeof t.id === 'string' &&
    t.id.length > 0 &&
    isValidTrack(t.track) &&
    typeof t.level === 'number' &&
    Number.isInteger(t.level) &&
    typeof t.order === 'number' &&
    Number.isInteger(t.order)
  );
}

function readTheoremStatus(
  progress: Readonly<ProgressMap> | null | undefined,
  theoremId: string,
): TheoremStatus {
  if (!progress || typeof progress !== 'object') return 'unseen';
  if (!Object.prototype.hasOwnProperty.call(progress, theoremId)) return 'unseen';
  const record = progress[theoremId];
  if (!record || typeof record !== 'object') return 'unseen';
  const status = record.status;
  return typeof status === 'string' && VALID_STATUS_SET.has(status)
    ? (status as TheoremStatus)
    : 'unseen';
}

export function getSectionKey(theorem: Pick<Theorem, 'track' | 'level'>): SectionKey | null;
export function getSectionKey(track: TrackId, level?: number): SectionKey | null;
export function getSectionKey(
  theoremOrTrack: Pick<Theorem, 'track' | 'level'> | TrackId | null | undefined,
  level?: number,
): SectionKey | null {
  if (!theoremOrTrack) return null;

  let track: unknown;
  let resolvedLevel: unknown;

  if (typeof theoremOrTrack === 'object') {
    track = theoremOrTrack.track;
    resolvedLevel = theoremOrTrack.level;
  } else {
    track = theoremOrTrack;
    resolvedLevel = level;
  }

  if (!isValidTrack(track)) return null;

  if (track === 'main') {
    if (typeof resolvedLevel !== 'number' || !Number.isInteger(resolvedLevel)) {
      return null;
    }
    if (resolvedLevel < 1 || resolvedLevel > 8) {
      return null;
    }
    return `main-${resolvedLevel}` as SectionKey;
  }

  if (resolvedLevel !== undefined && resolvedLevel !== 1) {
    return null;
  }
  return track;
}

export function getSectionMeta(key: SectionKey | string | null | undefined): SectionMeta | null {
  if (typeof key !== 'string') return null;
  return SECTION_BY_KEY.get(key as SectionKey) ?? null;
}

export function getSectionMetaForTheorem(
  theorem: Pick<Theorem, 'track' | 'level'> | null | undefined,
): SectionMeta | null {
  if (!theorem || typeof theorem !== 'object') return null;
  const key = getSectionKey(theorem);
  return key ? getSectionMeta(key) : null;
}

export function compareTheorems(a: Theorem, b: Theorem): number {
  const trackDiff = TRACK_ORDER[a.track] - TRACK_ORDER[b.track];
  if (trackDiff !== 0) return trackDiff;
  if (a.level !== b.level) return a.level - b.level;
  if (a.order !== b.order) return a.order - b.order;
  if (a.id < b.id) return -1;
  if (a.id > b.id) return 1;
  return 0;
}

export function sortTheorems(theorems: readonly Theorem[] | null | undefined): Theorem[] {
  if (!Array.isArray(theorems)) return [];
  const seenIds = new Set<string>();
  const valid: Theorem[] = [];
  for (const item of theorems) {
    if (!isValidTheoremLike(item)) continue;
    if (seenIds.has(item.id)) continue;
    seenIds.add(item.id);
    valid.push(item);
  }
  return valid.sort(compareTheorems);
}

export function createTheoremIndex(
  theorems: readonly Theorem[] | null | undefined,
): ReadonlyMap<string, Theorem> {
  const map = new Map<string, Theorem>();
  for (const theorem of sortTheorems(theorems)) {
    map.set(theorem.id, theorem);
  }
  return map;
}

export function flattenPacks(packs: readonly CurriculumPack[] | null | undefined): Theorem[] {
  if (!Array.isArray(packs)) return [];
  const all: Theorem[] = [];
  for (const pack of packs) {
    if (!pack || !Array.isArray(pack.theorems)) continue;
    for (const theorem of pack.theorems) {
      all.push(theorem);
    }
  }
  return sortTheorems(all);
}

export function getTheoremById(
  theorems: readonly Theorem[] | null | undefined,
  id: string | null | undefined,
): Theorem | null {
  if (!Array.isArray(theorems) || typeof id !== 'string' || id.length === 0) {
    return null;
  }
  for (const theorem of theorems) {
    if (isValidTheoremLike(theorem) && theorem.id === id) {
      return theorem;
    }
  }
  return null;
}

export function getSectionTheorems(
  theorems: readonly Theorem[] | null | undefined,
  sectionKey: SectionKey | string | null | undefined,
): Theorem[] {
  if (typeof sectionKey !== 'string') return [];
  return sortTheorems(theorems).filter((t) => getSectionKey(t) === sectionKey);
}

export function getSectionsSummary(
  theorems: readonly Theorem[] | null | undefined,
  progress: Readonly<ProgressMap> = {},
): SectionSummary[] {
  const buckets = new Map<SectionKey, SectionSummary>();
  for (const meta of ALL_SECTIONS) {
    buckets.set(meta.key, {
      meta,
      total: 0,
      unseen: 0,
      revisit: 0,
      withHints: 0,
      solved: 0,
      attempted: 0,
    });
  }

  for (const theorem of sortTheorems(theorems)) {
    const key = getSectionKey(theorem);
    if (!key) continue;
    const summary = buckets.get(key);
    if (!summary) continue;

    summary.total += 1;
    const status = readTheoremStatus(progress, theorem.id);
    if (status === 'solved') {
      summary.solved += 1;
      summary.attempted += 1;
    } else if (status === 'with-hints') {
      summary.withHints += 1;
      summary.attempted += 1;
    } else if (status === 'revisit') {
      summary.revisit += 1;
      summary.attempted += 1;
    } else {
      summary.unseen += 1;
    }
  }

  return ALL_SECTIONS.map((meta) => buckets.get(meta.key)!);
}

/**
 * Finds the next unfinished theorem without ever letting 'revisit' or
 * 'with-hints' items block forward spine progression:
 *   1. Prefer the next 'unseen' theorem (searching forward after `afterId`, wrapping around).
 *   2. If no 'unseen' theorems remain, return the first theorem with status 'revisit' or 'with-hints'.
 *   3. If all theorems are 'solved' (or list is empty), return null.
 */
export function getNextUnfinishedTheorem(
  theorems: readonly Theorem[] | null | undefined,
  progress: Readonly<ProgressMap> = {},
  afterId?: string | null,
): Theorem | null {
  const ordered = sortTheorems(theorems);
  if (ordered.length === 0) return null;

  let startIndex = 0;
  if (typeof afterId === 'string' && afterId.length > 0) {
    const idx = ordered.findIndex((t) => t.id === afterId);
    if (idx >= 0) {
      startIndex = (idx + 1) % ordered.length;
    }
  }

  const rotated: Theorem[] = [];
  for (let offset = 0; offset < ordered.length; offset += 1) {
    const candidate = ordered[(startIndex + offset) % ordered.length];
    if (candidate) rotated.push(candidate);
  }

  for (const candidate of rotated) {
    if (readTheoremStatus(progress, candidate.id) === 'unseen') {
      return candidate;
    }
  }

  for (const candidate of rotated) {
    if (readTheoremStatus(progress, candidate.id) !== 'solved') {
      return candidate;
    }
  }

  return null;
}

/**
 * Advances to the next theorem in the strict structured sequence.
 * - If `currentId` is found and not at the end, returns `ordered[idx + 1]`.
 * - If `currentId` is the final theorem, stays cleanly at the final theorem.
 * - If `currentId` is missing or invalid, resumes at the next unfinished theorem (or `ordered[0]`).
 */
export function getNextTheorem(
  theorems: readonly Theorem[] | null | undefined,
  progress: Readonly<ProgressMap>,
  currentId: string | null | undefined,
): Theorem | null {
  const ordered = sortTheorems(theorems);
  if (ordered.length === 0) return null;

  if (typeof currentId === 'string' && currentId.length > 0) {
    const idx = ordered.findIndex((t) => t.id === currentId);
    if (idx >= 0) {
      if (idx + 1 < ordered.length) {
        return ordered[idx + 1] ?? null;
      }
      return ordered[idx] ?? null;
    }
  }

  return getNextUnfinishedTheorem(ordered, progress) ?? ordered[0] ?? null;
}

/**
 * Returns all theorems marked 'revisit' or 'with-hints' in strict structured order.
 */
export function getReviewQueue(
  theorems: readonly Theorem[] | null | undefined,
  progress: Readonly<ProgressMap> = {},
): Theorem[] {
  const ordered = sortTheorems(theorems);
  return ordered.filter((theorem) => {
    const status = readTheoremStatus(progress, theorem.id);
    return status === 'revisit' || status === 'with-hints';
  });
}

export function getTheoremNumberLabel(theorem: Theorem | null | undefined): string {
  if (!isValidTheoremLike(theorem)) return '';
  if (theorem.order < 1) return '';
  const meta = getSectionMetaForTheorem(theorem);
  if (!meta) return '';
  if (theorem.track === 'main') {
    return `THEOREM ${theorem.level}.${theorem.order}`;
  }
  return `${meta.compactCode} · ${theorem.order}`;
}

export function getHeaderLabel(
  theorem: Theorem | null | undefined,
  sectionTotal?: number,
): string {
  if (!isValidTheoremLike(theorem)) return '';
  if (theorem.order < 1) return '';
  const meta = getSectionMetaForTheorem(theorem);
  if (!meta) return '';
  const order = theorem.order;
  const total =
    typeof sectionTotal === 'number' && Number.isInteger(sectionTotal) && sectionTotal > 0
      ? Math.max(sectionTotal, order)
      : order;
  return `${meta.shortLabel} · ${order}/${total}`;
}
