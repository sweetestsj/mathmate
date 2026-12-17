import { useMemo } from 'react';
import { getHeaderLabel, getTheoremNumberLabel } from './core/curriculum';
import { renderMathTextToHtml } from './core/math';
import { loadAllTheorems } from './data/packs';

export function App() {
  const theorems = useMemo(() => loadAllTheorems(), []);
  const firstTheorem = theorems[0] ?? null;

  const titleHtml = useMemo(
    () => (firstTheorem ? renderMathTextToHtml(firstTheorem.title) : ''),
    [firstTheorem],
  );
  const statementHtml = useMemo(
    () => (firstTheorem ? renderMathTextToHtml(firstTheorem.statement) : ''),
    [firstTheorem],
  );

  return (
    <main className="min-h-screen px-4 py-8 max-w-2xl mx-auto">
      <header className="mb-6 flex items-baseline justify-between border-b border-[var(--paper-border)] pb-3">
        <span className="text-xs uppercase tracking-widest opacity-75">
          {firstTheorem ? getHeaderLabel(firstTheorem, theorems.length) : 'Mathmate'}
        </span>
        <span className="text-xs opacity-60">{theorems.length} seed theorems loaded</span>
      </header>

      {firstTheorem ? (
        <article className="rounded-xl border border-[var(--paper-border)] bg-[var(--paper-card)] p-6 shadow-sm">
          <div className="mb-2 text-xs font-semibold uppercase tracking-widest text-[var(--paper-accent)]">
            {getTheoremNumberLabel(firstTheorem)}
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
