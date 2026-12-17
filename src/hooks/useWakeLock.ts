import { useEffect, useRef, useState } from 'react';

export interface WakeLockSentinelLike {
  readonly released: boolean;
  release(): Promise<void>;
  addEventListener(type: 'release', listener: () => void): void;
  removeEventListener(type: 'release', listener: () => void): void;
}

export interface WakeLockNavigatorLike {
  request(type: 'screen'): Promise<WakeLockSentinelLike>;
}

export interface WakeLockDocumentLike {
  readonly visibilityState: DocumentVisibilityState | string;
  addEventListener(type: 'visibilitychange', listener: () => void): void;
  removeEventListener(type: 'visibilitychange', listener: () => void): void;
}

export interface WakeLockState {
  supported: boolean;
  active: boolean;
  error: string | null;
}

export interface WakeLockControllerOptions {
  wakeLock?: WakeLockNavigatorLike | null;
  document?: WakeLockDocumentLike | null;
  onChange?: (state: WakeLockState) => void;
}

export interface WakeLockController {
  getState(): WakeLockState;
  getGeneration(): number;
  setEnabled(enabled: boolean): Promise<void>;
  destroy(): void;
}

function resolveWakeLockApi(override?: WakeLockNavigatorLike | null): WakeLockNavigatorLike | null {
  if (override !== undefined) return override;
  try {
    if (
      typeof navigator !== 'undefined' &&
      'wakeLock' in navigator &&
      navigator.wakeLock &&
      typeof navigator.wakeLock.request === 'function'
    ) {
      return navigator.wakeLock as unknown as WakeLockNavigatorLike;
    }
  } catch {
    return null;
  }
  return null;
}

function resolveDocumentApi(override?: WakeLockDocumentLike | null): WakeLockDocumentLike | null {
  if (override !== undefined) return override;
  try {
    return typeof document !== 'undefined' ? (document as WakeLockDocumentLike) : null;
  } catch {
    return null;
  }
}

function areWakeLockStatesEqual(a: WakeLockState, b: WakeLockState): boolean {
  return a.supported === b.supported && a.active === b.active && a.error === b.error;
}

export function createWakeLockController(
  options: WakeLockControllerOptions = {},
): WakeLockController {
  const wakeLock = resolveWakeLockApi(options.wakeLock);
  const doc = resolveDocumentApi(options.document);
  const supported = Boolean(wakeLock && typeof wakeLock.request === 'function');

  let state: WakeLockState = {
    supported,
    active: false,
    error: null,
  };

  let enabled = false;
  let destroyed = false;
  let gen = 0;
  let sentinel: WakeLockSentinelLike | null = null;
  let releaseHandler: (() => void) | null = null;
  let visibilityAttached = false;

  const updateState = (next: WakeLockState): void => {
    if (destroyed || areWakeLockStatesEqual(state, next)) return;
    state = next;
    options.onChange?.(state);
  };

  const detachReleaseListener = (): void => {
    if (sentinel && releaseHandler) {
      try {
        sentinel.removeEventListener('release', releaseHandler);
      } catch {
        // ignore
      }
    }
    releaseHandler = null;
  };

  const releaseCurrentSentinel = async (): Promise<void> => {
    const current = sentinel;
    if (!current) return;
    detachReleaseListener();
    sentinel = null;
    try {
      if (!current.released) {
        await current.release();
      }
    } catch {
      // Ignore browser release errors
    }
  };

  const attachReleaseListener = (target: WakeLockSentinelLike): void => {
    detachReleaseListener();
    const handler = (): void => {
      if (sentinel !== target) return;
      detachReleaseListener();
      sentinel = null;
      updateState({ supported, active: false, error: null });
    };
    releaseHandler = handler;
    try {
      target.addEventListener('release', handler);
    } catch {
      // ignore
    }
  };

  const acquire = async (expectedGen: number): Promise<void> => {
    if (destroyed || !enabled || expectedGen !== gen) return;
    if (!supported || !wakeLock) {
      updateState({ supported: false, active: false, error: null });
      return;
    }

    if (sentinel && !sentinel.released) {
      updateState({ supported: true, active: true, error: null });
      return;
    }

    if (doc && doc.visibilityState === 'hidden') {
      return;
    }

    try {
      const acquired = await wakeLock.request('screen');
      if (destroyed || !enabled || expectedGen !== gen) {
        try {
          await acquired?.release?.();
        } catch {
          // ignore
        }
        return;
      }

      if (sentinel && sentinel !== acquired) {
        await releaseCurrentSentinel();
      }

      sentinel = acquired;
      attachReleaseListener(acquired);
      updateState({
        supported: true,
        active: !acquired.released,
        error: null,
      });
    } catch (err) {
      if (destroyed || !enabled || expectedGen !== gen) return;
      const message = err instanceof Error ? err.message : 'Unable to keep screen awake';
      sentinel = null;
      updateState({
        supported: true,
        active: false,
        error: message,
      });
    }
  };

  const onVisibilityChange = (): void => {
    if (destroyed || !enabled || !doc) return;
    if (doc.visibilityState === 'visible' && (!sentinel || sentinel.released)) {
      const myGen = ++gen;
      void acquire(myGen);
    }
  };

  const ensureVisibilityListener = (): void => {
    if (visibilityAttached || !doc) return;
    try {
      doc.addEventListener('visibilitychange', onVisibilityChange);
      visibilityAttached = true;
    } catch {
      visibilityAttached = false;
    }
  };

  const removeVisibilityListener = (): void => {
    if (!visibilityAttached || !doc) return;
    try {
      doc.removeEventListener('visibilitychange', onVisibilityChange);
    } catch {
      // ignore
    }
    visibilityAttached = false;
  };

  const setEnabled = async (nextEnabled: boolean): Promise<void> => {
    if (destroyed) return;
    const normalized = Boolean(nextEnabled);
    if (normalized === enabled) return;

    enabled = normalized;
    const myGen = ++gen;

    if (!normalized) {
      removeVisibilityListener();
      updateState({ supported, active: false, error: null });
      await releaseCurrentSentinel();
      return;
    }

    ensureVisibilityListener();
    await acquire(myGen);
  };

  const destroy = (): void => {
    if (destroyed) return;
    destroyed = true;
    enabled = false;
    gen += 1;
    removeVisibilityListener();
    void releaseCurrentSentinel();
  };

  return {
    getState: () => state,
    getGeneration: () => gen,
    setEnabled,
    destroy,
  };
}

export function useWakeLock(enabled: boolean): WakeLockState {
  const controllerRef = useRef<WakeLockController | null>(null);
  const enabledRef = useRef(enabled);
  enabledRef.current = enabled;

  const [state, setState] = useState<WakeLockState>(() => {
    const supported = Boolean(resolveWakeLockApi());
    return { supported, active: false, error: null };
  });

  useEffect(() => {
    const controller = createWakeLockController({
      onChange: (next) => {
        setState((prev) => (areWakeLockStatesEqual(prev, next) ? prev : next));
      },
    });
    controllerRef.current = controller;
    setState((prev) => {
      const init = controller.getState();
      return areWakeLockStatesEqual(prev, init) ? prev : init;
    });
    if (enabledRef.current) {
      void controller.setEnabled(true);
    }

    return () => {
      controller.destroy();
      if (controllerRef.current === controller) {
        controllerRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    const controller = controllerRef.current;
    if (!controller) return;
    void controller.setEnabled(enabled);
  }, [enabled]);

  return state;
}
