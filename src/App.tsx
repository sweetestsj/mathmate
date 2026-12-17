import { useEffect, useMemo } from 'react';
import {
  getHeaderLabel,
  getNextUnfinishedTheorem,
  getTheoremById,
  getTheoremNumberLabel,
} from './core/curriculum';
import { renderMathTextToHtml } from './core/math';
import { loadAllTheorems } from './data/packs';
import { mathmateStore, useMathmateStore } from './state/store';

export function App() {
  const theorems = useMemo(() => loadAllTheorems(), []);
  const state = useMathmateStore();

  useEffect(() => {
    void mathmateStore.hydrate();
  }, []);

  const activeTheorem = useMemo(() => {
    if (!state.hydrated) return null;
    return (
      getTheoremById(theorems, state.settings.currentTheoremId) ??
      getNextUnfinishedTheorem(theorems, state.progress) ??
      theorems[0] ??
      null
    );
  }, [state.hydrated, state.settings.currentTheoremId, state.progress, theorems]);

  const titleHtml = useMemo(
    () => (activeTheorem ? renderMathTextToHtml(activeTheorem.title) : ''),
    [activeTheorem],
  );
  const statementHtml = useMemo(
    () => (activeTheorem ? renderMathTextToHtml(activeTheorem.statement) : ''),
    [activeTheorem],
  );

  return (
    <main className="min-h-screen px-4 py-8 max-w-2xl mx-auto">
      <header className="mb-6 flex items-baseline justify-between border-b border-[var(--paper-border)] pb-3">
        <span className="text-xs uppercase tracking-widest opacity-75">
          {activeTheorem ? getHeaderLabel(activeTheorem, theorems.length) : 'Mathmate'}
        </span>
        <span className="text-xs opacity-60">{theorems.length} seed theorems loaded</span>
      </header>

      {!state.hydrated ? (
        <div
          aria-busy="true"
          className="rounded-xl border border-[var(--paper-border)] bg-[var(--paper-card)] p-6 shadow-sm opacity-60"
        >
          <span className="text-sm">Loading study session…</span>
        </div>
      ) : activeTheorem ? (
        <article className="rounded-xl border border-[var(--paper-border)] bg-[var(--paper-card)] p-6 shadow-sm">
          <div className="mb-2 text-xs font-semibold uppercase tracking-widest text-[var(--paper-accent)]">
            {getTheoremNumberLabel(activeTheorem)}
          </div>
          <h1
            className="mb-4 text-2xl font-normal"
            dangerouslySetInnerHTML={{ __html: titleHtml }}
          />
          <div
            className="text-lg leading-relaxed"
            dangerouslySetInnerHTML={{ __html: statementHtml }}
          />
        </article>
      ) : (
        <p className="text-base opacity-75">No curriculum packs loaded.</p>
      )}
    </main>
  );
}

export default App;
