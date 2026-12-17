import {
  isForbiddenObjectKey,
  sanitizeAppSettings,
  sanitizeProgressEntry,
  sanitizeProgressMap,
} from '../core/backup';
import {
  DEFAULT_APP_SETTINGS,
  type AppSettings,
  type ProgressMap,
  type ProgressRecord,
} from '../core/types';

export const MATHMATE_DB_NAME = 'mathmate-db';
export const MATHMATE_DB_VERSION = 1;
export const PROGRESS_STORE_NAME = 'progress';
export const SETTINGS_STORE_NAME = 'settings';
export const SETTINGS_APP_KEY = 'app';

export interface StoredProgressRecord extends ProgressRecord {
  theoremId: string;
}

export interface LoadedDatabaseState {
  available: boolean;
  hasPersistedSettings?: boolean;
  settings: AppSettings;
  progress: ProgressMap;
}

export type SchemaMigrationHandler = (
  db: IDBDatabase,
  tx: IDBTransaction | null,
  oldVersion: number,
  newVersion: number,
) => void;

export interface MathmateDbOptions {
  dbName?: string;
  version?: number;
  indexedDB?: IDBFactory | null;
  onUpgrade?: SchemaMigrationHandler;
}

export interface MathmateDatabase {
  loadAll(): Promise<LoadedDatabaseState>;
  getProgress(theoremId: string): Promise<ProgressRecord | null>;
  putProgress(theoremId: string, record: ProgressRecord): Promise<boolean>;
  getSettings(): Promise<AppSettings>;
  putSettings(settings: AppSettings): Promise<boolean>;
  replaceAllState(state: { settings: AppSettings; progress: ProgressMap }): Promise<boolean>;
  clearAll(): Promise<boolean>;
  close(): void;
}

function resolveIdbFactory(override?: IDBFactory | null): IDBFactory | null {
  if (override !== undefined) {
    return override;
  }
  try {
    return typeof globalThis !== 'undefined' && 'indexedDB' in globalThis
      ? (globalThis.indexedDB ?? null)
      : null;
  } catch {
    return null;
  }
}

export function runDefaultSchemaMigrations(
  db: IDBDatabase,
  _tx: IDBTransaction | null,
  oldVersion: number,
  _newVersion: number,
): void {
  if (oldVersion < 1) {
    if (!db.objectStoreNames.contains(PROGRESS_STORE_NAME)) {
      db.createObjectStore(PROGRESS_STORE_NAME, { keyPath: 'theoremId' });
    }
    if (!db.objectStoreNames.contains(SETTINGS_STORE_NAME)) {
      db.createObjectStore(SETTINGS_STORE_NAME);
    }
  }
}

export function createMathmateDb(options: MathmateDbOptions = {}): MathmateDatabase {
  const dbName = options.dbName ?? MATHMATE_DB_NAME;
  const dbVersion = options.version ?? MATHMATE_DB_VERSION;

  let dbInstance: IDBDatabase | null = null;
  let openPromise: Promise<IDBDatabase | null> | null = null;
  let closedByCaller = false;

  const openDatabase = async (): Promise<IDBDatabase | null> => {
    if (closedByCaller) {
      closedByCaller = false;
    }
    if (dbInstance) {
      return dbInstance;
    }
    if (openPromise) {
      return openPromise;
    }

    const factory = resolveIdbFactory(options.indexedDB);
    if (!factory || typeof factory.open !== 'function') {
      return null;
    }

    openPromise = new Promise<IDBDatabase | null>((resolve) => {
      let settled = false;
      const finish = (db: IDBDatabase | null): void => {
        if (!settled) {
          settled = true;
          if (!db) {
            openPromise = null;
          }
          resolve(db);
        }
      };

      try {
        const request = factory.open(dbName, dbVersion);

        request.onupgradeneeded = (event) => {
          const tx = request.transaction;
          try {
            const db = request.result;
            const oldVer = event.oldVersion ?? 0;
            const newVer = event.newVersion ?? dbVersion;
            runDefaultSchemaMigrations(db, tx, oldVer, newVer);
            options.onUpgrade?.(db, tx, oldVer, newVer);
          } catch {
            try {
              tx?.abort();
            } catch {
              // Ignore if upgrade transaction is already inactive or aborted
            }
          }
        };

        request.onsuccess = () => {
          const db = request.result;
          if (closedByCaller) {
            try {
              db.close();
            } catch {
              // ignore
            }
            finish(null);
            return;
          }

          db.onversionchange = () => {
            try {
              db.close();
            } catch {
              // ignore
            }
            if (dbInstance === db) {
              dbInstance = null;
              openPromise = null;
            }
          };

          db.onclose = () => {
            if (dbInstance === db) {
              dbInstance = null;
              openPromise = null;
            }
          };

          dbInstance = db;
          finish(db);
        };

        request.onerror = () => {
          finish(null);
        };

        request.onblocked = () => {
          finish(null);
        };
      } catch {
        finish(null);
      }
    });

    return openPromise;
  };

  const loadAll = async (): Promise<LoadedDatabaseState> => {
    const db = await openDatabase();
    if (!db) {
      return {
        available: false,
        settings: { ...DEFAULT_APP_SETTINGS },
        progress: {},
      };
    }

    return new Promise<LoadedDatabaseState>((resolve) => {
      let settled = false;
      const finish = (state: LoadedDatabaseState): void => {
        if (!settled) {
          settled = true;
          resolve(state);
        }
      };

      try {
        const tx = db.transaction([PROGRESS_STORE_NAME, SETTINGS_STORE_NAME], 'readonly');
        const progressStore = tx.objectStore(PROGRESS_STORE_NAME);
        const settingsStore = tx.objectStore(SETTINGS_STORE_NAME);

        let rawProgressList: unknown[] = [];
        let rawSettings: unknown = undefined;

        const progressReq = progressStore.getAll();
        progressReq.onsuccess = () => {
          if (Array.isArray(progressReq.result)) {
            rawProgressList = progressReq.result;
          }
        };

        const settingsReq = settingsStore.get(SETTINGS_APP_KEY);
        settingsReq.onsuccess = () => {
          rawSettings = settingsReq.result;
        };

        tx.oncomplete = () => {
          const progressMapInput: Record<string, unknown> = {};
          for (const item of rawProgressList) {
            if (!item || typeof item !== 'object') continue;
            const id = (item as Partial<StoredProgressRecord>).theoremId;
            if (typeof id === 'string') {
              const trimmed = id.trim();
              if (trimmed && !isForbiddenObjectKey(trimmed)) {
                progressMapInput[trimmed] = item;
              }
            }
          }

          finish({
            available: true,
            hasPersistedSettings: rawSettings !== undefined && rawSettings !== null,
            settings: sanitizeAppSettings(rawSettings),
            progress: sanitizeProgressMap(progressMapInput),
          });
        };

        tx.onerror = () => {
          finish({
            available: false,
            settings: { ...DEFAULT_APP_SETTINGS },
            progress: {},
          });
        };

        tx.onabort = () => {
          finish({
            available: false,
            settings: { ...DEFAULT_APP_SETTINGS },
            progress: {},
          });
        };
      } catch {
        finish({
          available: false,
          settings: { ...DEFAULT_APP_SETTINGS },
          progress: {},
        });
      }
    });
  };

  const getProgress = async (theoremId: string): Promise<ProgressRecord | null> => {
    const trimmed = typeof theoremId === 'string' ? theoremId.trim() : '';
    if (!trimmed || isForbiddenObjectKey(trimmed)) {
      return null;
    }

    const db = await openDatabase();
    if (!db) return null;

    return new Promise<ProgressRecord | null>((resolve) => {
      let settled = false;
      const finish = (record: ProgressRecord | null): void => {
        if (!settled) {
          settled = true;
          resolve(record);
        }
      };

      try {
        const tx = db.transaction([PROGRESS_STORE_NAME], 'readonly');
        const store = tx.objectStore(PROGRESS_STORE_NAME);
        const req = store.get(trimmed);
        let rawResult: unknown = undefined;

        req.onsuccess = () => {
          rawResult = req.result;
        };

        tx.oncomplete = () => {
          if (rawResult === undefined) {
            finish(null);
            return;
          }
          finish(sanitizeProgressEntry(trimmed, rawResult));
        };

        tx.onerror = () => finish(null);
        tx.onabort = () => finish(null);
      } catch {
        finish(null);
      }
    });
  };

  const putProgress = async (theoremId: string, record: ProgressRecord): Promise<boolean> => {
    const trimmed = typeof theoremId === 'string' ? theoremId.trim() : '';
    if (!trimmed || isForbiddenObjectKey(trimmed)) {
      return false;
    }

    const sanitized = sanitizeProgressEntry(trimmed, record);
    if (!sanitized) {
      return false;
    }

    const db = await openDatabase();
    if (!db) return false;

    return new Promise<boolean>((resolve) => {
      let settled = false;
      const finish = (ok: boolean): void => {
        if (!settled) {
          settled = true;
          resolve(ok);
        }
      };

      try {
        const tx = db.transaction([PROGRESS_STORE_NAME], 'readwrite');
        const store = tx.objectStore(PROGRESS_STORE_NAME);
        const stored: StoredProgressRecord = {
          theoremId: trimmed,
          ...sanitized,
        };

        tx.oncomplete = () => finish(true);
        tx.onerror = () => finish(false);
        tx.onabort = () => finish(false);

        store.put(stored);
      } catch {
        finish(false);
      }
    });
  };

  const getSettings = async (): Promise<AppSettings> => {
    const db = await openDatabase();
    if (!db) return { ...DEFAULT_APP_SETTINGS };

    return new Promise<AppSettings>((resolve) => {
      let settled = false;
      const finish = (settings: AppSettings): void => {
        if (!settled) {
          settled = true;
          resolve(settings);
        }
      };

      try {
        const tx = db.transaction([SETTINGS_STORE_NAME], 'readonly');
        const store = tx.objectStore(SETTINGS_STORE_NAME);
        const req = store.get(SETTINGS_APP_KEY);
        let rawResult: unknown = undefined;

        req.onsuccess = () => {
          rawResult = req.result;
        };

        tx.oncomplete = () => finish(sanitizeAppSettings(rawResult));
        tx.onerror = () => finish({ ...DEFAULT_APP_SETTINGS });
        tx.onabort = () => finish({ ...DEFAULT_APP_SETTINGS });
      } catch {
        finish({ ...DEFAULT_APP_SETTINGS });
      }
    });
  };

  const putSettings = async (settings: AppSettings): Promise<boolean> => {
    const sanitized = sanitizeAppSettings(settings);
    const db = await openDatabase();
    if (!db) return false;

    return new Promise<boolean>((resolve) => {
      let settled = false;
      const finish = (ok: boolean): void => {
        if (!settled) {
          settled = true;
          resolve(ok);
        }
      };

      try {
        const tx = db.transaction([SETTINGS_STORE_NAME], 'readwrite');
        const store = tx.objectStore(SETTINGS_STORE_NAME);

        tx.oncomplete = () => finish(true);
        tx.onerror = () => finish(false);
        tx.onabort = () => finish(false);

        store.put(sanitized, SETTINGS_APP_KEY);
      } catch {
        finish(false);
      }
    });
  };

  const replaceAllState = async (state: {
    settings: AppSettings;
    progress: ProgressMap;
  }): Promise<boolean> => {
    const sanitizedSettings = sanitizeAppSettings(state?.settings);
    const sanitizedProgress = sanitizeProgressMap(state?.progress);

    const db = await openDatabase();
    if (!db) return false;

    return new Promise<boolean>((resolve) => {
      let settled = false;
      const finish = (ok: boolean): void => {
        if (!settled) {
          settled = true;
          resolve(ok);
        }
      };

      try {
        const tx = db.transaction([PROGRESS_STORE_NAME, SETTINGS_STORE_NAME], 'readwrite');
        const progressStore = tx.objectStore(PROGRESS_STORE_NAME);
        const settingsStore = tx.objectStore(SETTINGS_STORE_NAME);

        tx.oncomplete = () => finish(true);
        tx.onerror = () => finish(false);
        tx.onabort = () => finish(false);

        progressStore.clear();
        for (const [theoremId, record] of Object.entries(sanitizedProgress)) {
          const stored: StoredProgressRecord = {
            theoremId,
            ...record,
          };
          progressStore.put(stored);
        }
        settingsStore.put(sanitizedSettings, SETTINGS_APP_KEY);
      } catch {
        finish(false);
      }
    });
  };

  const clearAll = async (): Promise<boolean> => {
    const db = await openDatabase();
    if (!db) return false;

    return new Promise<boolean>((resolve) => {
      let settled = false;
      const finish = (ok: boolean): void => {
        if (!settled) {
          settled = true;
          resolve(ok);
        }
      };

      try {
        const tx = db.transaction([PROGRESS_STORE_NAME, SETTINGS_STORE_NAME], 'readwrite');
        tx.oncomplete = () => finish(true);
        tx.onerror = () => finish(false);
        tx.onabort = () => finish(false);

        tx.objectStore(PROGRESS_STORE_NAME).clear();
        tx.objectStore(SETTINGS_STORE_NAME).clear();
      } catch {
        finish(false);
      }
    });
  };

  const close = (): void => {
    closedByCaller = true;
    openPromise = null;
    if (dbInstance) {
      try {
        dbInstance.close();
      } catch {
        // ignore
      }
      dbInstance = null;
    }
  };

  return {
    loadAll,
    getProgress,
    putProgress,
    getSettings,
    putSettings,
    replaceAllState,
    clearAll,
    close,
  };
}

export const mathmateDb = createMathmateDb();
