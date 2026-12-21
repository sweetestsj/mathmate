import { describe, expect, it, vi } from 'vitest';
import {
  MATHMATE_HISTORY_VERSION,
  areHistoryStatesEquivalent,
  createHistoryState,
  isMathmateHistoryState,
  parseHistoryState,
  type MathmateHistoryState,
} from '../../src/core/history';
import {
  createAppHistoryController,
  type HistoryApiLike,
  type HistoryWindowLike,
} from '../../src/hooks/useAppHistory';

function createFakeHistoryEnvironment() {
  const entries: unknown[] = [null];
  let index = 0;
  const listeners = new Set<(event: PopStateEvent) => void>();

  const pushState = vi.fn((data: unknown, _unused: string, url?: string | URL | null) => {
    expect(url).toBeUndefined();
    entries.splice(index + 1);
    entries.push(structuredClone(data));
    index = entries.length - 1;
  });

  const replaceState = vi.fn((data: unknown, _unused: string, url?: string | URL | null) => {
    expect(url).toBeUndefined();
    entries[index] = structuredClone(data);
  });

  const firePopState = (state: unknown) => {
    const event = { state } as PopStateEvent;
    for (const listener of [...listeners]) {
      listener(event);
    }
  };

  const pendingTimers: Array<() => void> = [];
  const scheduleTraversal = (delta: number) => {
    const run = () => {
      const targetIdx = index + delta;
      if (targetIdx < 0 || targetIdx >= entries.length) return;
      index = targetIdx;
      firePopState(entries[index]);
    };
    pendingTimers.push(run);
  };

  const flushTraversals = () => {
    while (pendingTimers.length > 0) {
      const task = pendingTimers.shift()!;
      task();
    }
  };

  const back = vi.fn(() => {
    scheduleTraversal(-1);
  });

  const go = vi.fn((delta = 0) => {
    if (delta === 0) return;
    scheduleTraversal(delta);
  });

  const history: HistoryApiLike = {
    get state() {
      return entries[index];
    },
    pushState,
    replaceState,
    back,
    go,
  };

  const win: HistoryWindowLike = {
    history,
    addEventListener: (_type, listener) => {
      listeners.add(listener);
    },
    removeEventListener: (_type, listener) => {
      listeners.delete(listener);
    },
  };

  return {
    entries,
    getIndex: () => index,
    history,
    win,
    pushState,
    replaceState,
    back,
    go,
    firePopState,
    flushTraversals,
    listenerCount: () => listeners.size,
  };
}

describe('src/core/history', () => {
  it('creates normalized, frozen serializable history states', () => {
    const empty = createHistoryState();
    expect(empty).toEqual({
      __mathmateHistory: MATHMATE_HISTORY_VERSION,
      theoremId: null,
      drillStack: [],
      axiom: null,
      bedrocksCategory: null,
      drawerOpen: false,
    });
    expect(Object.isFrozen(empty)).toBe(true);
    expect(Object.isFrozen(empty.drillStack)).toBe(true);

    const state = createHistoryState({
      theoremId: '  main-lv1-01  ',
      drillStack: ['main-lv1-16', 'main-lv1-10', 'main-lv1-10', 'main-lv1-01', '', '__proto__', ' main-lv1-07 '],
      axiom: {
        kind: 'axiom',
        axiomId: '  axiom-even-odd  ',
        mode: 'drilldown',
      },
      bedrocksCategory: 'integers',
      drawerOpen: true,
    });
    expect(state).toEqual({
      __mathmateHistory: 1,
      theoremId: 'main-lv1-01',
      drillStack: ['main-lv1-16', 'main-lv1-10', 'main-lv1-07'],
      axiom: { kind: 'axiom', axiomId: 'axiom-even-odd', mode: 'drilldown' },
      bedrocksCategory: null,
      drawerOpen: true,
    });
    expect(Object.isFrozen(state.axiom)).toBe(true);

    // Valid bedrocks catalog state and browse-from-catalog state preserve bedrocksCategory
    const catalogState = createHistoryState({
      theoremId: 'main-lv1-01',
      bedrocksCategory: 'integers',
    });
    expect(catalogState.bedrocksCategory).toBe('integers');
    const browseFromCatalog = createHistoryState({
      theoremId: 'main-lv1-01',
      axiom: { kind: 'axiom', axiomId: 'axiom-even-odd', mode: 'browse' },
      bedrocksCategory: 'analysis',
    });
    expect(browseFromCatalog.bedrocksCategory).toBe('analysis');

    // Invalid bedrocksCategory or local-definition combination normalizes fail-closed to null
    expect(
      createHistoryState({
        theoremId: 'main-lv1-01',
        bedrocksCategory: 'bogus' as never,
      }).bedrocksCategory,
    ).toBeNull();
    expect(
      createHistoryState({
        theoremId: 'main-lv1-01',
        axiom: {
          kind: 'local-definition',
          sourceTheoremId: 'main-lv1-01',
          term: 'Term',
          body: 'Body',
        },
        bedrocksCategory: 'sets',
      }).bedrocksCategory,
    ).toBeNull();

    const withoutTheorem = createHistoryState({
      theoremId: null,
      drillStack: ['main-lv1-16'],
      axiom: {
        kind: 'local-definition',
        sourceTheoremId: 'main-lv1-08',
        term: 'Zero-Product Property',
        body: 'If $ab = 0$, then $a = 0$ or $b = 0$.',
      },
    });
    expect(withoutTheorem.drillStack).toEqual([]);
    expect(withoutTheorem.axiom).toEqual({
      kind: 'local-definition',
      sourceTheoremId: 'main-lv1-08',
      term: 'Zero-Product Property',
      body: 'If $ab = 0$, then $a = 0$ or $b = 0$.',
    });

    // Invalid axiom fields normalize fail-closed to null
    expect(
      createHistoryState({
        theoremId: 'main-lv1-01',
        axiom: { kind: 'axiom', axiomId: '__proto__', mode: 'browse' },
      }).axiom,
    ).toBeNull();
    expect(
      createHistoryState({
        theoremId: 'main-lv1-01',
        axiom: {
          kind: 'local-definition',
          sourceTheoremId: 'main-lv1-08',
          term: '   ',
          body: 'body',
        },
      }).axiom,
    ).toBeNull();

    // Non-object, null, array, and throwing Proxy inputs fail closed without throwing
    const throwingInput = new Proxy(
      {},
      {
        get() {
          throw new Error('input getter boom');
        },
      },
    );
    for (const badInput of [null, 'bad', 42, [], throwingInput]) {
      expect(() => createHistoryState(badInput as never)).not.toThrow();
      expect(createHistoryState(badInput as never)).toEqual(empty);
    }
  });

  it('parses valid MathmateHistoryState payloads strictly and returns frozen copies', () => {
    const rawTheorem = {
      __mathmateHistory: 1,
      theoremId: 'main-lv1-10',
      drillStack: ['main-lv1-16'],
      axiom: null,
      drawerOpen: false,
    };
    const parsedTheorem = parseHistoryState(rawTheorem);
    // Omitted bedrocksCategory defaults to null for backwards compatibility
    expect(parsedTheorem).toEqual({ ...rawTheorem, bedrocksCategory: null });
    expect(parsedTheorem).not.toBe(rawTheorem);
    expect(parsedTheorem?.drillStack).not.toBe(rawTheorem.drillStack);
    expect(Object.isFrozen(parsedTheorem)).toBe(true);
    expect(isMathmateHistoryState(rawTheorem)).toBe(true);

    const parsedCatalog = parseHistoryState({
      __mathmateHistory: 1,
      theoremId: 'main-lv1-01',
      drillStack: [],
      axiom: null,
      bedrocksCategory: 'all',
      drawerOpen: false,
    });
    expect(parsedCatalog?.bedrocksCategory).toBe('all');

    const parsedBrowseFromCatalog = parseHistoryState({
      __mathmateHistory: 1,
      theoremId: 'main-lv1-01',
      drillStack: [],
      axiom: { kind: 'axiom', axiomId: 'axiom-even-odd', mode: 'browse' },
      bedrocksCategory: 'integers',
      drawerOpen: false,
    });
    expect(parsedBrowseFromCatalog?.bedrocksCategory).toBe('integers');
    expect(parsedBrowseFromCatalog?.axiom).toEqual({
      kind: 'axiom',
      axiomId: 'axiom-even-odd',
      mode: 'browse',
    });

    const parsedAxiom = parseHistoryState({
      __mathmateHistory: 1,
      theoremId: 'main-lv1-01',
      drillStack: [],
      axiom: { kind: 'axiom', axiomId: 'axiom-even-odd', mode: 'browse' },
      drawerOpen: false,
    });
    expect(parsedAxiom?.bedrocksCategory).toBeNull();
    expect(parsedAxiom?.axiom).toEqual({
      kind: 'axiom',
      axiomId: 'axiom-even-odd',
      mode: 'browse',
    });

    const parsedLocal = parseHistoryState({
      __mathmateHistory: 1,
      theoremId: 'main-lv1-08',
      drillStack: [],
      axiom: {
        kind: 'local-definition',
        sourceTheoremId: 'main-lv1-08',
        term: 'Zero-Product Property',
        body: 'If $ab = 0$, then $a = 0$ or $b = 0$.',
      },
      drawerOpen: true,
    });
    expect(parsedLocal?.drawerOpen).toBe(true);
    expect(parsedLocal?.bedrocksCategory).toBeNull();
    expect(parsedLocal?.axiom).toEqual({
      kind: 'local-definition',
      sourceTheoremId: 'main-lv1-08',
      term: 'Zero-Product Property',
      body: 'If $ab = 0$, then $a = 0$ or $b = 0$.',
    });

    // Null-prototype plain objects also succeed cleanly
    const nullProto = Object.create(null) as Record<string, unknown>;
    nullProto.__mathmateHistory = 1;
    nullProto.theoremId = null;
    nullProto.drillStack = [];
    nullProto.axiom = null;
    nullProto.drawerOpen = false;
    expect(parseHistoryState(nullProto)).toEqual({
      __mathmateHistory: 1,
      theoremId: null,
      drillStack: [],
      axiom: null,
      bedrocksCategory: null,
      drawerOpen: false,
    });

    // Duplicate drillStack entries and self-references are deduplicated preserving first-seen order
    const dupStack = parseHistoryState({
      __mathmateHistory: 1,
      theoremId: 'main-lv1-01',
      drillStack: ['main-lv1-16', 'main-lv1-10', 'main-lv1-16', 'main-lv1-01', 'main-lv1-07', 'main-lv1-10'],
      axiom: null,
      drawerOpen: false,
    });
    expect(dupStack?.drillStack).toEqual(['main-lv1-16', 'main-lv1-10', 'main-lv1-07']);
  });

  it('fails closed on corrupt, untrusted, prototype-polluting, or throwing inputs without throwing', () => {
    const validBase = {
      __mathmateHistory: 1,
      theoremId: 'main-lv1-01',
      drillStack: [],
      axiom: null,
      drawerOpen: false,
    };

    const sparseStack: string[] = [];
    sparseStack[1] = 'main-lv1-16';

    const throwingGetterObj = { ...validBase };
    Object.defineProperty(throwingGetterObj, 'theoremId', {
      enumerable: true,
      get() {
        throw new Error('boom');
      },
    });

    const throwingProxy = new Proxy(
      {},
      {
        getPrototypeOf() {
          throw new Error('proxy boom');
        },
      },
    );

    const pollutedRoot = JSON.parse(
      '{"__mathmateHistory":1,"theoremId":"main-lv1-01","drillStack":[],"axiom":null,"drawerOpen":false,"__proto__":{"polluted":true}}',
    );
    const pollutedAxiom = JSON.parse(
      '{"__mathmateHistory":1,"theoremId":"main-lv1-01","drillStack":[],"axiom":{"kind":"axiom","axiomId":"axiom-even-odd","mode":"browse","constructor":"bad"},"drawerOpen":false}',
    );

    const invalidCases: unknown[] = [
      null,
      undefined,
      false,
      0,
      1,
      'string',
      [],
      new Date(),
      /regex/,
      new Map(),
      { ...validBase, __mathmateHistory: 0 },
      { ...validBase, __mathmateHistory: 2 },
      { ...validBase, __mathmateHistory: '1' },
      { theoremId: 'main-lv1-01', drillStack: [], axiom: null, drawerOpen: false },
      { ...validBase, theoremId: 123 },
      { ...validBase, theoremId: '' },
      { ...validBase, theoremId: ' main-lv1-01 ' },
      { ...validBase, theoremId: '__proto__' },
      { ...validBase, theoremId: undefined },
      { ...validBase, theoremId: null, drillStack: ['main-lv1-16'] },
      { ...validBase, drillStack: 'main-lv1-16' },
      { ...validBase, drillStack: [42] },
      { ...validBase, drillStack: [''] },
      { ...validBase, drillStack: [' main-lv1-16'] },
      { ...validBase, drillStack: ['constructor'] },
      { ...validBase, drillStack: sparseStack },
      { ...validBase, drawerOpen: 'false' },
      { ...validBase, drawerOpen: 1 },
      { ...validBase, axiom: undefined },
      { ...validBase, axiom: 'axiom-even-odd' },
      { ...validBase, axiom: [] },
      { ...validBase, axiom: { kind: 'unknown' } },
      { ...validBase, axiom: { kind: 'axiom', axiomId: 'axiom-even-odd', mode: 'invalid' } },
      { ...validBase, axiom: { kind: 'axiom', axiomId: '', mode: 'browse' } },
      { ...validBase, axiom: { kind: 'axiom', axiomId: 'prototype', mode: 'drilldown' } },
      {
        ...validBase,
        axiom: { kind: 'local-definition', sourceTheoremId: 'main-lv1-08', term: '', body: 'b' },
      },
      {
        ...validBase,
        axiom: { kind: 'local-definition', sourceTheoremId: 'toString', term: 't', body: 'b' },
      },
      {
        ...validBase,
        axiom: { kind: 'local-definition', sourceTheoremId: 'main-lv1-08', term: 't', body: 42 },
      },
      { ...validBase, bedrocksCategory: 'invalid' },
      { ...validBase, bedrocksCategory: 123 },
      { ...validBase, bedrocksCategory: undefined },
      { ...validBase, bedrocksCategory: '__proto__' },
      {
        ...validBase,
        axiom: { kind: 'axiom', axiomId: 'axiom-even-odd', mode: 'drilldown' },
        bedrocksCategory: 'integers',
      },
      {
        ...validBase,
        axiom: { kind: 'local-definition', sourceTheoremId: 'main-lv1-01', term: 't', body: 'b' },
        bedrocksCategory: 'all',
      },
      Object.defineProperty({ ...validBase }, 'bedrocksCategory', {
        enumerable: true,
        get() {
          throw new Error('bedrocks getter boom');
        },
      }),
      pollutedRoot,
      pollutedAxiom,
      throwingGetterObj,
      throwingProxy,
    ];

    for (const invalid of invalidCases) {
      expect(() => parseHistoryState(invalid)).not.toThrow();
      expect(parseHistoryState(invalid)).toBeNull();
      expect(isMathmateHistoryState(invalid)).toBe(false);
    }
  });

  it('compares history states structurally for idempotency', () => {
    const base = createHistoryState({
      theoremId: 'main-lv1-10',
      drillStack: ['main-lv1-16'],
      axiom: null,
      drawerOpen: false,
    });
    const copy = createHistoryState({
      theoremId: 'main-lv1-10',
      drillStack: ['main-lv1-16'],
      axiom: null,
      drawerOpen: false,
    });
    const diffTheorem = createHistoryState({
      theoremId: 'main-lv1-01',
      drillStack: ['main-lv1-16'],
    });
    const diffStack = createHistoryState({
      theoremId: 'main-lv1-10',
      drillStack: ['main-lv1-16', 'main-lv1-07'],
    });
    const diffDrawer = createHistoryState({
      theoremId: 'main-lv1-10',
      drillStack: ['main-lv1-16'],
      drawerOpen: true,
    });
    const withAxiom = createHistoryState({
      theoremId: 'main-lv1-10',
      drillStack: ['main-lv1-16'],
      axiom: { kind: 'axiom', axiomId: 'axiom-even-odd', mode: 'drilldown' },
    });
    const withAxiomBrowse = createHistoryState({
      theoremId: 'main-lv1-10',
      drillStack: ['main-lv1-16'],
      axiom: { kind: 'axiom', axiomId: 'axiom-even-odd', mode: 'browse' },
    });
    const withLocal = createHistoryState({
      theoremId: 'main-lv1-10',
      drillStack: ['main-lv1-16'],
      axiom: {
        kind: 'local-definition',
        sourceTheoremId: 'main-lv1-10',
        term: 'Term',
        body: 'Body A',
      },
    });
    const withLocalDiffBody = createHistoryState({
      theoremId: 'main-lv1-10',
      drillStack: ['main-lv1-16'],
      axiom: {
        kind: 'local-definition',
        sourceTheoremId: 'main-lv1-10',
        term: 'Term',
        body: 'Body B',
      },
    });

    const withCatalogAll = createHistoryState({
      theoremId: 'main-lv1-10',
      drillStack: ['main-lv1-16'],
      bedrocksCategory: 'all',
    });
    const withCatalogIntegers = createHistoryState({
      theoremId: 'main-lv1-10',
      drillStack: ['main-lv1-16'],
      bedrocksCategory: 'integers',
    });

    expect(areHistoryStatesEquivalent(null, null)).toBe(true);
    expect(areHistoryStatesEquivalent(base, null)).toBe(false);
    expect(areHistoryStatesEquivalent(null, base)).toBe(false);
    expect(areHistoryStatesEquivalent(base, base)).toBe(true);
    expect(areHistoryStatesEquivalent(base, copy)).toBe(true);
    expect(areHistoryStatesEquivalent(base, diffTheorem)).toBe(false);
    expect(areHistoryStatesEquivalent(base, diffStack)).toBe(false);
    expect(areHistoryStatesEquivalent(base, diffDrawer)).toBe(false);
    expect(areHistoryStatesEquivalent(base, withAxiom)).toBe(false);
    expect(areHistoryStatesEquivalent(withAxiom, withAxiomBrowse)).toBe(false);
    expect(areHistoryStatesEquivalent(withAxiom, withLocal)).toBe(false);
    expect(areHistoryStatesEquivalent(withLocal, withLocalDiffBody)).toBe(false);
    expect(areHistoryStatesEquivalent(base, withCatalogAll)).toBe(false);
    expect(areHistoryStatesEquivalent(withCatalogAll, withCatalogIntegers)).toBe(false);
  });
});

describe('createAppHistoryController', () => {
  it('syncs initial state without pushing, deduplicates unchanged writes, and pops multi-step drill-down cleanly', () => {
    const env = createFakeHistoryEnvironment();
    const restored: MathmateHistoryState[] = [];
    const controller = createAppHistoryController({
      window: env.win,
      onRestore: (state) => restored.push(state),
    });

    const s116 = createHistoryState({ theoremId: 'main-lv1-16' });
    const s110 = createHistoryState({ theoremId: 'main-lv1-10', drillStack: ['main-lv1-16'] });
    const s101 = createHistoryState({
      theoremId: 'main-lv1-01',
      drillStack: ['main-lv1-16', 'main-lv1-10'],
    });
    const sDrawer = createHistoryState({ theoremId: 'main-lv1-16', drawerOpen: true });
    const s410 = createHistoryState({ theoremId: 'main-lv4-10' });

    controller.syncInitial(s116);
    expect(env.replaceState).toHaveBeenCalledTimes(1);
    expect(env.pushState).toHaveBeenCalledTimes(0);
    expect(env.entries).toHaveLength(1);

    // Redundant sync/push/replace emit zero extra History API calls
    controller.syncInitial(s116);
    controller.pushState(s116);
    controller.replaceState(s116);
    expect(env.replaceState).toHaveBeenCalledTimes(1);
    expect(env.pushState).toHaveBeenCalledTimes(0);

    // Drawer open -> jump to 4.10 replaces drawer entry so Back returns directly to 1.16
    controller.pushState(sDrawer);
    expect(env.entries).toHaveLength(2);
    controller.replaceFromDrawer(s410);
    expect(env.entries).toHaveLength(2);
    expect(env.history.state).toEqual(s410);

    // Selecting the exact prior theorem from drawer pops cleanly with zero duplicate
    controller.pushState(createHistoryState({ theoremId: 'main-lv4-10', drawerOpen: true }));
    expect(env.entries).toHaveLength(3);
    controller.replaceFromDrawer(s410);
    expect(env.back).toHaveBeenCalledTimes(1);
    env.flushTraversals();
    expect(restored).toHaveLength(0);
    expect(env.getIndex()).toBe(1);

    // Multi-level drill-down -> pop 2 levels via history.go(-2)
    controller.replaceState(s116);
    controller.pushState(s110);
    controller.pushState(s101);
    expect(env.getIndex()).toBe(3);

    controller.popToState(s116, 2);
    expect(env.go).toHaveBeenCalledWith(-2);
    env.flushTraversals();
    expect(env.getIndex()).toBe(1);
    expect(restored).toHaveLength(0);

    // Real user Back restores entry 0 (1.16 original)
    env.back();
    env.flushTraversals();
    expect(restored).toHaveLength(1);
    expect(restored[0]).toEqual(s116);

    // Corrupt / null popstate fails closed without invoking onRestore
    env.firePopState(null);
    env.firePopState({ bogus: true });
    expect(restored).toHaveLength(1);

    controller.destroy();
    expect(env.listenerCount()).toBe(0);
  });

  it('defers pushState/replaceState/pop while a programmatic traversal is in flight to defeat the Blink async popstate race', () => {
    const env = createFakeHistoryEnvironment();
    const restored: MathmateHistoryState[] = [];
    const controller = createAppHistoryController({
      window: env.win,
      onRestore: (state) => restored.push(state),
    });

    const s116 = createHistoryState({ theoremId: 'main-lv1-16' });
    const s110 = createHistoryState({ theoremId: 'main-lv1-10', drillStack: ['main-lv1-16'] });
    const s101 = createHistoryState({
      theoremId: 'main-lv1-01',
      drillStack: ['main-lv1-16', 'main-lv1-10'],
    });
    const s117 = createHistoryState({ theoremId: 'main-lv1-17' });
    const sDrawer = createHistoryState({ theoremId: 'main-lv1-16', drawerOpen: true });

    controller.syncInitial(s116);
    controller.pushState(s110);
    controller.pushState(s101);

    // 1. Rapid double in-app back before popstate flushes runs strictly one traversal at a time
    controller.popToState(s110, 1);
    controller.popToState(s116, 1);
    expect(env.back).toHaveBeenCalledTimes(1);
    env.flushTraversals();
    expect(env.back).toHaveBeenCalledTimes(2);
    expect(restored).toHaveLength(0);
    expect(env.getIndex()).toBe(0);

    // 2. Blink async race: Return to 1.16 -> immediate Solved (pushState 1.17) before delayed popstate(1.16)
    controller.pushState(s110);
    const pushesBeforeReturn = env.pushState.mock.calls.length;
    controller.popToState(s116, 1);
    controller.pushState(s117);
    // Must NOT push prematurely while history.back() is in flight
    expect(env.pushState.mock.calls.length).toBe(pushesBeforeReturn);
    // Delayed popstate(1.16) arrives, is swallowed (no revert), and deferred pushState(1.17) flushes cleanly
    env.flushTraversals();
    expect(restored).toHaveLength(0);
    expect(env.pushState.mock.calls.length).toBe(pushesBeforeReturn + 1);
    expect(env.history.state).toEqual(s117);
    expect(env.getIndex()).toBe(1);
    expect(env.entries).toEqual([s116, s117]);

    // Real Back afterward goes cleanly to s116
    env.back();
    env.flushTraversals();
    expect(restored).toEqual([s116]);

    // 3. Close Drawer -> immediate Open Drawer before delayed popstate(s116)
    controller.pushState(sDrawer);
    const pushesBeforeClose = env.pushState.mock.calls.length;
    controller.popToState(s116, 1);
    controller.pushState(sDrawer);
    expect(env.pushState.mock.calls.length).toBe(pushesBeforeClose);
    env.flushTraversals();
    expect(restored).toHaveLength(1);
    expect(env.history.state).toEqual(sDrawer);
    expect(env.getIndex()).toBe(1);
    expect(env.entries).toEqual([s116, sDrawer]);

    // Real Back closes drawer to s116
    env.back();
    env.flushTraversals();
    expect(restored).toEqual([s116, s116]);

    controller.destroy();
  });

  it('flushes deferred operations after 150ms fallback timeout if a mock never fires popstate, and clears timer on destroy', () => {
    vi.useFakeTimers();
    try {
      const env = createFakeHistoryEnvironment();
      const nonFiringBack = vi.fn(() => {});
      const nonFiringHistory: HistoryApiLike = {
        ...env.history,
        back: nonFiringBack,
      };
      const controller = createAppHistoryController({
        window: { ...env.win, history: nonFiringHistory },
        history: nonFiringHistory,
      });

      const s116 = createHistoryState({ theoremId: 'main-lv1-16' });
      const s110 = createHistoryState({ theoremId: 'main-lv1-10', drillStack: ['main-lv1-16'] });
      const s117 = createHistoryState({ theoremId: 'main-lv1-17' });

      controller.syncInitial(s116);
      controller.pushState(s110);
      controller.popToState(s116, 1);
      controller.pushState(s117);
      expect(env.pushState).toHaveBeenCalledTimes(1);

      vi.advanceTimersByTime(149);
      expect(env.pushState).toHaveBeenCalledTimes(1);

      vi.advanceTimersByTime(1);
      expect(env.pushState).toHaveBeenCalledTimes(2);
      expect(env.history.state).toEqual(s117);

      // destroy() cancels pending fallback timer cleanly so nothing fires afterward
      const pushesBeforeDestroy = env.pushState.mock.calls.length;
      controller.pushState(s110);
      controller.popToState(s117, 1);
      controller.pushState(s116);
      controller.destroy();
      vi.advanceTimersByTime(300);
      expect(env.pushState.mock.calls.length).toBe(pushesBeforeDestroy + 1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('degrades gracefully without throwing when History API throws or is unavailable', () => {
    const throwingHistory: HistoryApiLike = {
      get state() {
        throw new Error('security error');
      },
      pushState: () => {
        throw new Error('blocked');
      },
      replaceState: () => {
        throw new Error('blocked');
      },
      back: () => {
        throw new Error('blocked');
      },
      go: () => {
        throw new Error('blocked');
      },
    };
    const throwingWin: HistoryWindowLike = {
      history: throwingHistory,
      addEventListener: () => {
        throw new Error('blocked');
      },
      removeEventListener: () => {
        throw new Error('blocked');
      },
    };

    const controller = createAppHistoryController({ window: throwingWin });
    const s1 = createHistoryState({ theoremId: 'main-lv1-01' });
    const s2 = createHistoryState({ theoremId: 'main-lv1-02' });

    expect(() => controller.syncInitial(s1)).not.toThrow();
    expect(() => controller.pushState(s2)).not.toThrow();
    expect(() => controller.popToState(s1, 1)).not.toThrow();
    expect(() => controller.replaceState(s1)).not.toThrow();
    expect(() => controller.handlePopState(null)).not.toThrow();
    expect(() => controller.destroy()).not.toThrow();

    const headless = createAppHistoryController({ window: null, history: null });
    expect(() => headless.syncInitial(s1)).not.toThrow();
    expect(() => headless.pushState(s2)).not.toThrow();
    expect(() => headless.popToState(s1, 1)).not.toThrow();
    expect(() => headless.destroy()).not.toThrow();
  });
});
