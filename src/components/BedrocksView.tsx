import { useMemo } from 'react';
import {
  filterAxiomGroupsByCategory,
  groupAxiomsByCategory,
  type AxiomCategoryFilter,
} from '../core/axioms';
import { getTheoremNumberLabel } from '../core/curriculum';
import type { AxiomEntry, Theorem } from '../core/types';
import { MathText } from './MathText';

export interface BedrocksViewProps {
  axioms: readonly AxiomEntry[];
  selectedCategory: AxiomCategoryFilter;
  axiomUsageCounts: ReadonlyMap<string, number>;
  originTheorem: Theorem | null;
  onSelectCategory: (category: AxiomCategoryFilter) => void;
  onSelectAxiom: (axiomId: string) => void;
  onBack: () => void;
}

export function BedrocksView({
  axioms,
  selectedCategory,
  axiomUsageCounts,
  originTheorem,
  onSelectCategory,
  onSelectAxiom,
  onBack,
}: BedrocksViewProps) {
  const allGroups = useMemo(() => groupAxiomsByCategory(axioms), [axioms]);
  const totalCount = useMemo(
    () => allGroups.reduce((sum, group) => sum + group.axioms.length, 0),
    [allGroups],
  );
  const domainCount = useMemo(
    () => allGroups.filter((group) => group.axioms.length > 0).length,
    [allGroups],
  );
  const visibleGroups = useMemo(
    () =>
      filterAxiomGroupsByCategory(axioms, selectedCategory).filter(
        (group) => group.axioms.length > 0,
      ),
    [axioms, selectedCategory],
  );

  const originLabel = originTheorem ? getTheoremNumberLabel(originTheorem) : null;
  const backButtonLabel = originLabel ? `Return to ${originLabel}` : 'Return to Study';
  const backAriaLabel =
    originTheorem && originLabel
      ? `Return to ${originLabel} · ${originTheorem.title}`
      : 'Return to Study';

  const filterPills: ReadonlyArray<{
    key: AxiomCategoryFilter;
    label: string;
    count: number;
  }> = [
    { key: 'all', label: 'All', count: totalCount },
    ...allGroups.map((group) => ({
      key: group.meta.key,
      label: group.meta.shortLabel,
      count: group.axioms.length,
    })),
  ];

  return (
    <>
      <nav
        aria-label="Bedrocks reference breadcrumb"
        className="mb-3 rounded-xl border border-[var(--paper-border)] bg-[var(--paper-card)] px-3 py-2 sm:px-4"
      >
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={onBack}
            aria-label={backAriaLabel}
            className="font-ui inline-flex min-h-[44px] min-w-0 items-center gap-1.5 rounded-lg px-2 py-1.5 text-left text-xs sm:text-sm font-medium text-[var(--paper-accent)] transition-colors hover:bg-[var(--paper-elevated)] hover:text-[var(--paper-accent-hover)]"
          >
            <svg
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
              className="shrink-0"
            >
              <path d="m15 18-6-6 6-6" />
            </svg>
            <span className="truncate">{backButtonLabel}</span>
          </button>
          <span className="textbook-label shrink-0 text-[var(--paper-muted)]">
            Reference
          </span>
        </div>
      </nav>

      <header className="mb-5">
        <h1 className="text-[1.6rem] sm:text-[1.85rem] leading-[1.25] font-normal text-[var(--paper-ink)]">
          Bedrocks &amp; Axioms
        </h1>
        <p className="font-ui mt-1.5 text-sm leading-relaxed text-[var(--paper-muted)]">
          {totalCount} foundational axioms &amp; definitions across {domainCount}{' '}
          {domainCount === 1 ? 'domain' : 'domains'}
        </p>
      </header>

      {/* Category Filter Pills */}
      {totalCount > 0 ? (
        <div
          role="group"
          aria-label="Filter bedrocks by category"
          className="font-ui mb-6 flex flex-wrap gap-2"
        >
          {filterPills.map((pill) => {
            const isSelected = selectedCategory === pill.key;
            return (
              <button
                key={pill.key}
                type="button"
                aria-pressed={isSelected}
                onClick={() => onSelectCategory(pill.key)}
                className={`min-h-[44px] whitespace-nowrap rounded-full border px-3.5 py-2 text-xs sm:text-sm transition-colors ${
                  isSelected
                    ? 'border-[var(--paper-accent)] bg-[var(--paper-accent-soft)] font-semibold text-[var(--paper-accent)]'
                    : 'border-[var(--paper-border)] bg-[var(--paper-card)] font-medium text-[var(--paper-muted)] hover:border-[var(--paper-accent)] hover:text-[var(--paper-ink)]'
                }`}
              >
                {pill.label} ({pill.count})
              </button>
            );
          })}
        </div>
      ) : null}

      {/* Grouped Category Sections */}
      {visibleGroups.length === 0 ? (
        <div className="rounded-2xl border border-[var(--paper-border)] bg-[var(--paper-card)] p-6 text-center">
          <p className="text-base text-[var(--paper-ink)]">
            {totalCount === 0
              ? 'No axioms pack loaded.'
              : 'No bedrock entries found for this category.'}
          </p>
        </div>
      ) : (
        <div className="space-y-8">
          {visibleGroups.map((group) => (
            <section
              key={group.meta.key}
              aria-labelledby={`bedrock-cat-${group.meta.key}`}
              className="space-y-3"
            >
              <div className="border-b border-[var(--paper-border)] pb-2">
                <div className="flex items-baseline justify-between gap-2">
                  <h2
                    id={`bedrock-cat-${group.meta.key}`}
                    className="textbook-label text-[var(--paper-accent)]"
                  >
                    {group.meta.displayName}
                  </h2>
                  <span className="font-ui shrink-0 text-xs text-[var(--paper-muted)]">
                    {group.axioms.length}{' '}
                    {group.axioms.length === 1 ? 'entry' : 'entries'}
                  </span>
                </div>
                <p className="font-ui mt-1 text-xs leading-relaxed text-[var(--paper-muted)]">
                  {group.meta.description}
                </p>
              </div>

              <div className="space-y-3.5">
                {group.axioms.map((axiom) => {
                  const isAxiom = axiom.kind === 'axiom';
                  const useCount = axiomUsageCounts.get(axiom.id) ?? 0;
                  const useSummary =
                    useCount > 0
                      ? `Used in ${useCount} ${useCount === 1 ? 'theorem' : 'theorems'}`
                      : 'Inspect details';

                  return (
                    <article
                      key={axiom.id}
                      className="min-w-0 rounded-2xl border border-[var(--paper-border)] bg-[var(--paper-card)] p-4 sm:p-6 shadow-[0_1px_2px_rgba(36,30,23,0.04)]"
                    >
                      <div className="mb-2 flex items-start justify-between gap-2">
                        <span
                          className={`font-ui shrink-0 rounded-full px-2.5 py-0.5 text-[0.68rem] font-semibold tracking-wider ${
                            isAxiom
                              ? 'bg-[var(--paper-accent-soft)] text-[var(--paper-accent)]'
                              : 'border border-[var(--paper-border)] bg-[var(--paper-bg)] text-[var(--paper-muted)]'
                          }`}
                        >
                          {isAxiom ? 'AXIOM' : 'DEFINITION'}
                        </span>
                      </div>

                      <h3 className="mb-2.5 text-[1.2rem] sm:text-[1.32rem] leading-[1.32] font-normal text-[var(--paper-ink)]">
                        <MathText text={axiom.title} />
                      </h3>

                      <div className="min-w-0 text-[1.02rem] leading-[1.72] text-[var(--paper-ink)]">
                        <MathText text={axiom.statement} paragraphs />
                      </div>

                      <div className="mt-4 rounded-lg border border-[var(--paper-accent)]/30 bg-[var(--paper-accent-soft)] px-3.5 py-2.5">
                        <div className="textbook-label mb-1 text-[0.66rem] text-[var(--paper-accent)]">
                          WHY IT&apos;S BEDROCK
                        </div>
                        <div className="text-[0.94rem] leading-[1.6] text-[var(--paper-ink)]">
                          <MathText text={axiom.intuition} />
                        </div>
                      </div>

                      <div className="mt-3 flex justify-end border-t border-[var(--paper-border)] pt-2">
                        <button
                          type="button"
                          onClick={() => onSelectAxiom(axiom.id)}
                          aria-label={`${useSummary}: ${axiom.title}`}
                          className="font-ui inline-flex min-h-[44px] items-center rounded-lg px-2.5 py-1.5 text-xs sm:text-sm font-medium text-[var(--paper-accent)] transition-colors hover:bg-[var(--paper-elevated)] hover:text-[var(--paper-accent-hover)]"
                        >
                          {useSummary} →
                        </button>
                      </div>
                    </article>
                  );
                })}
              </div>
            </section>
          ))}
        </div>
      )}
    </>
  );
}
