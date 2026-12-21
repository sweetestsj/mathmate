import { useEffect, useRef } from 'react';
import {
  areHistoryStatesEquivalent,
  createHistoryState,
  parseHistoryState,
  type MathmateHistoryState,
} from '../core/history';

const MAX_SHADOW_STACK = 200;

export interface HistoryApiLike {
  readonly state: unknown;
  pushState(data: unknown, unused: string, url?: string | URL | null): void;
  replaceState(data: unknown, unused: string, url?: string | URL | null): void;
  back(): void;
  go(delta?: number): void;
}

export interface HistoryWindowLike {
  readonly history?: HistoryApiLike | null;
  addEventListener(type: 'popstate', listener: (event: PopStateEvent) => void): void;
  removeEventListener(type: 'popstate', listener: (event: PopStateEvent) => void): void;
}

export interface AppHistoryControllerOptions {
  window?: HistoryWindowLike | null;
  history?: HistoryApiLike | null;
  onRestore?: (state: MathmateHistoryState) => void;
}

export interface AppHistoryController {
  syncInitial(state: MathmateHistoryState): void;
  pushState(state: MathmateHistoryState): void;
  replaceState(state: MathmateHistoryState): void;
  popToState(state: MathmateHistoryState, maxBackSteps?: number): void;
  replaceFromDrawer(state: MathmateHistoryState): void;
  handlePopState(rawState: unknown): void;
  getCurrentState(): MathmateHistoryState | null;
  getGeneration(): number;
  destroy(): void;
}

interface PendingTraversal {
  readonly gen: number;
  readonly expectedState: MathmateHistoryState;
  readonly targetCursor: number;
}

function resolveWindowApi(override?: HistoryWindowLike | null): HistoryWindowLike | null {
  if (override !== undefined) return override;
  try {
    return typeof window !== 'undefined' ? window : null;
  } catch {
    return null;
  }
}

function resolveHistoryApi(
  win: HistoryWindowLike | null,
  override?: HistoryApiLike | null,
): HistoryApiLike | null {
  if (override !== undefined) return override;
  try {
    return win?.history ?? null;
  } catch {
    return null;
  }
}

function readCurrentHistoryState(historyApi: HistoryApiLike | null): MathmateHistoryState | null {
  if (!historyApi) return null;
  try {
    return parseHistoryState(historyApi.state);
  } catch {
    return null;
  }
}

function safeReplaceState(historyApi: HistoryApiLike | null, state: MathmateHistoryState): void {
  if (!historyApi || typeof historyApi.replaceState !== 'function') return;
  try {
    historyApi.replaceState(state, '');
  } catch {
    // Restricted or unavailable History API — fail closed gracefully
  }
}

function safePushState(historyApi: HistoryApiLike | null, state: MathmateHistoryState): void {
  if (!historyApi || typeof historyApi.pushState !== 'function') return;
  try {
    historyApi.pushState(state, '');
  } catch {
    // Restricted or unavailable History API — fail closed gracefully
  }
}

function findMatchingStackIndex(
  stack: readonly MathmateHistoryState[],
  cursor: number,
  target: MathmateHistoryState,
): number {
  if (stack.length === 0) return -1;
  if (cursor - 1 >= 0 && areHistoryStatesEquivalent(stack[cursor - 1] ?? null, target)) {
    return cursor - 1;
  }
  if (cursor + 1 < stack.length && areHistoryStatesEquivalent(stack[cursor + 1] ?? null, target)) {
    return cursor + 1;
  }
  for (let offset = 2; offset < stack.length; offset += 1) {
    const backIdx = cursor - offset;
    if (backIdx >= 0 && areHistoryStatesEquivalent(stack[backIdx] ?? null, target)) {
      return backIdx;
    }
    const fwdIdx = cursor + offset;
    if (fwdIdx < stack.length && areHistoryStatesEquivalent(stack[fwdIdx] ?? null, target)) {
      return fwdIdx;
    }
  }
  if (cursor >= 0 && cursor < stack.length && areHistoryStatesEquivalent(stack[cursor] ?? null, target)) {
    return cursor;
  }
  return -1;
}

/**
 * Race-safe browser History controller keeping React navigation state synchronized
 * with session history without ever mutating the URL pathname (preserving SW scope).
 */
export function createAppHistoryController(
  options: AppHistoryControllerOptions = {},
): AppHistoryController {
  const win = resolveWindowApi(options.window);
  const historyApi = resolveHistoryApi(win, options.history);

  let initialized = false;
  let destroyed = false;
  let navGen = 0;
  let shadowStack: MathmateHistoryState[] = [];
  let cursor = -1;
  let pendingTraversals: PendingTraversal[] = [];

  const getCurrentState = (): MathmateHistoryState | null => {
    if (cursor < 0 || cursor >= shadowStack.length) return null;
    return shadowStack[cursor] ?? null;
  };

  const syncInitial = (state: MathmateHistoryState): void => {
    if (destroyed || initialized) return;
    initialized = true;
    navGen += 1;
    pendingTraversals = [];

    const normalized = createHistoryState(state);
    const existing = readCurrentHistoryState(historyApi);
    if (!areHistoryStatesEquivalent(existing, normalized)) {
      safeReplaceState(historyApi, normalized);
    }
    shadowStack = [normalized];
    cursor = 0;
  };

  const ensureInitializedFromBrowser = (fallback: MathmateHistoryState): void => {
    if (initialized) return;
    initialized = true;
    const existing = readCurrentHistoryState(historyApi) ?? fallback;
    shadowStack = [existing];
    cursor = 0;
  };

  const replaceState = (state: MathmateHistoryState): void => {
    if (destroyed) return;
    const normalized = createHistoryState(state);
    const current = getCurrentState();
    const existing = readCurrentHistoryState(historyApi);

    if (
      initialized &&
      areHistoryStatesEquivalent(current, normalized) &&
      (!historyApi || areHistoryStatesEquivalent(existing, normalized))
    ) {
      return;
    }

    navGen += 1;
    pendingTraversals = [];
    initialized = true;

    if (shadowStack.length === 0 || cursor < 0) {
      shadowStack = [normalized];
      cursor = 0;
    } else {
      shadowStack[cursor] = normalized;
    }

    safeReplaceState(historyApi, normalized);
  };

  const pushState = (state: MathmateHistoryState): void => {
    if (destroyed) return;
    const normalized = createHistoryState(state);
    ensureInitializedFromBrowser(normalized);

    const current = getCurrentState();
    if (areHistoryStatesEquivalent(current, normalized)) {
      return;
    }

    navGen += 1;
    pendingTraversals = [];

    shadowStack = shadowStack.slice(0, cursor + 1);
    shadowStack.push(normalized);
    if (shadowStack.length > MAX_SHADOW_STACK) {
      shadowStack.shift();
    }
    cursor = shadowStack.length - 1;

    safePushState(historyApi, normalized);
  };

  const popToState = (state: MathmateHistoryState, maxBackSteps = 1): void => {
    if (destroyed) return;
    const normalized = createHistoryState(state);
    const current = getCurrentState();
    if (initialized && areHistoryStatesEquivalent(current, normalized)) {
      return;
    }

    const boundedMax = Number.isInteger(maxBackSteps) && maxBackSteps > 0 ? maxBackSteps : 1;
    if (initialized && historyApi && cursor > 0) {
      const searchFloor = Math.max(0, cursor - boundedMax);
      for (let idx = cursor - 1; idx >= searchFloor; idx -= 1) {
        if (!areHistoryStatesEquivalent(shadowStack[idx] ?? null, normalized)) {
          continue;
        }
        const delta = cursor - idx;
        try {
          if (delta === 1) {
            if (typeof historyApi.back !== 'function') break;
            historyApi.back();
          } else {
            if (typeof historyApi.go !== 'function') break;
            historyApi.go(-delta);
          }
          const myGen = ++navGen;
          cursor = idx;
          pendingTraversals.push({
            gen: myGen,
            expectedState: normalized,
            targetCursor: idx,
          });
          return;
        } catch {
          break;
        }
      }
    }

    replaceState(normalized);
  };

  const replaceFromDrawer = (state: MathmateHistoryState): void => {
    if (destroyed) return;
    const normalized = createHistoryState(state);
    const current = getCurrentState();
    const browserTop = readCurrentHistoryState(historyApi);
    const drawerIsTop = Boolean(current?.drawerOpen || browserTop?.drawerOpen);

    if (drawerIsTop) {
      if (
        initialized &&
        cursor > 0 &&
        areHistoryStatesEquivalent(shadowStack[cursor - 1] ?? null, normalized)
      ) {
        popToState(normalized, 1);
        return;
      }
      replaceState(normalized);
      return;
    }

    pushState(normalized);
  };

  const handlePopState = (rawState: unknown): void => {
    if (destroyed) return;
    const parsed = parseHistoryState(rawState);
    if (!parsed) {
      return;
    }

    if (pendingTraversals.length > 0) {
      const matchIdx = pendingTraversals.findIndex((entry) =>
        areHistoryStatesEquivalent(parsed, entry.expectedState),
      );
      if (matchIdx >= 0) {
        pendingTraversals.splice(0, matchIdx + 1);
        return;
      }
      pendingTraversals = [];
    }

    navGen += 1;
    initialized = true;

    const existingIdx = findMatchingStackIndex(shadowStack, cursor, parsed);
    if (existingIdx >= 0) {
      cursor = existingIdx;
    } else {
      shadowStack = [parsed];
      cursor = 0;
    }

    options.onRestore?.(parsed);
  };

  const onPopStateEvent = (event: PopStateEvent): void => {
    handlePopState(event?.state);
  };

  if (win && typeof win.addEventListener === 'function') {
    try {
      win.addEventListener('popstate', onPopStateEvent);
    } catch {
      // Ignore in restricted environments
    }
  }

  const destroy = (): void => {
    if (destroyed) return;
    destroyed = true;
    navGen += 1;
    pendingTraversals = [];
    if (win && typeof win.removeEventListener === 'function') {
      try {
        win.removeEventListener('popstate', onPopStateEvent);
      } catch {
        // Ignore cleanup errors
      }
    }
  };

  return {
    syncInitial,
    pushState,
    replaceState,
    popToState,
    replaceFromDrawer,
    handlePopState,
    getCurrentState,
    getGeneration: () => navGen,
    destroy,
  };
}

export interface UseAppHistoryOptions {
  currentState: MathmateHistoryState | null;
  externalNavGen: number;
  onRestore: (state: MathmateHistoryState) => void;
}

export interface AppHistoryActions {
  pushState(state: MathmateHistoryState): void;
  replaceState(state: MathmateHistoryState): void;
  popToState(state: MathmateHistoryState, maxBackSteps?: number): void;
  replaceFromDrawer(state: MathmateHistoryState): void;
}

export function useAppHistory({
  currentState,
  externalNavGen,
  onRestore,
}: UseAppHistoryOptions): AppHistoryActions {
  const onRestoreRef = useRef(onRestore);
  onRestoreRef.current = onRestore;

  const controllerRef = useRef<AppHistoryController | null>(null);
  const lastExternalNavGenRef = useRef<number>(externalNavGen);

  useEffect(() => {
    const controller = createAppHistoryController({
      onRestore: (state) => {
        onRestoreRef.current(state);
      },
    });
    controllerRef.current = controller;

    return () => {
      controller.destroy();
      if (controllerRef.current === controller) {
        controllerRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    const controller = controllerRef.current;
    if (!controller || !currentState) return;

    if (controller.getCurrentState() === null) {
      lastExternalNavGenRef.current = externalNavGen;
      controller.syncInitial(currentState);
      return;
    }

    if (externalNavGen !== lastExternalNavGenRef.current) {
      lastExternalNavGenRef.current = externalNavGen;
      controller.replaceState(currentState);
    }
  }, [currentState, externalNavGen]);

  const actionsRef = useRef<AppHistoryActions | null>(null);
  if (!actionsRef.current) {
    actionsRef.current = {
      pushState: (state) => controllerRef.current?.pushState(state),
      replaceState: (state) => controllerRef.current?.replaceState(state),
      popToState: (state, maxBackSteps) => controllerRef.current?.popToState(state, maxBackSteps),
      replaceFromDrawer: (state) => controllerRef.current?.replaceFromDrawer(state),
    };
  }
  return actionsRef.current;
}
