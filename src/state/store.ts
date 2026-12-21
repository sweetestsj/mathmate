import { useSyncExternalStore } from 'react';
import {
  isForbiddenObjectKey,
  parseBackup,
  sanitizeAppSettings,
  sanitizeProgressMap,
  serializeBackup,
} from '../core/backup';
import { computeMaxHintTier } from '../core/hints';
import {
  DEFAULT_APP_SETTINGS,
  THEOREM_STATUSES,
  type AppSettings,
  type FontScale,
  type HintTier,
  type ProgressMap,
  type ProgressRecord,
  type ThemeMode,
  type TheoremStatus,
} from '../core/types';
import { createMathmateDb, type MathmateDatabase } from '../storage/db';
import {
  applyFontScaleToDocument,
  applyThemeToDocument,
  createSyncTransport,
  parseSyncMessage,
  readMirroredFontScale,
  readMirroredTheme,
  writeMirroredFontScale,
  writeMirroredTheme,
  type StorageLike,
  type SyncMessage,
  type SyncTransport,
} from '../storage/sync';

export interface MathmateState {
  hydrated: boolean;
  storageAvailable: boolean;
  settings: AppSettings;
  progress: ProgressMap;
}

export interface ImportBackupResult {
  ok: boolean;
  importedCount: number;
  warnings: string[];
  error: string | null;
}

export interface HydrateOptions {
  force?: boolean;
}

export interface MathmateStore {
  getSnapshot(): MathmateState;
  getGeneration(): number;
  getExternalNavGeneration?(): number;
  subscribe(listener: () => void): () => void;
  hydrate(options?: HydrateOptions): Promise<MathmateState>;
  setTheoremStatus(theoremId: string, status: TheoremStatus): Promise<void>;
  recordHintReveal(theoremId: string, revealedTier: HintTier): Promise<void>;
  setCurrentTheorem(theoremId: string | null): Promise<void>;
  setTheme(theme: ThemeMode): Promise<void>;
  setFontScale(scale: FontScale): Promise<void>;
  setWakeLockPreferred(preferred: boolean): Promise<void>;
  exportBackupJson(): string;
  importBackupJson(raw: unknown): Promise<ImportBackupResult>;
  handleCrossTabMessage(message: unknown): void;
  destroy(): void;
}

export interface MathmateStoreOptions {
  db?: MathmateDatabase;
  sync?: SyncTransport;
  createSync?: (onMessage: (message: SyncMessage) => void) => SyncTransport;
  knownTheoremIds?: ReadonlySet<string>;
  storage?: StorageLike | null;
  document?: Document | null;
  now?: () => number;
}

const VALID_STATUS_SET: ReadonlySet<string> = new Set(THEOREM_STATUSES);

function sanitizeNow(raw: number): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw) || raw < 0) return 0;
  const truncated = Math.trunc(raw);
  return truncated === 0 ? 0 : truncated;
}

function areSettingsEqual(a: AppSettings, b: AppSettings): boolean {
  return (
    a.theme === b.theme &&
    a.currentTheoremId === b.currentTheoremId &&
    a.wakeLockPreferred === b.wakeLockPreferred &&
    a.fontScale === b.fontScale
  );
}

function areProgressRecordsEqual(
  a: ProgressRecord | undefined,
  b: ProgressRecord | undefined,
): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return (
    a.status === b.status &&
    a.maxHintTier === b.maxHintTier &&
    a.updatedAt === b.updatedAt
  );
}

function areProgressMapsEqual(a: ProgressMap, b: ProgressMap): boolean {
  if (a === b) return true;
  const keysA = Object.keys(a);
  const keysB = Object.keys(b);
  if (keysA.length !== keysB.length) return false;
  for (const key of keysA) {
    if (!Object.prototype.hasOwnProperty.call(b, key)) return false;
    if (!areProgressRecordsEqual(a[key], b[key])) return false;
  }
  return true;
}

function areStatesEqual(a: MathmateState, b: MathmateState): boolean {
  return (
    a.hydrated === b.hydrated &&
    a.storageAvailable === b.storageAvailable &&
    areSettingsEqual(a.settings, b.settings) &&
    areProgressMapsEqual(a.progress, b.progress)
  );
}

function resolveDocumentThemeHint(docOverride?: Document | null): ThemeMode | null {
  try {
    const doc =
      docOverride !== undefined
        ? docOverride
        : typeof document !== 'undefined'
          ? document
          : null;
    const attr = doc?.documentElement?.dataset?.theme;
    return attr === 'dark' || attr === 'light' ? attr : null;
  } catch {
    return null;
  }
}

function resolveDocumentFontScaleHint(docOverride?: Document | null): FontScale | null {
  try {
    const doc =
      docOverride !== undefined
        ? docOverride
        : typeof document !== 'undefined'
          ? document
          : null;
    const attr = doc?.documentElement?.dataset?.fontScale;
    return attr === 'compact' || attr === 'standard' || attr === 'large' ? attr : null;
  } catch {
    return null;
  }
}

export function createMathmateStore(options: MathmateStoreOptions = {}): MathmateStore {
  const db = options.db ?? createMathmateDb();
  const knownTheoremIds = options.knownTheoremIds;
  const storageOverride = options.storage;
  const docOverride = options.document;
  const now = options.now ?? (() => Date.now());

  const initialTheme =
    readMirroredTheme(storageOverride) ??
    resolveDocumentThemeHint(docOverride) ??
    DEFAULT_APP_SETTINGS.theme;

  const initialFontScale =
    readMirroredFontScale(storageOverride) ??
    resolveDocumentFontScaleHint(docOverride) ??
    DEFAULT_APP_SETTINGS.fontScale;

  let state: MathmateState = {
    hydrated: false,
    storageAvailable: true,
    settings: {
      ...DEFAULT_APP_SETTINGS,
      theme: initialTheme,
      fontScale: initialFontScale,
    },
    progress: {},
  };

  let gen = 0;
  let nonDeltaGen = 0;
  let externalNavGen = 0;
  let destroyed = false;
  let sync: SyncTransport | null = null;
  let pendingCrossTabProgress: ProgressMap = {};
  let pendingCrossTabSettings: AppSettings | null = null;
  const listeners = new Set<() => void>();

  const notifyListeners = (): void => {
    for (const listener of listeners) {
      try {
        listener();
      } catch {
        // Isolate subscriber failures
      }
    }
  };

  const commitState = (nextState: MathmateState): boolean => {
    if (destroyed || areStatesEqual(state, nextState)) {
      return false;
    }
    state = nextState;
    notifyListeners();
    return true;
  };

  const normalizeTheoremId = (rawId: unknown): string | null => {
    if (typeof rawId !== 'string') return null;
    const trimmed = rawId.trim();
    if (!trimmed || isForbiddenObjectKey(trimmed)) return null;
    if (knownTheoremIds && !knownTheoremIds.has(trimmed)) return null;
    return trimmed;
  };

  const handleCrossTabMessage = (rawMessage: unknown): void => {
    if (destroyed) return;
    const parsed = parseSyncMessage(rawMessage);
    if (!parsed) return;
    if (sync && parsed.tabId === sync.tabId) return;

    if (parsed.type === 'progress-updated') {
      const validId = normalizeTheoremId(parsed.theoremId);
      if (!validId) return;
      const existing = state.progress[validId];
      if (existing && existing.updatedAt > parsed.record.updatedAt) {
        return;
      }
      if (areProgressRecordsEqual(existing, parsed.record)) {
        return;
      }
      gen += 1;
      if (!state.hydrated) {
        pendingCrossTabProgress = {
          ...pendingCrossTabProgress,
          [validId]: parsed.record,
        };
      }
      const nextProgress: ProgressMap = {
        ...state.progress,
        [validId]: parsed.record,
      };
      commitState({
        ...state,
        progress: nextProgress,
      });
      return;
    }

    if (parsed.type === 'settings-updated') {
      const nextSettings = sanitizeAppSettings(parsed.settings, {
        knownTheoremIds,
      });
      if (areSettingsEqual(state.settings, nextSettings)) {
        return;
      }
      gen += 1;
      if (nextSettings.currentTheoremId !== state.settings.currentTheoremId) {
        externalNavGen += 1;
      }
      if (!state.hydrated) {
        pendingCrossTabSettings = nextSettings;
      }
      if (nextSettings.theme !== state.settings.theme) {
        writeMirroredTheme(nextSettings.theme, storageOverride);
        applyThemeToDocument(nextSettings.theme, docOverride);
      }
      if (nextSettings.fontScale !== state.settings.fontScale) {
        writeMirroredFontScale(nextSettings.fontScale, storageOverride);
        applyFontScaleToDocument(nextSettings.fontScale, docOverride);
      }
      commitState({
        ...state,
        settings: nextSettings,
      });
      return;
    }

    if (parsed.type === 'state-replaced') {
      gen += 1;
      nonDeltaGen += 1;
      externalNavGen += 1;
      pendingCrossTabProgress = {};
      pendingCrossTabSettings = null;
      const nextSettings = sanitizeAppSettings(parsed.settings, {
        knownTheoremIds,
      });
      const nextProgress = sanitizeProgressMap(parsed.progress, {
        knownTheoremIds,
      });
      writeMirroredTheme(nextSettings.theme, storageOverride);
      applyThemeToDocument(nextSettings.theme, docOverride);
      writeMirroredFontScale(nextSettings.fontScale, storageOverride);
      applyFontScaleToDocument(nextSettings.fontScale, docOverride);
      const changed = commitState({
        ...state,
        hydrated: true,
        settings: nextSettings,
        progress: nextProgress,
      });
      if (!changed) {
        notifyListeners();
      }
    }
  };

  sync = options.sync
    ? options.sync
    : options.createSync
      ? options.createSync((msg) => handleCrossTabMessage(msg))
      : createSyncTransport({
          storage: storageOverride,
          onMessage: (msg) => handleCrossTabMessage(msg),
        });

  const persistProgress = async (
    myGen: number,
    theoremId: string,
    record: ProgressRecord,
  ): Promise<void> => {
    let ok = false;
    try {
      ok = await db.putProgress(theoremId, record);
    } catch {
      ok = false;
    }
    if (destroyed || myGen !== gen) return;
    if (state.storageAvailable !== ok) {
      commitState({
        ...state,
        storageAvailable: ok,
      });
    }
  };

  const persistSettings = async (myGen: number, settings: AppSettings): Promise<void> => {
    let ok = false;
    try {
      ok = await db.putSettings(settings);
    } catch {
      ok = false;
    }
    if (destroyed || myGen !== gen) return;
    if (state.storageAvailable !== ok) {
      commitState({
        ...state,
        storageAvailable: ok,
      });
    }
  };

  const hydrate = async (hydrateOpts: HydrateOptions = {}): Promise<MathmateState> => {
    if (destroyed) return state;

    gen += 1;

    // Cache-hit fast path still increments gen++ to invalidate superseded flows
    if (state.hydrated && !hydrateOpts.force) {
      return state;
    }

    const myNonDeltaGen = ++nonDeltaGen;
    if (state.hydrated) {
      pendingCrossTabProgress = {};
      pendingCrossTabSettings = null;
    }

    let loadedAvailable = false;
    let loadedHasPersistedSettings = false;
    let loadedSettings: AppSettings = { ...DEFAULT_APP_SETTINGS };
    let loadedProgress: ProgressMap = {};

    try {
      const loaded = await db.loadAll();
      loadedAvailable = loaded.available;
      loadedHasPersistedSettings = Boolean(loaded.hasPersistedSettings);
      loadedSettings = sanitizeAppSettings(loaded.settings, { knownTheoremIds });
      loadedProgress = sanitizeProgressMap(loaded.progress, { knownTheoremIds });
    } catch {
      loadedAvailable = false;
    }

    if (destroyed) return state;

    // If superseded by local user actions, full state replacement, or a newer hydrate(),
    // discard stale loaded DB payload and only ensure hydrated becomes true.
    if (myNonDeltaGen !== nonDeltaGen) {
      if (!state.hydrated) {
        pendingCrossTabProgress = {};
        pendingCrossTabSettings = null;
        commitState({
          ...state,
          hydrated: true,
        });
      }
      return state;
    }

    // Preserve pre-paint theme and reading-size mirrors/document hints whenever DB has no persisted settings yet
    if (!loadedHasPersistedSettings) {
      const mirroredTheme = readMirroredTheme(storageOverride);
      const fallbackTheme = mirroredTheme ?? resolveDocumentThemeHint(docOverride);
      const mirroredFontScale = readMirroredFontScale(storageOverride);
      const fallbackFontScale =
        mirroredFontScale ?? resolveDocumentFontScaleHint(docOverride);
      if (fallbackTheme || fallbackFontScale) {
        loadedSettings = {
          ...loadedSettings,
          ...(fallbackTheme ? { theme: fallbackTheme } : {}),
          ...(fallbackFontScale ? { fontScale: fallbackFontScale } : {}),
        };
      }
    }

    // Merge any partial cross-tab deltas received prior to/during initial hydration
    if (pendingCrossTabSettings !== null) {
      loadedSettings = pendingCrossTabSettings;
    }
    const mergedProgress: ProgressMap = { ...loadedProgress };
    for (const [id, pendingRec] of Object.entries(pendingCrossTabProgress)) {
      const dbRec = mergedProgress[id];
      if (!dbRec || pendingRec.updatedAt >= dbRec.updatedAt) {
        mergedProgress[id] = pendingRec;
      }
    }

    pendingCrossTabProgress = {};
    pendingCrossTabSettings = null;

    writeMirroredTheme(loadedSettings.theme, storageOverride);
    applyThemeToDocument(loadedSettings.theme, docOverride);
    writeMirroredFontScale(loadedSettings.fontScale, storageOverride);
    applyFontScaleToDocument(loadedSettings.fontScale, docOverride);

    commitState({
      hydrated: true,
      storageAvailable: loadedAvailable,
      settings: loadedSettings,
      progress: mergedProgress,
    });

    return state;
  };

  const setTheoremStatus = async (
    theoremId: string,
    status: TheoremStatus,
  ): Promise<void> => {
    if (destroyed) return;
    if (typeof status !== 'string' || !VALID_STATUS_SET.has(status)) return;
    const validId = normalizeTheoremId(theoremId);
    if (!validId) return;

    const existing = state.progress[validId];
    if (existing && existing.status === status) {
      return;
    }
    if (!existing && status === 'unseen') {
      return;
    }

    const myGen = ++gen;
    nonDeltaGen += 1;

    const timestamp = sanitizeNow(now());
    const record: ProgressRecord = {
      status,
      maxHintTier: existing?.maxHintTier ?? 0,
      updatedAt: timestamp,
    };

    const nextProgress: ProgressMap = {
      ...state.progress,
      [validId]: record,
    };

    commitState({
      ...state,
      progress: nextProgress,
    });

    sync.publish({
      type: 'progress-updated',
      theoremId: validId,
      record,
      timestamp,
    });

    await persistProgress(myGen, validId, record);
  };

  const recordHintReveal = async (
    theoremId: string,
    revealedTier: HintTier,
  ): Promise<void> => {
    if (destroyed) return;
    const validId = normalizeTheoremId(theoremId);
    if (!validId) return;

    const existing = state.progress[validId];
    const nextMaxTier = computeMaxHintTier(existing?.maxHintTier ?? 0, revealedTier);

    if (existing && existing.maxHintTier === nextMaxTier) {
      return;
    }
    if (!existing && nextMaxTier === 0) {
      return;
    }

    const myGen = ++gen;
    nonDeltaGen += 1;

    const timestamp = sanitizeNow(now());
    const record: ProgressRecord = {
      status: existing?.status ?? 'unseen',
      maxHintTier: nextMaxTier,
      updatedAt: timestamp,
    };

    const nextProgress: ProgressMap = {
      ...state.progress,
      [validId]: record,
    };

    commitState({
      ...state,
      progress: nextProgress,
    });

    sync.publish({
      type: 'progress-updated',
      theoremId: validId,
      record,
      timestamp,
    });

    await persistProgress(myGen, validId, record);
  };

  const setCurrentTheorem = async (theoremId: string | null): Promise<void> => {
    if (destroyed) return;
    let nextId: string | null = null;
    if (theoremId !== null) {
      const validId = normalizeTheoremId(theoremId);
      if (!validId) return;
      nextId = validId;
    }

    if (state.settings.currentTheoremId === nextId) {
      return;
    }

    const myGen = ++gen;
    nonDeltaGen += 1;

    const nextSettings: AppSettings = {
      ...state.settings,
      currentTheoremId: nextId,
    };

    commitState({
      ...state,
      settings: nextSettings,
    });

    sync.publish({
      type: 'settings-updated',
      settings: nextSettings,
      timestamp: sanitizeNow(now()),
    });

    await persistSettings(myGen, nextSettings);
  };

  const setTheme = async (theme: ThemeMode): Promise<void> => {
    if (destroyed) return;
    if (theme !== 'light' && theme !== 'dark') return;

    writeMirroredTheme(theme, storageOverride);
    applyThemeToDocument(theme, docOverride);

    if (state.settings.theme === theme) {
      return;
    }

    const myGen = ++gen;
    nonDeltaGen += 1;

    const nextSettings: AppSettings = {
      ...state.settings,
      theme,
    };

    commitState({
      ...state,
      settings: nextSettings,
    });

    sync.publish({
      type: 'settings-updated',
      settings: nextSettings,
      timestamp: sanitizeNow(now()),
    });

    await persistSettings(myGen, nextSettings);
  };

  const setFontScale = async (scale: FontScale): Promise<void> => {
    if (destroyed) return;
    if (scale !== 'compact' && scale !== 'standard' && scale !== 'large') return;

    writeMirroredFontScale(scale, storageOverride);
    applyFontScaleToDocument(scale, docOverride);

    if (state.settings.fontScale === scale) {
      return;
    }

    const myGen = ++gen;
    nonDeltaGen += 1;

    const nextSettings: AppSettings = {
      ...state.settings,
      fontScale: scale,
    };

    commitState({
      ...state,
      settings: nextSettings,
    });

    sync.publish({
      type: 'settings-updated',
      settings: nextSettings,
      timestamp: sanitizeNow(now()),
    });

    await persistSettings(myGen, nextSettings);
  };

  const setWakeLockPreferred = async (preferred: boolean): Promise<void> => {
    if (destroyed) return;
    const normalized = Boolean(preferred);

    if (state.settings.wakeLockPreferred === normalized) {
      return;
    }

    const myGen = ++gen;
    nonDeltaGen += 1;

    const nextSettings: AppSettings = {
      ...state.settings,
      wakeLockPreferred: normalized,
    };

    commitState({
      ...state,
      settings: nextSettings,
    });

    sync.publish({
      type: 'settings-updated',
      settings: nextSettings,
      timestamp: sanitizeNow(now()),
    });

    await persistSettings(myGen, nextSettings);
  };

  const exportBackupJson = (): string => {
    return serializeBackup({
      settings: state.settings,
      progress: state.progress,
      exportedAt: sanitizeNow(now()),
    });
  };

  const importBackupJson = async (raw: unknown): Promise<ImportBackupResult> => {
    if (destroyed) {
      return {
        ok: false,
        importedCount: 0,
        warnings: [],
        error: 'Store has been destroyed',
      };
    }

    const parsed = parseBackup(raw, { knownTheoremIds });
    if (!parsed.ok) {
      return {
        ok: false,
        importedCount: 0,
        warnings: [],
        error: parsed.error,
      };
    }

    const myGen = ++gen;
    nonDeltaGen += 1;
    externalNavGen += 1;
    pendingCrossTabProgress = {};
    pendingCrossTabSettings = null;

    const nextSettings = parsed.payload.settings;
    const nextProgress = parsed.payload.progress;

    writeMirroredTheme(nextSettings.theme, storageOverride);
    applyThemeToDocument(nextSettings.theme, docOverride);
    writeMirroredFontScale(nextSettings.fontScale, storageOverride);
    applyFontScaleToDocument(nextSettings.fontScale, docOverride);

    const changed = commitState({
      ...state,
      hydrated: true,
      settings: nextSettings,
      progress: nextProgress,
    });
    if (!changed) {
      notifyListeners();
    }

    sync.publish({
      type: 'state-replaced',
      settings: nextSettings,
      progress: nextProgress,
      timestamp: sanitizeNow(now()),
    });

    let persisted = false;
    try {
      persisted = await db.replaceAllState({
        settings: nextSettings,
        progress: nextProgress,
      });
    } catch {
      persisted = false;
    }

    if (!destroyed && myGen === gen && state.storageAvailable !== persisted) {
      commitState({
        ...state,
        storageAvailable: persisted,
      });
    }

    return {
      ok: true,
      importedCount: Object.keys(nextProgress).length,
      warnings: parsed.warnings,
      error: null,
    };
  };

  const subscribe = (listener: () => void): (() => void) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  };

  const destroy = (): void => {
    if (destroyed) return;
    destroyed = true;
    gen += 1;
    listeners.clear();
    sync.close();
    db.close();
  };

  return {
    getSnapshot: () => state,
    getGeneration: () => gen,
    getExternalNavGeneration: () => externalNavGen,
    subscribe,
    hydrate,
    setTheoremStatus,
    recordHintReveal,
    setCurrentTheorem,
    setTheme,
    setFontScale,
    setWakeLockPreferred,
    exportBackupJson,
    importBackupJson,
    handleCrossTabMessage,
    destroy,
  };
}

export const mathmateStore = createMathmateStore();

export function useMathmateStore<T = MathmateState>(
  selector?: (state: MathmateState) => T,
  store: MathmateStore = mathmateStore,
): T {
  const snapshot = useSyncExternalStore(
    store.subscribe,
    store.getSnapshot,
    store.getSnapshot,
  );
  return selector ? selector(snapshot) : (snapshot as unknown as T);
}
