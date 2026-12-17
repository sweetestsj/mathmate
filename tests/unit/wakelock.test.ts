import { describe, expect, it, vi } from 'vitest';
import {
  createWakeLockController,
  type WakeLockDocumentLike,
  type WakeLockNavigatorLike,
  type WakeLockSentinelLike,
  type WakeLockState,
} from '../../src/hooks/useWakeLock';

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

function createMockSentinel() {
  let released = false;
  const listeners = new Set<() => void>();
  const sentinel: WakeLockSentinelLike = {
    get released() {
      return released;
    },
    release: vi.fn(async () => {
      released = true;
    }),
    addEventListener: (_type, fn) => {
      listeners.add(fn);
    },
    removeEventListener: (_type, fn) => {
      listeners.delete(fn);
    },
  };
  return {
    sentinel,
    triggerOsRelease: () => {
      released = true;
      for (const fn of [...listeners]) {
        fn();
      }
    },
  };
}

function createMockDocument(initialVisibility: DocumentVisibilityState = 'visible') {
  let visibility = initialVisibility;
  const listeners = new Set<() => void>();
  const doc: WakeLockDocumentLike = {
    get visibilityState() {
      return visibility;
    },
    addEventListener: (_type, fn) => {
      listeners.add(fn);
    },
    removeEventListener: (_type, fn) => {
      listeners.delete(fn);
    },
  };
  return {
    doc,
    listenerCount: () => listeners.size,
    setVisibility: (next: DocumentVisibilityState) => {
      visibility = next;
      for (const fn of [...listeners]) {
        fn();
      }
    },
  };
}

describe('useWakeLock controller race safety and fallbacks', () => {
  it('immediately releases stale sentinel if toggled off before request() resolves', async () => {
    const d1 = createDeferred<WakeLockSentinelLike>();
    const s1 = createMockSentinel();
    const wakeLock: WakeLockNavigatorLike = {
      request: vi.fn(() => d1.promise),
    };
    const mockDoc = createMockDocument('visible');
    const states: WakeLockState[] = [];

    const controller = createWakeLockController({
      wakeLock,
      document: mockDoc.doc,
      onChange: (next) => states.push(next),
    });

    // Enable, then immediately toggle off BEFORE request('screen') resolves
    const pEnable = controller.setEnabled(true);
    const pDisable = controller.setEnabled(false);

    d1.resolve(s1.sentinel);
    await pEnable;
    await pDisable;

    expect(s1.sentinel.release).toHaveBeenCalledTimes(1);
    expect(controller.getState()).toEqual({
      supported: true,
      active: false,
      error: null,
    });
    expect(mockDoc.listenerCount()).toBe(0);
    controller.destroy();
  });

  it('prevents older request from overwriting newer sentinel across rapid true -> false -> true', async () => {
    const d1 = createDeferred<WakeLockSentinelLike>();
    const d2 = createDeferred<WakeLockSentinelLike>();
    const s1 = createMockSentinel();
    const s2 = createMockSentinel();

    const wakeLock: WakeLockNavigatorLike = {
      request: vi
        .fn()
        .mockImplementationOnce(() => d1.promise)
        .mockImplementationOnce(() => d2.promise),
    };
    const mockDoc = createMockDocument('visible');

    const controller = createWakeLockController({
      wakeLock,
      document: mockDoc.doc,
    });

    const p1 = controller.setEnabled(true);
    const pOff = controller.setEnabled(false);
    const p2 = controller.setEnabled(true);

    // Newer sentinel resolves first
    d2.resolve(s2.sentinel);
    await p2;
    await pOff;
    expect(controller.getState().active).toBe(true);
    expect(s2.sentinel.release).not.toHaveBeenCalled();

    // Stale sentinel resolves second -> must release s1 without touching s2 or active
    d1.resolve(s1.sentinel);
    await p1;

    expect(s1.sentinel.release).toHaveBeenCalledTimes(1);
    expect(s2.sentinel.release).not.toHaveBeenCalled();
    expect(controller.getState().active).toBe(true);

    controller.destroy();
    expect(s2.sentinel.release).toHaveBeenCalledTimes(1);
    expect(mockDoc.listenerCount()).toBe(0);
  });

  it('re-acquires wake lock on visibilitychange when enabled and OS released sentinel', async () => {
    const s1 = createMockSentinel();
    const s2 = createMockSentinel();
    const wakeLock: WakeLockNavigatorLike = {
      request: vi
        .fn()
        .mockResolvedValueOnce(s1.sentinel)
        .mockResolvedValueOnce(s2.sentinel),
    };
    const mockDoc = createMockDocument('visible');

    const controller = createWakeLockController({
      wakeLock,
      document: mockDoc.doc,
    });

    await controller.setEnabled(true);
    expect(controller.getState().active).toBe(true);

    // Browser releases wake lock when tab goes hidden
    mockDoc.setVisibility('hidden');
    s1.triggerOsRelease();
    expect(controller.getState().active).toBe(false);

    // Tab returns to visible -> automatically re-acquires
    mockDoc.setVisibility('visible');
    await Promise.resolve();
    await Promise.resolve();

    expect(wakeLock.request).toHaveBeenCalledTimes(2);
    expect(controller.getState().active).toBe(true);
    controller.destroy();
  });

  it('falls back gracefully when wakeLock is unsupported or request rejects', async () => {
    const unsupported = createWakeLockController({
      wakeLock: null,
      document: createMockDocument('visible').doc,
    });
    expect(unsupported.getState()).toEqual({
      supported: false,
      active: false,
      error: null,
    });
    await expect(unsupported.setEnabled(true)).resolves.toBeUndefined();
    expect(unsupported.getState().active).toBe(false);
    unsupported.destroy();

    const denied = createWakeLockController({
      wakeLock: {
        request: vi.fn(async () => {
          throw new Error('Battery saver blocked wake lock');
        }),
      },
      document: createMockDocument('visible').doc,
    });
    await expect(denied.setEnabled(true)).resolves.toBeUndefined();
    expect(denied.getState()).toEqual({
      supported: true,
      active: false,
      error: 'Battery saver blocked wake lock',
    });
    denied.destroy();
  });
});
