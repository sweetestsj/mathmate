import { describe, expect, it, vi } from 'vitest';
import { JSDOM } from 'jsdom';
import { createElement, act } from 'react';
import { createRoot } from 'react-dom/client';
import { DEFAULT_APP_SETTINGS, type AppSettings, type ProgressMap } from '../../src/core/types';
import { createMathmateStore, useMathmateStore } from '../../src/state/store';
import type { LoadedDatabaseState, MathmateDatabase } from '../../src/storage/db';
import type { SyncMessage, SyncTransport } from '../../src/storage/sync';

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (err: unknown) => void;
}

function createDeferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (err: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function createMemoryStorage(): {
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => void;
  snapshot: () => Record<string, string>;
} {
  const map = new Map<string, string>();
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => {
      map.set(key, value);
    },
    snapshot: () => Object.fromEntries(map.entries()),
  };
}

function createMockSync(tabId = 'tab-self'): {
  transport: SyncTransport;
  published: Array<Omit<SyncMessage, 'tabId' | 'timestamp'> & { timestamp?: number }>;
} {
  const published: Array<Omit<SyncMessage, 'tabId' | 'timestamp'> & { timestamp?: number }> = [];
  return {
    published,
    transport: {
      tabId,
      publish: (msg) => {
        published.push(msg);
      },
      close: () => {},
    },
  };
}

function createMockDb(overrides: Partial<MathmateDatabase> = {}): MathmateDatabase {
  return {
    loadAll: vi.fn(async (): Promise<LoadedDatabaseState> => ({
      available: true,
      settings: { ...DEFAULT_APP_SETTINGS },
      progress: {},
    })),
    getProgress: vi.fn(async () => null),
    putProgress: vi.fn(async () => true),
    getSettings: vi.fn(async () => ({ ...DEFAULT_APP_SETTINGS })),
    putSettings: vi.fn(async () => true),
    replaceAllState: vi.fn(async () => true),
    clearAll: vi.fn(async () => true),
    close: vi.fn(),
    ...overrides,
  };
}

describe('mathmateStore concurrency and state machine', () => {
  it('prevents slow hydration from overwriting newer user status, theme, theorem, and wakeLock actions', async () => {
    const loadDeferred = createDeferred<LoadedDatabaseState>();
    const db = createMockDb({
      loadAll: vi.fn(() => loadDeferred.promise),
    });
    const storage = createMemoryStorage();
    const { transport } = createMockSync();

    let tick = 100;
    const store = createMathmateStore({
      db,
      sync: transport,
      storage,
      document: null,
      now: () => ++tick,
    });

    expect(store.getSnapshot().hydrated).toBe(false);

    // Start slow hydrate (gen = 1)
    const hydratePromise = store.hydrate();

    // User acts immediately before hydration finishes (0 ms optimistic updates)
    await store.setTheoremStatus('main-lv1-01', 'solved');
    await store.setTheme('dark');
    await store.setFontScale('large');
    await store.setCurrentTheorem('main-lv1-03');
    await store.setWakeLockPreferred(true);

    expect(store.getSnapshot().progress['main-lv1-01']?.status).toBe('solved');
    expect(store.getSnapshot().settings).toEqual({
      theme: 'dark',
      currentTheoremId: 'main-lv1-03',
      wakeLockPreferred: true,
      fontScale: 'large',
    });

    // Now stale hydration finally resolves with older DB values
    loadDeferred.resolve({
      available: true,
      settings: {
        theme: 'light',
        currentTheoremId: 'main-lv1-01',
        wakeLockPreferred: false,
        fontScale: 'compact',
      },
      progress: {
        'main-lv1-01': { status: 'revisit', maxHintTier: 1, updatedAt: 50 },
        'main-lv1-02': { status: 'with-hints', maxHintTier: 2, updatedAt: 50 },
      },
    });

    await hydratePromise;

    // Newer user state MUST remain untouched while hydrated resolves to true
    const finalState = store.getSnapshot();
    expect(finalState.hydrated).toBe(true);
    expect(finalState.progress['main-lv1-01']?.status).toBe('solved');
    expect(finalState.progress['main-lv1-02']).toBeUndefined();
    expect(finalState.settings).toEqual({
      theme: 'dark',
      currentTheoremId: 'main-lv1-03',
      wakeLockPreferred: true,
      fontScale: 'large',
    });
    expect(storage.getItem('mathmate:theme')).toBe('dark');
    expect(storage.getItem('mathmate:fontScale')).toBe('large');
  });

  it('prevents slow hydration from overwriting a newer importBackupJson', async () => {
    const loadDeferred = createDeferred<LoadedDatabaseState>();
    const db = createMockDb({
      loadAll: vi.fn(() => loadDeferred.promise),
    });
    const { transport } = createMockSync();
    const store = createMathmateStore({ db, sync: transport, storage: createMemoryStorage(), document: null });

    const hydratePromise = store.hydrate();

    const backupJson = JSON.stringify({
      version: 1,
      exportedAt: 9000,
      settings: { theme: 'dark', currentTheoremId: 'main-lv1-02', wakeLockPreferred: true },
      progress: {
        'main-lv1-02': { status: 'solved', maxHintTier: 3, updatedAt: 9000 },
      },
    });

    const importRes = await store.importBackupJson(backupJson);
    expect(importRes).toEqual({
      ok: true,
      importedCount: 1,
      warnings: [],
      error: null,
    });

    const listener = vi.fn();
    store.subscribe(listener);

    loadDeferred.resolve({
      available: true,
      settings: { ...DEFAULT_APP_SETTINGS },
      progress: { 'main-lv1-01': { status: 'revisit', maxHintTier: 1, updatedAt: 10 } },
    });
    await hydratePromise;

    // Zero extra notifications because imported state already set hydrated: true
    expect(listener).not.toHaveBeenCalled();
    expect(store.getSnapshot().progress).toEqual({
      'main-lv1-02': { status: 'solved', maxHintTier: 3, updatedAt: 9000 },
    });
    expect(store.getSnapshot().settings.theme).toBe('dark');
  });

  it('guards out-of-order persistence resolutions across rapid clicks and cache-hit fast paths', async () => {
    const putD1 = createDeferred<boolean>();
    const putD2 = createDeferred<boolean>();
    const putSettingsD = createDeferred<boolean>();

    const db = createMockDb({
      putProgress: vi
        .fn()
        .mockImplementationOnce(() => putD1.promise)
        .mockImplementationOnce(() => putD2.promise),
      putSettings: vi.fn(() => putSettingsD.promise),
    });

    const store = createMathmateStore({
      db,
      sync: createMockSync().transport,
      storage: createMemoryStorage(),
      document: null,
      now: () => 500,
    });

    await store.hydrate();
    expect(db.loadAll).toHaveBeenCalledTimes(1);

    // Rapid sequential clicks: first click fails asynchronously later, second succeeds immediately
    const p1 = store.setTheoremStatus('main-lv1-01', 'revisit');
    const p2 = store.setTheoremStatus('main-lv1-01', 'solved');

    expect(store.getSnapshot().progress['main-lv1-01']?.status).toBe('solved');

    putD2.resolve(true);
    await p2;
    putD1.resolve(false); // older failed write resolves last
    await p1;

    expect(store.getSnapshot().progress['main-lv1-01']?.status).toBe('solved');
    expect(store.getSnapshot().storageAvailable).toBe(true);

    // Cache-hit hydrate fast path increments gen++ and invalidates stale pending settings write
    const prevGen = store.getGeneration();
    const themePromise = store.setTheme('dark');
    const cachedHydrate = await store.hydrate();

    expect(cachedHydrate.settings.theme).toBe('dark');
    expect(db.loadAll).toHaveBeenCalledTimes(1); // no extra DB call on cache hit
    expect(store.getGeneration()).toBeGreaterThan(prevGen + 1);

    putSettingsD.resolve(false);
    await themePromise;
    // Superseded failed write cannot flip storageAvailable to false
    expect(store.getSnapshot().storageAvailable).toBe(true);

    // Force hydrate re-reads DB
    await store.hydrate({ force: true });
    expect(db.loadAll).toHaveBeenCalledTimes(2);
  });

  it('enforces monotonic hint tiers and idempotent listener notifications', async () => {
    const db = createMockDb();
    const { transport, published } = createMockSync();
    const store = createMathmateStore({
      db,
      sync: transport,
      storage: createMemoryStorage(),
      document: null,
      now: () => 1000,
    });

    await store.hydrate();

    const listener = vi.fn();
    store.subscribe(listener);

    // Idempotent no-ops emit 0 notifications
    await store.setTheme('light');
    await store.setWakeLockPreferred(false);
    await store.setCurrentTheorem(null);
    await store.setTheoremStatus('main-lv1-01', 'unseen');
    await store.recordHintReveal('main-lv1-01', 0);
    expect(listener).not.toHaveBeenCalled();
    expect(published).toHaveLength(0);

    // Monotonic hint reveal 0 -> 2 -> 1 (1 is ignored)
    await store.recordHintReveal('main-lv1-01', 2);
    expect(store.getSnapshot().progress['main-lv1-01']?.maxHintTier).toBe(2);
    expect(listener).toHaveBeenCalledTimes(1);

    await store.recordHintReveal('main-lv1-01', 1);
    await store.recordHintReveal('main-lv1-01', 2);
    expect(store.getSnapshot().progress['main-lv1-01']?.maxHintTier).toBe(2);
    expect(listener).toHaveBeenCalledTimes(1);

    // Repeated status / theorem / wakeLock / duplicate cross-tab message emit 0 extra notifications
    await store.setTheoremStatus('main-lv1-01', 'solved');
    await store.setTheoremStatus('main-lv1-01', 'solved');
    expect(listener).toHaveBeenCalledTimes(2);

    await store.setCurrentTheorem('main-lv1-01');
    await store.setCurrentTheorem('main-lv1-01');
    expect(listener).toHaveBeenCalledTimes(3);

    const dupCrossTab: SyncMessage = {
      type: 'progress-updated',
      tabId: 'other-tab',
      timestamp: 1000,
      theoremId: 'main-lv1-01',
      record: { status: 'solved', maxHintTier: 2, updatedAt: 1000 },
    };
    store.handleCrossTabMessage(dupCrossTab);
    expect(listener).toHaveBeenCalledTimes(3);
  });

  it('fails closed on corrupt backup imports and exports valid backup JSON', async () => {
    const db = createMockDb();
    const store = createMathmateStore({
      db,
      sync: createMockSync().transport,
      storage: createMemoryStorage(),
      document: null,
      now: () => 2222,
    });

    await store.hydrate();
    await store.setTheoremStatus('main-lv1-01', 'solved');

    const bad1 = await store.importBackupJson('{broken json');
    expect(bad1.ok).toBe(false);
    expect(bad1.importedCount).toBe(0);
    expect(bad1.error).toBeTruthy();

    const bad2 = await store.importBackupJson({ version: 99, progress: {} });
    expect(bad2.ok).toBe(false);

    expect(db.replaceAllState).not.toHaveBeenCalled();
    expect(store.getSnapshot().progress['main-lv1-01']?.status).toBe('solved');

    const exported = store.exportBackupJson();
    const parsed = JSON.parse(exported) as {
      version: number;
      exportedAt: number;
      settings: AppSettings;
      progress: ProgressMap;
    };
    expect(parsed.version).toBe(1);
    expect(parsed.exportedAt).toBe(2222);
    expect(parsed.progress['main-lv1-01']).toEqual({
      status: 'solved',
      maxHintTier: 0,
      updatedAt: 2222,
    });
  });

  it('works cleanly with React useMathmateStore (useSyncExternalStore)', async () => {
    const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>');
    const prevWin = globalThis.window;
    const prevDoc = globalThis.document;
    const prevActEnv = (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT;
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
    globalThis.window = dom.window as unknown as Window & typeof globalThis;
    globalThis.document = dom.window.document;

    try {
      const store = createMathmateStore({
        db: createMockDb(),
        sync: createMockSync().transport,
        storage: createMemoryStorage(),
        document: dom.window.document,
        now: () => 300,
      });

      function TestWidget() {
        const state = useMathmateStore(undefined, store);
        return createElement(
          'div',
          { 'data-testid': 'widget' },
          `${state.hydrated}:${state.settings.theme}:${state.progress['main-lv1-01']?.status ?? 'unseen'}`,
        );
      }

      const container = dom.window.document.getElementById('root')!;
      const root = createRoot(container);

      await act(async () => {
        root.render(createElement(TestWidget));
      });
      expect(container.textContent).toBe('false:light:unseen');

      await act(async () => {
        await store.hydrate();
        await store.setTheme('dark');
        await store.setTheoremStatus('main-lv1-01', 'solved');
      });
      expect(container.textContent).toBe('true:dark:solved');

      await act(async () => {
        root.unmount();
      });
      store.destroy();
    } finally {
      (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = prevActEnv;
      globalThis.window = prevWin;
      globalThis.document = prevDoc;
      dom.window.close();
    }
  });

  it('preserves pre-paint dark theme on reload when DB has progress but no persisted settings', async () => {
    const db = createMockDb({
      loadAll: vi.fn(async (): Promise<LoadedDatabaseState> => ({
        available: true,
        hasPersistedSettings: false,
        settings: { ...DEFAULT_APP_SETTINGS, theme: 'light' },
        progress: {
          'main-lv1-01': { status: 'solved', maxHintTier: 0, updatedAt: 100 },
        },
      })),
    });

    const storage = createMemoryStorage();
    storage.setItem('mathmate:theme', 'dark');

    const dom = new JSDOM('<!doctype html><html data-theme="dark" class="dark"><head><meta name="theme-color" content="#191714"></head><body></body></html>');
    try {
      const store = createMathmateStore({
        db,
        sync: createMockSync().transport,
        storage,
        document: dom.window.document,
      });

      const hydrated = await store.hydrate();
      expect(hydrated.settings.theme).toBe('dark');
      expect(storage.getItem('mathmate:theme')).toBe('dark');
      expect(dom.window.document.documentElement.dataset.theme).toBe('dark');
      expect(dom.window.document.documentElement.classList.contains('dark')).toBe(true);
      store.destroy();
    } finally {
      dom.window.close();
    }
  });

  it('merges pre-hydration cross-tab deltas without wiping loaded IndexedDB state', async () => {
    const loadDeferred = createDeferred<LoadedDatabaseState>();
    const db = createMockDb({
      loadAll: vi.fn(() => loadDeferred.promise),
    });

    const store = createMathmateStore({
      db,
      sync: createMockSync().transport,
      storage: createMemoryStorage(),
      document: null,
    });

    const hydratePromise = store.hydrate();

    // Cross-tab updates arrive while db.loadAll() is still pending
    store.handleCrossTabMessage({
      type: 'progress-updated',
      tabId: 'tab-b',
      timestamp: 500,
      theoremId: 'main-lv1-03',
      record: { status: 'solved', maxHintTier: 0, updatedAt: 500 },
    });
    store.handleCrossTabMessage({
      type: 'progress-updated',
      tabId: 'tab-b',
      timestamp: 500,
      theoremId: 'main-lv1-01',
      record: { status: 'revisit', maxHintTier: 2, updatedAt: 500 },
    });
    // Older cross-tab timestamp than DB (50 < 100) should NOT overwrite newer DB record
    store.handleCrossTabMessage({
      type: 'progress-updated',
      tabId: 'tab-b',
      timestamp: 50,
      theoremId: 'main-lv1-02',
      record: { status: 'solved', maxHintTier: 0, updatedAt: 50 },
    });

    loadDeferred.resolve({
      available: true,
      hasPersistedSettings: true,
      settings: {
        theme: 'dark',
        currentTheoremId: 'main-lv1-01',
        wakeLockPreferred: true,
        fontScale: 'compact',
      },
      progress: {
        'main-lv1-01': { status: 'solved', maxHintTier: 1, updatedAt: 100 },
        'main-lv1-02': { status: 'revisit', maxHintTier: 1, updatedAt: 100 },
      },
    });

    const result = await hydratePromise;
    expect(result.hydrated).toBe(true);
    expect(result.settings).toEqual({
      theme: 'dark',
      currentTheoremId: 'main-lv1-01',
      wakeLockPreferred: true,
      fontScale: 'compact',
    });
    expect(result.progress).toEqual({
      'main-lv1-01': { status: 'revisit', maxHintTier: 2, updatedAt: 500 },
      'main-lv1-02': { status: 'revisit', maxHintTier: 1, updatedAt: 100 },
      'main-lv1-03': { status: 'solved', maxHintTier: 0, updatedAt: 500 },
    });
    store.destroy();
  });

  it('does not increment generation counter on true no-op setter calls', async () => {
    const putSettingsD = createDeferred<boolean>();
    const db = createMockDb({
      putSettings: vi.fn(() => putSettingsD.promise),
    });

    const store = createMathmateStore({
      db,
      sync: createMockSync().transport,
      storage: createMemoryStorage(),
      document: null,
    });

    await store.hydrate();
    const genAfterHydrate = store.getGeneration();

    // True no-ops must not bump gen
    await store.setTheme('light');
    await store.setWakeLockPreferred(false);
    await store.setCurrentTheorem(null);
    await store.setTheoremStatus('main-lv1-01', 'unseen');
    await store.recordHintReveal('main-lv1-01', 0);
    expect(store.getGeneration()).toBe(genAfterHydrate);

    // Calling a no-op while a real mutation is persisting must not cancel its persistence handling
    const themePromise = store.setTheme('dark');
    const genDuringWrite = store.getGeneration();
    await store.setTheme('dark'); // no-op
    expect(store.getGeneration()).toBe(genDuringWrite);

    putSettingsD.resolve(false);
    await themePromise;
    expect(store.getSnapshot().storageAvailable).toBe(false);
    store.destroy();
  });

  it('tracks externalNavGen for cross-tab navigation changes and state replacements only', async () => {
    const store = createMathmateStore({
      db: createMockDb(),
      sync: createMockSync('tab-a').transport,
      storage: createMemoryStorage(),
      document: null,
      now: () => 500,
    });
    await store.hydrate();
    expect(store.getExternalNavGeneration?.()).toBe(0);

    // Local navigation and theme updates do not increment externalNavGen
    await store.setCurrentTheorem('main-lv1-10');
    await store.setTheme('dark');
    expect(store.getExternalNavGeneration?.()).toBe(0);

    // Cross-tab theme/progress updates with same currentTheoremId do not increment externalNavGen
    store.handleCrossTabMessage({
      tabId: 'tab-b',
      type: 'settings-updated',
      settings: { theme: 'light', currentTheoremId: 'main-lv1-10', wakeLockPreferred: false },
      timestamp: 501,
    });
    store.handleCrossTabMessage({
      tabId: 'tab-b',
      type: 'progress-updated',
      theoremId: 'main-lv1-01',
      record: { status: 'solved', maxHintTier: 0, updatedAt: 502 },
      timestamp: 502,
    });
    expect(store.getExternalNavGeneration?.()).toBe(0);

    // Cross-tab navigation to another theorem increments externalNavGen
    store.handleCrossTabMessage({
      tabId: 'tab-b',
      type: 'settings-updated',
      settings: { theme: 'light', currentTheoremId: 'main-lv1-16', wakeLockPreferred: false },
      timestamp: 503,
    });
    expect(store.getExternalNavGeneration?.()).toBe(1);

    // Cross-tab state-replaced increments externalNavGen even if currentTheoremId matches
    store.handleCrossTabMessage({
      tabId: 'tab-b',
      type: 'state-replaced',
      settings: { theme: 'light', currentTheoremId: 'main-lv1-16', wakeLockPreferred: false },
      progress: {},
      timestamp: 504,
    });
    expect(store.getExternalNavGeneration?.()).toBe(2);

    // Identical state-replaced still increments externalNavGen and notifies subscribers
    let notified = 0;
    const unsub = store.subscribe(() => {
      notified += 1;
    });
    store.handleCrossTabMessage({
      tabId: 'tab-b',
      type: 'state-replaced',
      settings: { theme: 'light', currentTheoremId: 'main-lv1-16', wakeLockPreferred: false },
      progress: {},
      timestamp: 505,
    });
    unsub();
    expect(store.getExternalNavGeneration?.()).toBe(3);
    expect(notified).toBe(1);

    // Local backup import increments externalNavGen
    const res = await store.importBackupJson(
      JSON.stringify({
        version: 1,
        exportedAt: 506,
        settings: { theme: 'light', currentTheoremId: 'main-lv1-02', wakeLockPreferred: false },
        progress: {},
      }),
    );
    expect(res.ok).toBe(true);
    expect(store.getExternalNavGeneration?.()).toBe(4);
    store.destroy();
  });

  it('handles setFontScale optimistically with gen++ guards, no-op stability, invalid input rejection, and pre-paint preservation', async () => {
    const putDeferred1 = createDeferred<boolean>();
    const putDeferred2 = createDeferred<boolean>();
    const db = createMockDb({
      loadAll: vi.fn(async (): Promise<LoadedDatabaseState> => ({
        available: true,
        hasPersistedSettings: false,
        settings: { ...DEFAULT_APP_SETTINGS, fontScale: 'standard' },
        progress: {
          'main-lv1-01': { status: 'solved', maxHintTier: 0, updatedAt: 100 },
        },
      })),
      putSettings: vi
        .fn()
        .mockImplementationOnce(() => putDeferred1.promise)
        .mockImplementationOnce(() => putDeferred2.promise),
    });
    const storage = createMemoryStorage();
    storage.setItem('mathmate:fontScale', 'large');
    const dom = new JSDOM('<!doctype html><html data-font-scale="large"><body></body></html>');
    const { transport, published } = createMockSync('tab-a');

    try {
      const store = createMathmateStore({
        db,
        sync: transport,
        storage,
        document: dom.window.document,
        now: () => 900,
      });

      // Pre-hydration snapshot mirrors localStorage/document hint
      expect(store.getSnapshot().settings.fontScale).toBe('large');

      // Hydrate without persisted DB settings preserves pre-paint 'large' fontScale
      const hydrated = await store.hydrate();
      expect(hydrated.settings.fontScale).toBe('large');
      expect(storage.getItem('mathmate:fontScale')).toBe('large');
      expect(dom.window.document.documentElement.dataset.fontScale).toBe('large');

      const listener = vi.fn();
      store.subscribe(listener);
      const genAfterHydrate = store.getGeneration();

      // True no-op and invalid inputs emit 0 notifications, 0 broadcasts, and keep gen stable
      await store.setFontScale('large');
      await store.setFontScale('enormous' as never);
      expect(listener).not.toHaveBeenCalled();
      expect(published).toHaveLength(0);
      expect(store.getGeneration()).toBe(genAfterHydrate);
      expect(db.putSettings).not.toHaveBeenCalled();

      // Out-of-order writes: first ('compact') fails late after second ('standard') succeeds
      const p1 = store.setFontScale('compact');
      expect(store.getSnapshot().settings.fontScale).toBe('compact');
      expect(dom.window.document.documentElement.dataset.fontScale).toBe('compact');
      expect(storage.getItem('mathmate:fontScale')).toBe('compact');

      const p2 = store.setFontScale('standard');
      expect(store.getSnapshot().settings.fontScale).toBe('standard');
      expect(dom.window.document.documentElement.dataset.fontScale).toBe('standard');
      expect(storage.getItem('mathmate:fontScale')).toBe('standard');
      expect(published).toHaveLength(2);
      expect(store.getExternalNavGeneration?.()).toBe(0);

      putDeferred2.resolve(true);
      await p2;
      putDeferred1.resolve(false); // stale failure must not clobber storageAvailable
      await p1;

      expect(store.getSnapshot().storageAvailable).toBe(true);
      expect(store.getSnapshot().settings.fontScale).toBe('standard');

      // Cross-tab settings-updated updates fontScale, DOM, and mirror without bumping externalNavGen
      store.handleCrossTabMessage({
        tabId: 'tab-b',
        type: 'settings-updated',
        timestamp: 901,
        settings: {
          theme: 'light',
          currentTheoremId: null,
          wakeLockPreferred: false,
          fontScale: 'large',
        },
      });
      expect(store.getSnapshot().settings.fontScale).toBe('large');
      expect(dom.window.document.documentElement.dataset.fontScale).toBe('large');
      expect(storage.getItem('mathmate:fontScale')).toBe('large');
      expect(store.getExternalNavGeneration?.()).toBe(0);

      store.destroy();
    } finally {
      dom.window.close();
    }
  });

  it('handles curated themes with gen++ race safety, meta theme-color updates, invalid rejection, and pre-paint preservation', async () => {
    const putDeferred1 = createDeferred<boolean>();
    const putDeferred2 = createDeferred<boolean>();
    const db = createMockDb({
      loadAll: vi.fn(async (): Promise<LoadedDatabaseState> => ({
        available: true,
        hasPersistedSettings: false,
        settings: { ...DEFAULT_APP_SETTINGS, theme: 'light' },
        progress: {
          'main-lv1-01': { status: 'solved', maxHintTier: 0, updatedAt: 100 },
        },
      })),
      putSettings: vi
        .fn()
        .mockImplementationOnce(() => putDeferred1.promise)
        .mockImplementationOnce(() => putDeferred2.promise),
    });
    const storage = createMemoryStorage();
    storage.setItem('mathmate:theme', 'blackboard');
    const dom = new JSDOM(
      '<!doctype html><html data-theme="blackboard" class="dark"><head><meta name="theme-color" content="#14211C"></head><body></body></html>',
    );
    const { transport, published } = createMockSync('tab-a');

    try {
      const store = createMathmateStore({
        db,
        sync: transport,
        storage,
        document: dom.window.document,
        now: () => 950,
      });

      // Pre-hydration snapshot mirrors 'blackboard'
      expect(store.getSnapshot().settings.theme).toBe('blackboard');

      // Hydrate without persisted DB settings preserves pre-paint 'blackboard'
      const hydrated = await store.hydrate();
      expect(hydrated.settings.theme).toBe('blackboard');
      expect(storage.getItem('mathmate:theme')).toBe('blackboard');
      expect(dom.window.document.documentElement.dataset.theme).toBe('blackboard');
      expect(dom.window.document.documentElement.classList.contains('dark')).toBe(true);
      expect(
        dom.window.document.querySelector('meta[name="theme-color"]')?.getAttribute('content'),
      ).toBe('#14211C');

      const listener = vi.fn();
      store.subscribe(listener);
      const genAfterHydrate = store.getGeneration();

      // True no-op and invalid inputs emit 0 notifications, 0 broadcasts, and keep gen stable
      await store.setTheme('blackboard');
      await store.setTheme('neon' as never);
      await store.setTheme('__proto__' as never);
      expect(listener).not.toHaveBeenCalled();
      expect(published).toHaveLength(0);
      expect(store.getGeneration()).toBe(genAfterHydrate);
      expect(db.putSettings).not.toHaveBeenCalled();

      // Rapid switches: 'sepia' fails late after 'midnight' succeeds
      const p1 = store.setTheme('sepia');
      expect(store.getSnapshot().settings.theme).toBe('sepia');
      expect(dom.window.document.documentElement.dataset.theme).toBe('sepia');
      expect(dom.window.document.documentElement.classList.contains('dark')).toBe(false);
      expect(
        dom.window.document.querySelector('meta[name="theme-color"]')?.getAttribute('content'),
      ).toBe('#F2E8D5');
      expect(storage.getItem('mathmate:theme')).toBe('sepia');

      const p2 = store.setTheme('midnight');
      expect(store.getSnapshot().settings.theme).toBe('midnight');
      expect(dom.window.document.documentElement.dataset.theme).toBe('midnight');
      expect(dom.window.document.documentElement.classList.contains('dark')).toBe(true);
      expect(
        dom.window.document.querySelector('meta[name="theme-color"]')?.getAttribute('content'),
      ).toBe('#11151E');
      expect(storage.getItem('mathmate:theme')).toBe('midnight');
      expect(store.getGeneration()).toBe(genAfterHydrate + 2);
      expect(store.getExternalNavGeneration?.()).toBe(0);

      putDeferred2.resolve(true);
      await p2;
      putDeferred1.resolve(false); // stale failure must not flip storageAvailable
      await p1;
      expect(store.getSnapshot().storageAvailable).toBe(true);

      // Cross-tab settings-updated updates theme, .dark, meta theme-color, and mirror without bumping externalNavGen
      store.handleCrossTabMessage({
        tabId: 'tab-b',
        type: 'settings-updated',
        timestamp: 951,
        settings: {
          theme: 'chalk',
          currentTheoremId: null,
          wakeLockPreferred: false,
          fontScale: 'standard',
        },
      });
      expect(store.getSnapshot().settings.theme).toBe('chalk');
      expect(dom.window.document.documentElement.dataset.theme).toBe('chalk');
      expect(dom.window.document.documentElement.classList.contains('dark')).toBe(false);
      expect(
        dom.window.document.querySelector('meta[name="theme-color"]')?.getAttribute('content'),
      ).toBe('#FAFBFD');
      expect(storage.getItem('mathmate:theme')).toBe('chalk');
      expect(store.getExternalNavGeneration?.()).toBe(0);

      store.destroy();
    } finally {
      dom.window.close();
    }
  });
});
