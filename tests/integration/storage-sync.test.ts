import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';
import { createMathmateStore } from '../../src/state/store';
import { createMathmateDb } from '../../src/storage/db';
import {
  createSyncTransport,
  FONT_SCALE_STORAGE_KEY,
  SYNC_STORAGE_KEY,
  THEME_STORAGE_KEY,
  type StorageLike,
  type SyncMessage,
} from '../../src/storage/sync';

function createSharedStorage() {
  const data = new Map<string, string>();
  const storage: StorageLike = {
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => {
      data.set(k, v);
    },
  };
  return { data, storage };
}

/**
 * Deterministic in-memory BroadcastChannel implementation mirroring browser BroadcastChannel
 * semantics (delivers to all *other* channels with the same name via microtask).
 */
function createBroadcastChannelPairClass() {
  const channelsByName = new Map<string, Set<MockBroadcastChannel>>();

  class MockBroadcastChannel {
    readonly name: string;
    onmessage: ((event: MessageEvent) => void) | null = null;
    private closed = false;

    constructor(name: string) {
      this.name = name;
      let group = channelsByName.get(name);
      if (!group) {
        group = new Set();
        channelsByName.set(name, group);
      }
      group.add(this);
    }

    postMessage(data: unknown): void {
      if (this.closed) {
        throw new Error('Channel is closed');
      }
      const group = channelsByName.get(this.name);
      if (!group) return;
      const cloned = JSON.parse(JSON.stringify(data)) as unknown;
      for (const peer of group) {
        if (peer === this || peer.closed) continue;
        queueMicrotask(() => {
          if (!peer.closed && peer.onmessage) {
            peer.onmessage({ data: cloned } as MessageEvent);
          }
        });
      }
    }

    close(): void {
      this.closed = true;
      channelsByName.get(this.name)?.delete(this);
    }
  }

  return MockBroadcastChannel as unknown as typeof BroadcastChannel;
}

describe('IndexedDB storage and cross-tab sync integration', () => {
  it('persists progress and settings across DB close and reopen using fake-indexeddb', async () => {
    const idb = new IDBFactory();
    const sharedStorage = createSharedStorage();
    const MockBC = createBroadcastChannelPairClass();

    const store1 = createMathmateStore({
      db: createMathmateDb({ indexedDB: idb }),
      storage: sharedStorage.storage,
      document: null,
      createSync: (onMessage) =>
        createSyncTransport({
          BroadcastChannelCtor: MockBC,
          storage: sharedStorage.storage,
          windowTarget: null,
          onMessage,
        }),
      now: () => 5000,
    });

    await store1.hydrate();
    await store1.setTheoremStatus('main-lv1-01', 'solved');
    await store1.recordHintReveal('main-lv1-02', 3);
    await store1.setTheoremStatus('main-lv1-02', 'with-hints');
    await store1.setTheme('dark');
    await store1.setFontScale('large');
    await store1.setCurrentTheorem('main-lv1-03');
    await store1.setWakeLockPreferred(true);
    store1.destroy();

    // Reopen fresh store against the same fake-indexeddb factory
    const store2 = createMathmateStore({
      db: createMathmateDb({ indexedDB: idb }),
      storage: createSharedStorage().storage, // empty localStorage to prove IDB restores theme/state
      document: null,
      createSync: (onMessage) =>
        createSyncTransport({
          BroadcastChannelCtor: MockBC,
          storage: null,
          windowTarget: null,
          onMessage,
        }),
    });

    const loaded = await store2.hydrate();
    expect(loaded.hydrated).toBe(true);
    expect(loaded.storageAvailable).toBe(true);
    expect(loaded.settings).toEqual({
      theme: 'dark',
      currentTheoremId: 'main-lv1-03',
      wakeLockPreferred: true,
      fontScale: 'large',
    });
    expect(loaded.progress).toEqual({
      'main-lv1-01': { status: 'solved', maxHintTier: 0, updatedAt: 5000 },
      'main-lv1-02': { status: 'with-hints', maxHintTier: 3, updatedAt: 5000 },
    });
    store2.destroy();
  });

  it('replaces state atomically on backup import in fake-indexeddb', async () => {
    const idb = new IDBFactory();
    const MockBC = createBroadcastChannelPairClass();

    const store1 = createMathmateStore({
      db: createMathmateDb({ indexedDB: idb }),
      storage: createSharedStorage().storage,
      document: null,
      createSync: (onMessage) =>
        createSyncTransport({
          BroadcastChannelCtor: MockBC,
          storage: null,
          windowTarget: null,
          onMessage,
        }),
      now: () => 100,
    });

    await store1.hydrate();
    await store1.setTheoremStatus('main-lv1-01', 'solved');
    await store1.setTheoremStatus('main-lv1-02', 'revisit');

    const backup = JSON.stringify({
      version: 1,
      exportedAt: 999,
      settings: { theme: 'dark', currentTheoremId: 'main-lv1-03', wakeLockPreferred: true, fontScale: 'compact' },
      progress: {
        'main-lv1-03': { status: 'with-hints', maxHintTier: 2, updatedAt: 999 },
      },
    });

    const imported = await store1.importBackupJson(backup);
    expect(imported.ok).toBe(true);
    expect(imported.importedCount).toBe(1);
    store1.destroy();

    const store2 = createMathmateStore({
      db: createMathmateDb({ indexedDB: idb }),
      storage: createSharedStorage().storage,
      document: null,
      createSync: (onMessage) =>
        createSyncTransport({
          BroadcastChannelCtor: MockBC,
          storage: null,
          windowTarget: null,
          onMessage,
        }),
    });

    const loaded = await store2.hydrate();
    expect(Object.keys(loaded.progress)).toEqual(['main-lv1-03']);
    expect(loaded.progress['main-lv1-01']).toBeUndefined();
    expect(loaded.progress['main-lv1-03']?.status).toBe('with-hints');
    expect(loaded.settings.theme).toBe('dark');
    expect(loaded.settings.fontScale).toBe('compact');
    store2.destroy();
  });

  it('syncs live updates between two store instances over BroadcastChannel and filters self-echo', async () => {
    const idb = new IDBFactory();
    const MockBC = createBroadcastChannelPairClass();
    const storageA = createSharedStorage().storage;
    const storageB = createSharedStorage().storage;

    const tabA = createMathmateStore({
      db: createMathmateDb({ indexedDB: idb }),
      storage: storageA,
      document: null,
      createSync: (onMessage) =>
        createSyncTransport({
          tabId: 'tab-a',
          BroadcastChannelCtor: MockBC,
          storage: storageA,
          windowTarget: null,
          onMessage,
        }),
      now: () => 2000,
    });

    const tabB = createMathmateStore({
      db: createMathmateDb({ indexedDB: idb }),
      storage: storageB,
      document: null,
      createSync: (onMessage) =>
        createSyncTransport({
          tabId: 'tab-b',
          BroadcastChannelCtor: MockBC,
          storage: storageB,
          windowTarget: null,
          onMessage,
        }),
      now: () => 2000,
    });

    await tabA.hydrate();
    await tabB.hydrate();

    // Update theme, fontScale & progress in Tab A -> propagates to Tab B
    await tabA.setTheme('dark');
    await tabA.setFontScale('large');
    await tabA.setTheoremStatus('main-lv1-01', 'solved');
    await Promise.resolve();
    await Promise.resolve();

    expect(tabB.getSnapshot().settings.theme).toBe('dark');
    expect(storageB.getItem(THEME_STORAGE_KEY)).toBe('dark');
    expect(tabB.getSnapshot().settings.fontScale).toBe('large');
    expect(storageB.getItem(FONT_SCALE_STORAGE_KEY)).toBe('large');
    expect(tabB.getSnapshot().progress['main-lv1-01']?.status).toBe('solved');

    // Verify self-echo filter on transport directly
    const receivedBySelf: SyncMessage[] = [];
    const selfTransport = createSyncTransport({
      tabId: 'tab-echo-test',
      BroadcastChannelCtor: MockBC,
      storage: null,
      windowTarget: null,
      onMessage: (msg) => receivedBySelf.push(msg),
    });
    const peerChannel = new MockBC('mathmate-sync');
    peerChannel.postMessage({
      type: 'settings-updated',
      tabId: 'tab-echo-test', // same tabId must be ignored
      timestamp: 1,
      settings: { theme: 'dark', currentTheoremId: null, wakeLockPreferred: false },
    });
    await Promise.resolve();
    expect(receivedBySelf).toEqual([]);

    peerChannel.close();
    selfTransport.close();
    tabA.destroy();
    tabB.destroy();
  });

  it('falls back to localStorage storage events when BroadcastChannel is unavailable', () => {
    const shared = createSharedStorage();
    const listeners = new Set<(event: StorageEvent) => void>();
    const windowTarget = {
      addEventListener: (_type: string, fn: EventListenerOrEventListenerObject) => {
        listeners.add(fn as (event: StorageEvent) => void);
      },
      removeEventListener: (_type: string, fn: EventListenerOrEventListenerObject) => {
        listeners.delete(fn as (event: StorageEvent) => void);
      },
    } as unknown as Pick<Window, 'addEventListener' | 'removeEventListener'>;

    const receivedB: SyncMessage[] = [];
    const receivedA: SyncMessage[] = [];

    const transportA = createSyncTransport({
      tabId: 'tab-a',
      BroadcastChannelCtor: null,
      storage: shared.storage,
      windowTarget,
      onMessage: (msg) => receivedA.push(msg),
    });

    const transportB = createSyncTransport({
      tabId: 'tab-b',
      BroadcastChannelCtor: null,
      storage: shared.storage,
      windowTarget,
      onMessage: (msg) => receivedB.push(msg),
    });

    transportA.publish({
      type: 'progress-updated',
      theoremId: 'main-lv1-01',
      record: { status: 'revisit', maxHintTier: 1, updatedAt: 42 },
      timestamp: 42,
    });

    const rawEventPayload = shared.data.get(SYNC_STORAGE_KEY) ?? null;
    expect(rawEventPayload).toBeTruthy();

    for (const fn of listeners) {
      fn({ key: SYNC_STORAGE_KEY, newValue: rawEventPayload } as StorageEvent);
    }

    expect(receivedA).toEqual([]); // self-echo ignored
    expect(receivedB).toHaveLength(1);
    expect(receivedB[0]).toMatchObject({
      type: 'progress-updated',
      theoremId: 'main-lv1-01',
      record: { status: 'revisit', maxHintTier: 1, updatedAt: 42 },
    });

    transportA.close();
    transportB.close();
  });

  it('falls back gracefully when IndexedDB is unavailable or rejects', async () => {
    const unavailableDb = createMathmateDb({ indexedDB: null });
    const loadedNull = await unavailableDb.loadAll();
    expect(loadedNull.available).toBe(false);
    expect(loadedNull.progress).toEqual({});
    expect(await unavailableDb.putProgress('main-lv1-01', { status: 'solved', maxHintTier: 0, updatedAt: 1 })).toBe(false);
    expect(await unavailableDb.putSettings(DEFAULT_APP_SETTINGS)).toBe(false);
    expect(await unavailableDb.replaceAllState({ settings: DEFAULT_APP_SETTINGS, progress: {} })).toBe(false);

    const throwingFactory = {
      open: () => {
        throw new DOMException('Blocked in private mode', 'SecurityError');
      },
    } as unknown as IDBFactory;

    const store = createMathmateStore({
      db: createMathmateDb({ indexedDB: throwingFactory }),
      storage: null,
      document: null,
      createSync: () => ({ tabId: 'isolated', publish: () => {}, close: () => {} }),
      now: () => 777,
    });

    const state = await store.hydrate();
    expect(state.hydrated).toBe(true);
    expect(state.storageAvailable).toBe(false);

    // In-memory optimistic UX continues working cleanly even without IDB
    await store.setTheoremStatus('main-lv1-01', 'solved');
    expect(store.getSnapshot().progress['main-lv1-01']?.status).toBe('solved');
    store.destroy();
  });

  it('preserves OS dark-mode pre-paint theme across reload after solving a theorem without saving settings', async () => {
    const idb = new IDBFactory();
    const shared = createSharedStorage();
    const MockBC = createBroadcastChannelPairClass();

    // Visit 1: OS dark mode pre-paint set theme to 'dark' (not persisted in IDB settings)
    shared.storage.setItem(THEME_STORAGE_KEY, 'dark');
    const visit1 = createMathmateStore({
      db: createMathmateDb({ indexedDB: idb }),
      storage: shared.storage,
      document: null,
      createSync: (onMessage) =>
        createSyncTransport({
          BroadcastChannelCtor: MockBC,
          storage: shared.storage,
          windowTarget: null,
          onMessage,
        }),
      now: () => 400,
    });

    await visit1.hydrate();
    expect(visit1.getSnapshot().settings.theme).toBe('dark');
    await visit1.setTheoremStatus('main-lv1-01', 'solved');
    visit1.destroy();

    // Visit 2 reload: IDB has progress but NO persisted settings; localStorage has 'dark'
    const visit2 = createMathmateStore({
      db: createMathmateDb({ indexedDB: idb }),
      storage: shared.storage,
      document: null,
      createSync: (onMessage) =>
        createSyncTransport({
          BroadcastChannelCtor: MockBC,
          storage: shared.storage,
          windowTarget: null,
          onMessage,
        }),
    });

    const loaded = await visit2.hydrate();
    expect(loaded.settings.theme).toBe('dark');
    expect(shared.storage.getItem(THEME_STORAGE_KEY)).toBe('dark');
    expect(loaded.progress['main-lv1-01']?.status).toBe('solved');
    visit2.destroy();
  });

  it('persists and cross-tab syncs curated themes (sepia, blackboard, midnight) through fake-indexeddb', async () => {
    const idb = new IDBFactory();
    const MockBC = createBroadcastChannelPairClass();
    const storageA = createSharedStorage().storage;
    const storageB = createSharedStorage().storage;

    const tabA = createMathmateStore({
      db: createMathmateDb({ indexedDB: idb }),
      storage: storageA,
      document: null,
      createSync: (onMessage) =>
        createSyncTransport({
          tabId: 'tab-theme-a',
          BroadcastChannelCtor: MockBC,
          storage: storageA,
          windowTarget: null,
          onMessage,
        }),
      now: () => 3000,
    });

    const tabB = createMathmateStore({
      db: createMathmateDb({ indexedDB: idb }),
      storage: storageB,
      document: null,
      createSync: (onMessage) =>
        createSyncTransport({
          tabId: 'tab-theme-b',
          BroadcastChannelCtor: MockBC,
          storage: storageB,
          windowTarget: null,
          onMessage,
        }),
      now: () => 3000,
    });

    await tabA.hydrate();
    await tabB.hydrate();

    for (const nextTheme of ['sepia', 'blackboard', 'midnight'] as const) {
      await tabA.setTheme(nextTheme);
      await Promise.resolve();
      await Promise.resolve();
      expect(tabB.getSnapshot().settings.theme).toBe(nextTheme);
      expect(storageB.getItem(THEME_STORAGE_KEY)).toBe(nextTheme);
    }

    tabA.destroy();
    tabB.destroy();

    // Fresh reopen with empty localStorage proves IndexedDB persisted 'midnight'
    const reopen = createMathmateStore({
      db: createMathmateDb({ indexedDB: idb }),
      storage: createSharedStorage().storage,
      document: null,
      createSync: (onMessage) =>
        createSyncTransport({
          tabId: 'tab-theme-reopen',
          BroadcastChannelCtor: MockBC,
          storage: null,
          windowTarget: null,
          onMessage,
        }),
    });
    const loaded = await reopen.hydrate();
    expect(loaded.settings.theme).toBe('midnight');
    reopen.destroy();
  });
});

const DEFAULT_APP_SETTINGS = {
  theme: 'light' as const,
  currentTheoremId: null,
  wakeLockPreferred: false,
  fontScale: 'standard' as const,
};
