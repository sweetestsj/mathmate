import { isForbiddenObjectKey } from './backup';
import { AXIOM_CATEGORIES, type AxiomCategory } from './types';

export const MATHMATE_HISTORY_VERSION = 1 as const;

export type MathmateHistoryAxiomMode = 'drilldown' | 'browse';

export type MathmateHistoryBedrocksCategory = AxiomCategory | 'all';

export type MathmateHistoryAxiomState =
  | {
      readonly kind: 'axiom';
      readonly axiomId: string;
      readonly mode: MathmateHistoryAxiomMode;
    }
  | {
      readonly kind: 'local-definition';
      readonly sourceTheoremId: string;
      readonly term: string;
      readonly body: string;
    };

export interface MathmateHistoryState {
  readonly __mathmateHistory: typeof MATHMATE_HISTORY_VERSION;
  readonly theoremId: string | null;
  readonly drillStack: readonly string[];
  readonly axiom: MathmateHistoryAxiomState | null;
  readonly bedrocksCategory: MathmateHistoryBedrocksCategory | null;
  readonly drawerOpen: boolean;
}

export interface MathmateHistoryStateInput {
  theoremId?: string | null;
  drillStack?: readonly string[];
  axiom?: MathmateHistoryAxiomState | null;
  bedrocksCategory?: MathmateHistoryBedrocksCategory | null;
  drawerOpen?: boolean;
}

const VALID_BEDROCKS_CATEGORIES: ReadonlySet<string> = new Set<string>([
  'all',
  ...AXIOM_CATEGORIES,
]);

function normalizeBedrocksCategory(
  value: unknown,
): MathmateHistoryBedrocksCategory | null {
  if (typeof value === 'string' && VALID_BEDROCKS_CATEGORIES.has(value)) {
    return value as MathmateHistoryBedrocksCategory;
  }
  return null;
}

function parseBedrocksCategoryStrict(
  value: unknown,
): { ok: true; value: MathmateHistoryBedrocksCategory | null } | { ok: false } {
  if (value === null) {
    return { ok: true, value: null };
  }
  if (typeof value === 'string' && VALID_BEDROCKS_CATEGORIES.has(value)) {
    return { ok: true, value: value as MathmateHistoryBedrocksCategory };
  }
  return { ok: false };
}

function allowsBedrocksCategory(axiom: MathmateHistoryAxiomState | null): boolean {
  return axiom === null || (axiom.kind === 'axiom' && axiom.mode === 'browse');
}

const HAS_OWN = Object.prototype.hasOwnProperty;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function hasForbiddenOwnKey(obj: Record<string, unknown>): boolean {
  const keys = Object.getOwnPropertyNames(obj);
  for (let i = 0; i < keys.length; i += 1) {
    if (isForbiddenObjectKey(keys[i]!)) {
      return true;
    }
  }
  return false;
}

function readOwnDataProperty(
  obj: Record<string, unknown>,
  key: string,
): { ok: true; value: unknown } | { ok: false } {
  if (!HAS_OWN.call(obj, key)) {
    return { ok: false };
  }
  const descriptor = Object.getOwnPropertyDescriptor(obj, key);
  if (!descriptor || !('value' in descriptor)) {
    return { ok: false };
  }
  return { ok: true, value: descriptor.value };
}

function isStrictValidId(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    value.trim() === value &&
    !isForbiddenObjectKey(value)
  );
}

function normalizeId(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (trimmed.length === 0 || isForbiddenObjectKey(trimmed)) {
    return null;
  }
  return trimmed;
}

function normalizeAxiomState(
  raw: MathmateHistoryAxiomState | null | undefined,
): MathmateHistoryAxiomState | null {
  if (!raw || typeof raw !== 'object') return null;
  if (raw.kind === 'axiom') {
    const axiomId = normalizeId(raw.axiomId);
    if (!axiomId || (raw.mode !== 'drilldown' && raw.mode !== 'browse')) {
      return null;
    }
    return Object.freeze({
      kind: 'axiom' as const,
      axiomId,
      mode: raw.mode,
    });
  }
  if (raw.kind === 'local-definition') {
    const sourceTheoremId = normalizeId(raw.sourceTheoremId);
    if (
      !sourceTheoremId ||
      typeof raw.term !== 'string' ||
      raw.term.trim().length === 0 ||
      typeof raw.body !== 'string'
    ) {
      return null;
    }
    return Object.freeze({
      kind: 'local-definition' as const,
      sourceTheoremId,
      term: raw.term,
      body: raw.body,
    });
  }
  return null;
}

function parseAxiomStateStrict(
  raw: unknown,
): { ok: true; value: MathmateHistoryAxiomState | null } | { ok: false } {
  if (raw === null) {
    return { ok: true, value: null };
  }
  if (!isPlainObject(raw) || hasForbiddenOwnKey(raw)) {
    return { ok: false };
  }

  const kindProp = readOwnDataProperty(raw, 'kind');
  if (!kindProp.ok || typeof kindProp.value !== 'string') {
    return { ok: false };
  }

  if (kindProp.value === 'axiom') {
    const axiomIdProp = readOwnDataProperty(raw, 'axiomId');
    const modeProp = readOwnDataProperty(raw, 'mode');
    if (
      !axiomIdProp.ok ||
      !isStrictValidId(axiomIdProp.value) ||
      !modeProp.ok ||
      (modeProp.value !== 'drilldown' && modeProp.value !== 'browse')
    ) {
      return { ok: false };
    }
    return {
      ok: true,
      value: Object.freeze({
        kind: 'axiom' as const,
        axiomId: axiomIdProp.value,
        mode: modeProp.value,
      }),
    };
  }

  if (kindProp.value === 'local-definition') {
    const sourceProp = readOwnDataProperty(raw, 'sourceTheoremId');
    const termProp = readOwnDataProperty(raw, 'term');
    const bodyProp = readOwnDataProperty(raw, 'body');
    if (
      !sourceProp.ok ||
      !isStrictValidId(sourceProp.value) ||
      !termProp.ok ||
      typeof termProp.value !== 'string' ||
      termProp.value.trim().length === 0 ||
      !bodyProp.ok ||
      typeof bodyProp.value !== 'string'
    ) {
      return { ok: false };
    }
    return {
      ok: true,
      value: Object.freeze({
        kind: 'local-definition' as const,
        sourceTheoremId: sourceProp.value,
        term: termProp.value,
        body: bodyProp.value,
      }),
    };
  }

  return { ok: false };
}

const EMPTY_HISTORY_STATE: MathmateHistoryState = Object.freeze({
  __mathmateHistory: MATHMATE_HISTORY_VERSION,
  theoremId: null,
  drillStack: Object.freeze([] as string[]),
  axiom: null,
  bedrocksCategory: null,
  drawerOpen: false,
});

/**
 * Normalizes and freezes a serializable Mathmate session-history snapshot.
 * Fails closed on invalid, null, non-object, or throwing inputs without throwing.
 */
export function createHistoryState(
  input: MathmateHistoryStateInput = {},
): MathmateHistoryState {
  try {
    if (!input || typeof input !== 'object' || Array.isArray(input)) {
      return EMPTY_HISTORY_STATE;
    }

    const theoremId = normalizeId(input.theoremId);
    const cleanStack: string[] = [];

    if (theoremId !== null && Array.isArray(input.drillStack)) {
      const seen = new Set<string>([theoremId]);
      for (let i = 0; i < input.drillStack.length; i += 1) {
        if (!HAS_OWN.call(input.drillStack, i)) continue;
        const normalized = normalizeId(input.drillStack[i]);
        if (!normalized || seen.has(normalized)) continue;
        seen.add(normalized);
        cleanStack.push(normalized);
      }
    }

    const axiom = normalizeAxiomState(input.axiom);
    const bedrocksCategory = allowsBedrocksCategory(axiom)
      ? normalizeBedrocksCategory(input.bedrocksCategory)
      : null;

    return Object.freeze({
      __mathmateHistory: MATHMATE_HISTORY_VERSION,
      theoremId,
      drillStack: Object.freeze(cleanStack),
      axiom,
      bedrocksCategory,
      drawerOpen: Boolean(input.drawerOpen),
    });
  } catch {
    return EMPTY_HISTORY_STATE;
  }
}

/**
 * Fail-closed parser validating an untrusted history entry payload.
 * Rejects non-plain objects, missing/invalid schema markers, prototype-polluting
 * keys, invalid axiom kinds/modes, sparse arrays, and non-string/invalid IDs.
 * Deduplicates drillStack entries preserving first-seen order. Never throws.
 */
export function parseHistoryState(value: unknown): MathmateHistoryState | null {
  try {
    if (!isPlainObject(value) || hasForbiddenOwnKey(value)) {
      return null;
    }

    const versionProp = readOwnDataProperty(value, '__mathmateHistory');
    if (!versionProp.ok || versionProp.value !== MATHMATE_HISTORY_VERSION) {
      return null;
    }

    const theoremIdProp = readOwnDataProperty(value, 'theoremId');
    if (!theoremIdProp.ok) {
      return null;
    }
    let theoremId: string | null = null;
    if (theoremIdProp.value !== null) {
      if (!isStrictValidId(theoremIdProp.value)) {
        return null;
      }
      theoremId = theoremIdProp.value;
    }

    const stackProp = readOwnDataProperty(value, 'drillStack');
    if (!stackProp.ok || !Array.isArray(stackProp.value)) {
      return null;
    }
    const rawStack = stackProp.value;
    const drillStack: string[] = [];
    const seen = new Set<string>(theoremId !== null ? [theoremId] : []);
    for (let i = 0; i < rawStack.length; i += 1) {
      if (!HAS_OWN.call(rawStack, i)) {
        return null;
      }
      const descriptor = Object.getOwnPropertyDescriptor(rawStack, i);
      if (!descriptor || !('value' in descriptor) || !isStrictValidId(descriptor.value)) {
        return null;
      }
      if (seen.has(descriptor.value)) {
        continue;
      }
      seen.add(descriptor.value);
      drillStack.push(descriptor.value);
    }

    if (theoremId === null && drillStack.length > 0) {
      return null;
    }

    const axiomProp = readOwnDataProperty(value, 'axiom');
    if (!axiomProp.ok) {
      return null;
    }
    const parsedAxiom = parseAxiomStateStrict(axiomProp.value);
    if (!parsedAxiom.ok) {
      return null;
    }

    let bedrocksCategory: MathmateHistoryBedrocksCategory | null = null;
    if (HAS_OWN.call(value, 'bedrocksCategory')) {
      const bedrocksProp = readOwnDataProperty(value, 'bedrocksCategory');
      if (!bedrocksProp.ok) {
        return null;
      }
      const parsedCategory = parseBedrocksCategoryStrict(bedrocksProp.value);
      if (!parsedCategory.ok) {
        return null;
      }
      bedrocksCategory = parsedCategory.value;
    }

    if (bedrocksCategory !== null && !allowsBedrocksCategory(parsedAxiom.value)) {
      return null;
    }

    const drawerProp = readOwnDataProperty(value, 'drawerOpen');
    if (!drawerProp.ok || typeof drawerProp.value !== 'boolean') {
      return null;
    }

    return Object.freeze({
      __mathmateHistory: MATHMATE_HISTORY_VERSION,
      theoremId,
      drillStack: Object.freeze(drillStack),
      axiom: parsedAxiom.value,
      bedrocksCategory,
      drawerOpen: drawerProp.value,
    });
  } catch {
    return null;
  }
}

/**
 * Type guard validating whether an unknown value is a well-formed MathmateHistoryState.
 */
export function isMathmateHistoryState(value: unknown): value is MathmateHistoryState {
  return parseHistoryState(value) !== null;
}

function areAxiomStatesEquivalent(
  a: MathmateHistoryAxiomState | null,
  b: MathmateHistoryAxiomState | null,
): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  if (a.kind !== b.kind) return false;
  if (a.kind === 'axiom' && b.kind === 'axiom') {
    return a.axiomId === b.axiomId && a.mode === b.mode;
  }
  if (a.kind === 'local-definition' && b.kind === 'local-definition') {
    return (
      a.sourceTheoremId === b.sourceTheoremId &&
      a.term === b.term &&
      a.body === b.body
    );
  }
  return false;
}

/**
 * Deep structural equality check for MathmateHistoryState snapshots so
 * redundant push/replace operations are never emitted on unchanged state.
 */
export function areHistoryStatesEquivalent(
  a: MathmateHistoryState | null,
  b: MathmateHistoryState | null,
): boolean {
  try {
    if (a === b) return true;
    if (!a || !b) return false;
    if (
      a.__mathmateHistory !== b.__mathmateHistory ||
      a.theoremId !== b.theoremId ||
      a.bedrocksCategory !== b.bedrocksCategory ||
      a.drawerOpen !== b.drawerOpen
    ) {
      return false;
    }
    if (!Array.isArray(a.drillStack) || !Array.isArray(b.drillStack)) {
      return false;
    }
    if (a.drillStack.length !== b.drillStack.length) {
      return false;
    }
    for (let i = 0; i < a.drillStack.length; i += 1) {
      if (a.drillStack[i] !== b.drillStack[i]) {
        return false;
      }
    }
    return areAxiomStatesEquivalent(a.axiom, b.axiom);
  } catch {
    return false;
  }
}
