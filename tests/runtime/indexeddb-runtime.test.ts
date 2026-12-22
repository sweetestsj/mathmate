import fs from 'node:fs';
import path from 'node:path';
import { IDBFactory } from 'fake-indexeddb';
import { JSDOM } from 'jsdom';
import { describe, expect, it } from 'vitest';
import {
  createMathmateDb,
  MATHMATE_DB_NAME,
  PROGRESS_STORE_NAME,
  SETTINGS_APP_KEY,
  SETTINGS_STORE_NAME,
} from '../../src/storage/db';
import { FONT_SCALE_STORAGE_KEY, THEME_STORAGE_KEY } from '../../src/storage/sync';

describe('real-runtime IndexedDB atomicity, migration, and index.html anti-flash startup', () => {
  it('rolls back replaceAllState atomically if a transaction write fails mid-flight', async () => {
    const idb = new IDBFactory();
    const db = createMathmateDb({ indexedDB: idb });

    // Seed valid initial state
    const seeded = await db.replaceAllState({
      settings: {
        theme: 'light',
        currentTheoremId: 'main-lv1-01',
        wakeLockPreferred: false,
        fontScale: 'standard',
      },
      progress: {
        'main-lv1-01': { status: 'solved', maxHintTier: 1, updatedAt: 100 },
        'main-lv1-02': { status: 'revisit', maxHintTier: 2, updatedAt: 200 },
      },
    });
    expect(seeded).toBe(true);
    db.close();

    // Wrap IDBFactory so the transaction aborts after progressStore.clear() + first put()
    let failOnSecondPut = true;
    const abortingFactory: IDBFactory = {
      cmp: idb.cmp.bind(idb),
      databases: idb.databases.bind(idb),
      deleteDatabase: idb.deleteDatabase.bind(idb),
      open: (name: string, version?: number) => {
        const req = idb.open(name, version);
        const origOnSuccess = req.onsuccess;
        Object.defineProperty(req, 'onsuccess', {
          configurable: true,
          set(fn) {
            req.addEventListener('success', (ev) => {
              const rawDb = req.result;
              const origTx = rawDb.transaction.bind(rawDb);
              rawDb.transaction = ((storeNames: string | string[], mode?: IDBTransactionMode) => {
                const tx = origTx(storeNames, mode);
                if (mode === 'readwrite' && failOnSecondPut) {
                  const origObjectStore = tx.objectStore.bind(tx);
                  let putCount = 0;
                  tx.objectStore = ((storeName: string) => {
                    const store = origObjectStore(storeName);
                    const origPut = store.put.bind(store);
                    store.put = ((value: unknown, key?: IDBValidKey) => {
                      putCount += 1;
                      if (putCount === 2) {
                        tx.abort();
                        throw new Error('Simulated mid-transaction disk failure');
                      }
                      return origPut(value, key);
                    }) as typeof store.put;
                    return store;
                  }) as typeof tx.objectStore;
                }
                return tx;
              }) as typeof rawDb.transaction;
              fn?.call(req, ev);
            });
          },
          get() {
            return origOnSuccess;
          },
        });
        return req;
      },
    };

    const failingDb = createMathmateDb({ indexedDB: abortingFactory });
    const ok = await failingDb.replaceAllState({
      settings: {
        theme: 'dark',
        currentTheoremId: 'main-lv1-03',
        wakeLockPreferred: true,
        fontScale: 'large',
      },
      progress: {
        'main-lv1-03': { status: 'with-hints', maxHintTier: 3, updatedAt: 999 },
      },
    });
    expect(ok).toBe(false);
    failingDb.close();

    // Verify original data was completely rolled back and preserved atomically
    failOnSecondPut = false;
    const verifyDb = createMathmateDb({ indexedDB: idb });
    const afterRollback = await verifyDb.loadAll();
    expect(afterRollback.available).toBe(true);
    expect(afterRollback.settings).toEqual({
      theme: 'light',
      currentTheoremId: 'main-lv1-01',
      wakeLockPreferred: false,
      fontScale: 'standard',
    });
    expect(afterRollback.progress).toEqual({
      'main-lv1-01': { status: 'solved', maxHintTier: 1, updatedAt: 100 },
      'main-lv1-02': { status: 'revisit', maxHintTier: 2, updatedAt: 200 },
    });
    verifyDb.close();
  });

  it('migrates legacy persisted records and supports schema version upgrades cleanly', async () => {
    const idb = new IDBFactory();

    // Manually seed raw legacy records into v1 stores
    await new Promise<void>((resolve, reject) => {
      const req = idb.open(MATHMATE_DB_NAME, 1);
      req.onupgradeneeded = () => {
        const rawDb = req.result;
        rawDb.createObjectStore(PROGRESS_STORE_NAME, { keyPath: 'theoremId' });
        rawDb.createObjectStore(SETTINGS_STORE_NAME);
      };
      req.onsuccess = () => {
        const rawDb = req.result;
        const tx = rawDb.transaction([PROGRESS_STORE_NAME, SETTINGS_STORE_NAME], 'readwrite');
        tx.objectStore(PROGRESS_STORE_NAME).put({
          theoremId: 'main-lv1-01',
          status: 'revisit',
          hintTier: 2,
        });
        tx.objectStore(PROGRESS_STORE_NAME).put({
          theoremId: 'corrupt-item',
          status: 'not-a-valid-status',
        });
        tx.objectStore(SETTINGS_STORE_NAME).put(
          { darkMode: true, currentTheoremId: 'main-lv1-01' },
          SETTINGS_APP_KEY,
        );
        tx.oncomplete = () => {
          rawDb.close();
          resolve();
        };
        tx.onerror = () => reject(tx.error);
      };
      req.onerror = () => reject(req.error);
    });

    const upgradedCalls: Array<{ oldVersion: number; newVersion: number }> = [];
    const db = createMathmateDb({
      indexedDB: idb,
      version: 2,
      onUpgrade: (_rawDb, _tx, oldVersion, newVersion) => {
        upgradedCalls.push({ oldVersion, newVersion });
      },
    });

    const loaded = await db.loadAll();
    expect(upgradedCalls).toEqual([{ oldVersion: 1, newVersion: 2 }]);
    expect(loaded.settings).toEqual({
      theme: 'dark',
      currentTheoremId: 'main-lv1-01',
      wakeLockPreferred: false,
      fontScale: 'standard',
    });
    expect(loaded.progress).toEqual({
      'main-lv1-01': { status: 'revisit', maxHintTier: 2, updatedAt: 0 },
    });
    db.close();
  });

  it('executes the real index.html pre-paint anti-flash script cleanly across all theme scenarios', () => {
    const htmlPath = path.resolve(process.cwd(), 'index.html');
    // Strip external module script so JSDOM only evaluates the inline <head> anti-flash script
    const rawHtml = fs
      .readFileSync(htmlPath, 'utf8')
      .replace(/<script\s+type="module"[^>]*><\/script>/g, '');

    const runHeadScript = (opts: {
      storedTheme?: string | null;
      storedFontScale?: string | null;
      throwOnStorage?: boolean;
      prefersDark: boolean;
    }) => {
      const dom = new JSDOM(rawHtml, {
        runScripts: 'dangerously',
        url: 'https://mathmate.local/',
        beforeParse(win) {
          Object.defineProperty(win, 'localStorage', {
            configurable: true,
            value: {
              getItem: (key: string) => {
                if (opts.throwOnStorage) throw new Error('SecurityError');
                if (key === THEME_STORAGE_KEY) return opts.storedTheme ?? null;
                if (key === FONT_SCALE_STORAGE_KEY) return opts.storedFontScale ?? null;
                return null;
              },
              setItem: () => {},
            },
          });
          Object.defineProperty(win, 'matchMedia', {
            configurable: true,
            value: (query: string) => ({
              matches: query === '(prefers-color-scheme: dark)' ? opts.prefersDark : false,
              media: query,
              addEventListener: () => {},
              removeEventListener: () => {},
            }),
          });
        },
      });
      const root = dom.window.document.documentElement;
      const metaColor = dom.window.document
        .querySelector('meta[name="theme-color"]')
        ?.getAttribute('content');
      const result = {
        datasetTheme: root.dataset.theme,
        datasetFontScale: root.dataset.fontScale,
        hasDarkClass: root.classList.contains('dark'),
        metaColor,
      };
      dom.window.close();
      return result;
    };

    // 1. Explicit stored 'dark' overrides light OS preference; stored 'large' fontScale applied
    expect(
      runHeadScript({ storedTheme: 'dark', storedFontScale: 'large', prefersDark: false }),
    ).toEqual({
      datasetTheme: 'dark',
      datasetFontScale: 'large',
      hasDarkClass: true,
      metaColor: '#191714',
    });

    // 2. Explicit stored 'light' overrides dark OS preference; stored 'compact' fontScale applied
    expect(
      runHeadScript({ storedTheme: 'light', storedFontScale: 'compact', prefersDark: true }),
    ).toEqual({
      datasetTheme: 'light',
      datasetFontScale: 'compact',
      hasDarkClass: false,
      metaColor: '#FBF8F1',
    });

    // 3. Unset localStorage falls back to prefers-color-scheme: dark and 'standard' fontScale
    expect(runHeadScript({ storedTheme: null, prefersDark: true })).toEqual({
      datasetTheme: 'dark',
      datasetFontScale: 'standard',
      hasDarkClass: true,
      metaColor: '#191714',
    });

    // 4. Invalid stored fontScale fails closed to 'standard'
    expect(
      runHeadScript({ storedTheme: 'light', storedFontScale: 'huge', prefersDark: false }),
    ).toEqual({
      datasetTheme: 'light',
      datasetFontScale: 'standard',
      hasDarkClass: false,
      metaColor: '#FBF8F1',
    });

    // 5. Throwing localStorage fails closed without throwing and uses OS / 'standard' fallback
    expect(runHeadScript({ throwOnStorage: true, prefersDark: false })).toEqual({
      datasetTheme: 'light',
      datasetFontScale: 'standard',
      hasDarkClass: false,
      metaColor: '#FBF8F1',
    });

    // 6. All curated themes apply exact data-theme, .dark class (dark family only), and meta theme-color
    expect(runHeadScript({ storedTheme: 'blackboard', prefersDark: false })).toEqual({
      datasetTheme: 'blackboard',
      datasetFontScale: 'standard',
      hasDarkClass: true,
      metaColor: '#14211C',
    });
    expect(runHeadScript({ storedTheme: 'midnight', prefersDark: false })).toEqual({
      datasetTheme: 'midnight',
      datasetFontScale: 'standard',
      hasDarkClass: true,
      metaColor: '#11151E',
    });
    expect(runHeadScript({ storedTheme: 'sepia', prefersDark: true })).toEqual({
      datasetTheme: 'sepia',
      datasetFontScale: 'standard',
      hasDarkClass: false,
      metaColor: '#F2E8D5',
    });
    expect(runHeadScript({ storedTheme: 'chalk', prefersDark: true })).toEqual({
      datasetTheme: 'chalk',
      datasetFontScale: 'standard',
      hasDarkClass: false,
      metaColor: '#FAFBFD',
    });

    // 7. Unknown and prototype-polluting theme keys fail closed to OS preference
    for (const badTheme of ['neon', '__proto__', 'constructor', 'toString']) {
      expect(runHeadScript({ storedTheme: badTheme, prefersDark: true })).toEqual({
        datasetTheme: 'dark',
        datasetFontScale: 'standard',
        hasDarkClass: true,
        metaColor: '#191714',
      });
      expect(runHeadScript({ storedTheme: badTheme, prefersDark: false })).toEqual({
        datasetTheme: 'light',
        datasetFontScale: 'standard',
        hasDarkClass: false,
        metaColor: '#FBF8F1',
      });
    }
  });

  it('aborts upgrade transaction and preserves existing data when onUpgrade throws', async () => {
    const idb = new IDBFactory();

    const v1Db = createMathmateDb({ indexedDB: idb, version: 1 });
    await v1Db.putProgress('main-lv1-01', { status: 'solved', maxHintTier: 1, updatedAt: 100 });
    v1Db.close();

    const failingUpgradeDb = createMathmateDb({
      indexedDB: idb,
      version: 2,
      onUpgrade: (rawDb) => {
        rawDb.createObjectStore('partial-temp-store');
        throw new Error('Simulated migration failure');
      },
    });

    const failedLoad = await failingUpgradeDb.loadAll();
    expect(failedLoad.available).toBe(false);
    failingUpgradeDb.close();

    // Opening at version 1 succeeds cleanly without partial store or bumped version
    const verifyV1 = createMathmateDb({ indexedDB: idb, version: 1 });
    const reloaded = await verifyV1.loadAll();
    expect(reloaded.available).toBe(true);
    expect(reloaded.progress['main-lv1-01']).toEqual({
      status: 'solved',
      maxHintTier: 1,
      updatedAt: 100,
    });
    verifyV1.close();
  });
});
