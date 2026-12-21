import { getAxiomCategoryMeta } from '../core/axioms';
import { getTheoremNumberLabel } from '../core/curriculum';
import type {
  AxiomEntry,
  ProgressMap,
  Theorem,
  TheoremDefinition,
  TheoremStatus,
} from '../core/types';
import { MathText } from './MathText';

export type AxiomViewTarget =
  | { kind: 'axiom'; axiom: AxiomEntry }
  | { kind: 'local-definition'; definition: TheoremDefinition; sourceTheoremId: string };

export interface AxiomBreadcrumbAncestor {
  stackIndex: number;
  theorem: Theorem;
}

export interface AxiomViewProps {
  target: AxiomViewTarget;
  mode: 'drilldown' | 'browse';
  originTheorem: Theorem | null;
  drillAncestors: readonly AxiomBreadcrumbAncestor[];
  usedInTheorems: readonly Theorem[];
  progress: Readonly<ProgressMap>;
  returnLabel?: string;
  onBack: () => void;
  onJumpToAncestor: (stackIndex: number) => void;
  onSelectTheorem: (theoremId: string) => void;
}

function getStatusMeta(
  status: TheoremStatus,
): { label: string; dotClass: string; textClass: string } | null {
  if (status === 'solved') {
    return {
      label: 'Solved',
      dotClass: 'bg-[var(--paper-solved)]',
      textClass: 'text-[var(--paper-solved)]',
    };
  }
  if (status === 'with-hints') {
    return {
      label: 'With Hints',
      dotClass: 'bg-[var(--paper-accent)]',
      textClass: 'text-[var(--paper-accent)]',
    };
  }
  if (status === 'revisit') {
    return {
      label: 'Revisit',
      dotClass: 'bg-[var(--paper-revisit)]',
      textClass: 'text-[var(--paper-revisit)]',
    };
  }
  return null;
}

export function AxiomView({
  target,
  mode,
  originTheorem,
  drillAncestors,
  usedInTheorems,
  progress,
  returnLabel,
  onBack,
  onJumpToAncestor,
  onSelectTheorem,
}: AxiomViewProps) {
  const isCanonical = target.kind === 'axiom';
  const categoryMeta = isCanonical ? getAxiomCategoryMeta(target.axiom.category) : null;
  const originLabel = originTheorem ? getTheoremNumberLabel(originTheorem) : null;

  const badgeText = isCanonical
    ? target.axiom.kind === 'axiom'
      ? 'AXIOM'
      : 'DEF'
    : 'DEF';

  const cardLabel = isCanonical
    ? `${target.axiom.kind === 'axiom' ? 'AXIOM' : 'BEDROCK DEFINITION'} · ${
        categoryMeta ? categoryMeta.displayName.toUpperCase() : 'FOUNDATIONS'
      }`
    : originLabel
      ? `BEDROCK DEFINITION · ${originLabel}`
      : 'BEDROCK DEFINITION';

  const title = isCanonical ? target.axiom.title : target.definition.term;
  const statement = isCanonical ? target.axiom.statement : target.definition.body;
  const intuition = isCanonical
    ? target.axiom.intuition
    : originLabel
      ? `This foundational definition or notation is introduced locally for ${originLabel} rather than proved as a separate theorem in Mathmate. Unpack it directly when constructing your proof.`
      : 'This foundational definition or notation is treated as bedrock for the current theorem rather than proved further in Mathmate.';

  const backButtonLabel =
    returnLabel ?? (originLabel ? `Return to ${originLabel}` : 'Return to Study');
  const backAriaLabel =
    returnLabel ??
    (originTheorem && originLabel
      ? `Return to ${originLabel} · ${originTheorem.title}`
      : 'Return to Study');

  const showTrail = mode === 'drilldown' && originTheorem && drillAncestors.length > 0;

  return (
    <>
      <nav
        aria-label="Axiom drill-down breadcrumb"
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
            {mode === 'drilldown' ? 'Bedrock' : 'Axioms'}
          </span>
        </div>

        {showTrail ? (
          <ol className="font-ui mt-1 flex max-w-full items-center gap-1 overflow-x-auto border-t border-[var(--paper-border)] pt-1.5 text-xs text-[var(--paper-muted)]">
            {drillAncestors.map((entry) => {
              const label = getTheoremNumberLabel(entry.theorem);
              return (
                <li
                  key={`${entry.stackIndex}:${entry.theorem.id}`}
                  className="flex shrink-0 items-center gap-1"
                >
                  <button
                    type="button"
                    onClick={() => onJumpToAncestor(entry.stackIndex)}
                    aria-label={`Jump back to ${label} · ${entry.theorem.title}`}
                    className="min-h-[44px] whitespace-nowrap rounded-lg px-2 py-1 text-left transition-colors hover:bg-[var(--paper-elevated)] hover:text-[var(--paper-accent)]"
                  >
                    {label}
                  </button>
                  <span aria-hidden="true" className="opacity-60">
                    ›
                  </span>
                </li>
              );
            })}
            <li className="flex shrink-0 items-center gap-1">
              <button
                type="button"
                onClick={onBack}
                aria-label={`Jump back to ${originLabel} · ${originTheorem.title}`}
                className="min-h-[44px] whitespace-nowrap rounded-lg px-2 py-1 text-left transition-colors hover:bg-[var(--paper-elevated)] hover:text-[var(--paper-accent)]"
              >
                {originLabel}
              </button>
              <span aria-hidden="true" className="opacity-60">
                ›
              </span>
            </li>
            <li
              aria-current="page"
              className="shrink-0 whitespace-nowrap px-1.5 font-semibold text-[var(--paper-ink)]"
            >
              <MathText text={title} />
            </li>
          </ol>
        ) : null}
      </nav>

      <article className="rounded-2xl border border-[var(--paper-border)] bg-[var(--paper-card)] p-5 sm:p-7 shadow-[0_1px_2px_rgba(36,30,23,0.04)]">
        <div className="mb-2.5 flex items-start justify-between gap-2">
          <div className="textbook-label min-w-0 text-[var(--paper-accent)]">
            {cardLabel}
          </div>
          <span
            className={`font-ui shrink-0 rounded-full px-2.5 py-0.5 text-[0.7rem] font-semibold tracking-wider ${
              isCanonical && target.axiom.kind === 'axiom'
                ? 'bg-[var(--paper-accent-soft)] text-[var(--paper-accent)]'
                : 'border border-[var(--paper-border)] bg-[var(--paper-bg)] text-[var(--paper-muted)]'
            }`}
          >
            {badgeText}
          </span>
        </div>

        <h1 className="mb-4 text-[1.4rem] sm:text-[1.65rem] leading-[1.3] font-normal text-[var(--paper-ink)]">
          <MathText text={title} />
        </h1>

        <div className="text-[1.06rem] sm:text-[1.125rem] leading-[1.75] text-[var(--paper-ink)]">
          <MathText text={statement} paragraphs />
        </div>

        <div className="mt-6 rounded-lg border border-[var(--paper-accent)]/35 bg-[var(--paper-accent-soft)] px-4 py-3.5">
          <div className="textbook-label mb-1.5 text-[var(--paper-accent)]">
            WHY IT&apos;S BEDROCK
          </div>
          <div className="text-[0.98rem] leading-[1.68] text-[var(--paper-ink)]">
            <MathText text={intuition} />
          </div>
        </div>
      </article>

      {isCanonical ? (
        <section
          aria-label="Theorems built on this axiom"
          className="mt-5 rounded-xl border border-[var(--paper-border)] bg-[var(--paper-card)] p-4 sm:p-5"
        >
          <div className="textbook-label mb-3 text-[var(--paper-muted)]">
            Theorems Built on This ({usedInTheorems.length})
          </div>
          {usedInTheorems.length > 0 ? (
            <div className="flex flex-wrap gap-2">
              {usedInTheorems.map((theorem) => {
                const label = getTheoremNumberLabel(theorem);
                const statusMeta = getStatusMeta(progress[theorem.id]?.status ?? 'unseen');
                return (
                  <button
                    key={theorem.id}
                    type="button"
                    onClick={() => onSelectTheorem(theorem.id)}
                    className="font-ui flex min-h-[44px] max-w-full flex-col items-start justify-center gap-0.5 rounded-xl border border-[var(--paper-border)] bg-[var(--paper-bg)] px-3 py-2 text-left text-xs text-[var(--paper-ink)] transition-colors hover:border-[var(--paper-accent)] hover:text-[var(--paper-accent)]"
                  >
                    <span className="max-w-full">
                      <span className="font-semibold text-[var(--paper-accent)]">
                        {label}
                      </span>
                      {' · '}
                      <MathText text={theorem.title} />
                    </span>
                    {statusMeta ? (
                      <span
                        className={`inline-flex items-center gap-1 text-[0.68rem] font-medium ${statusMeta.textClass}`}
                      >
                        <span
                          aria-hidden="true"
                          className={`h-1.5 w-1.5 rounded-full ${statusMeta.dotClass}`}
                        />
                        {statusMeta.label}
                      </span>
                    ) : null}
                  </button>
                );
              })}
            </div>
          ) : (
            <p className="font-ui text-xs leading-relaxed text-[var(--paper-muted)]">
              Referenced conceptually throughout the curriculum as a foundational rule without a single standalone definition card.
            </p>
          )}
        </section>
      ) : originTheorem ? (
        <section
          aria-label="Source theorem"
          className="mt-5 rounded-xl border border-[var(--paper-border)] bg-[var(--paper-card)] p-4 sm:p-5"
        >
          <div className="textbook-label mb-2 text-[var(--paper-muted)]">
            Introduced In
          </div>
          <button
            type="button"
            onClick={onBack}
            className="font-ui inline-flex min-h-[44px] max-w-full items-center gap-1.5 rounded-xl border border-[var(--paper-border)] bg-[var(--paper-bg)] px-3.5 py-2 text-left text-xs sm:text-sm text-[var(--paper-ink)] transition-colors hover:border-[var(--paper-accent)] hover:text-[var(--paper-accent)]"
          >
            <span className="shrink-0 font-semibold text-[var(--paper-accent)]">
              {originLabel}
            </span>
            <span aria-hidden="true">·</span>
            <span className="min-w-0">
              <MathText text={originTheorem.title} />
            </span>
          </button>
        </section>
      ) : null}
    </>
  );
}
