import { useState } from 'react';
import { getTheoremNumberLabel } from '../core/curriculum';
import {
  getUnderlyingProofCount,
  type PrerequisiteLineage,
} from '../core/drilldown';
import type { AxiomEntry, ProgressMap, Theorem, TheoremStatus } from '../core/types';
import { MathText } from './MathText';

export interface ProofLineageProps {
  lineage: PrerequisiteLineage;
  theoremIndex: ReadonlyMap<string, Theorem>;
  progress: Readonly<ProgressMap>;
  onDrillDown: (theoremId: string) => void;
  onDrillDownAxiom: (axiom: AxiomEntry) => void;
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

function formatLineageSummary(lineage: PrerequisiteLineage): string {
  const parts: string[] = [];
  if (lineage.totalTheorems > 0) {
    parts.push(
      `${lineage.totalTheorems} ${lineage.totalTheorems === 1 ? 'theorem' : 'theorems'}`,
    );
  }
  if (lineage.totalAxioms > 0) {
    parts.push(
      `${lineage.totalAxioms} ${lineage.totalAxioms === 1 ? 'axiom' : 'axioms'}`,
    );
  } else if (lineage.maxDepth > 0) {
    parts.push(
      `${lineage.maxDepth} ${lineage.maxDepth === 1 ? 'level' : 'levels'}`,
    );
  }
  return parts.join(' · ');
}

export function ProofLineage({
  lineage,
  theoremIndex,
  progress,
  onDrillDown,
  onDrillDownAxiom,
}: ProofLineageProps) {
  // Mounted inside keyed TheoremWorkspace, so this always resets to collapsed on theorem switch
  const [lineageOpen, setLineageOpen] = useState(false);

  if (lineage.totalTheorems === 0 && lineage.totalAxioms === 0) {
    return null;
  }

  const summary = formatLineageSummary(lineage);

  return (
    <div className="border-t border-[var(--paper-border)] pt-3">
      <button
        type="button"
        aria-expanded={lineageOpen}
        aria-controls="proof-lineage-panel"
        onClick={() => setLineageOpen((open) => !open)}
        className="flex w-full min-h-[44px] items-center justify-between gap-2 rounded-lg px-1 py-1.5 text-left transition-colors hover:bg-[var(--paper-elevated)]"
      >
        <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
          <span className="textbook-label text-[var(--paper-muted)]">
            Proof Lineage
          </span>
          <span className="font-ui whitespace-nowrap rounded-full border border-[var(--paper-border)] bg-[var(--paper-card)] px-2 py-0.5 text-[0.68rem] font-medium text-[var(--paper-muted)]">
            {summary}
          </span>
        </span>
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
          className={`shrink-0 text-[var(--paper-muted)] transition-transform ${
            lineageOpen ? 'rotate-180' : ''
          }`}
        >
          <path d="m6 9 6 6 6-6" />
        </svg>
      </button>

      {lineageOpen ? (
        <div
          id="proof-lineage-panel"
          className="mt-2.5 space-y-3"
        >
          {lineage.levels.map((level) => {
            const levelLabel =
              level.depth === 1 ? 'Direct Prerequisites' : `Depth ${level.depth}`;
            return (
              <div
                key={level.depth}
                className="border-l-2 border-[var(--paper-border)] pl-2.5"
              >
                <div className="font-ui mb-1.5 flex items-center justify-between gap-2 text-[0.68rem] font-semibold uppercase tracking-wider text-[var(--paper-muted)]">
                  <span>{levelLabel}</span>
                  <span>
                    {level.theorems.length}{' '}
                    {level.theorems.length === 1 ? 'proof' : 'proofs'}
                  </span>
                </div>
                <ul className="space-y-1.5">
                  {level.theorems.map((ancestor) => {
                    const label = getTheoremNumberLabel(ancestor);
                    const statusMeta = getStatusMeta(
                      progress[ancestor.id]?.status ?? 'unseen',
                    );
                    const isBaseProof =
                      getUnderlyingProofCount(ancestor, theoremIndex) === 0;

                    return (
                      <li key={ancestor.id}>
                        <button
                          type="button"
                          onClick={() => onDrillDown(ancestor.id)}
                          aria-label={`Practice ancestor proof: ${label} · ${ancestor.title}`}
                          className="group flex w-full min-h-[44px] items-center justify-between gap-2 rounded-xl border border-[var(--paper-border)] bg-[var(--paper-card)] px-3 py-2 text-left transition-colors hover:border-[var(--paper-accent)] active:bg-[var(--paper-elevated)]"
                        >
                          <span className="min-w-0 flex-1">
                            <span className="font-ui flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[0.68rem]">
                              <span className="whitespace-nowrap font-semibold tracking-wide text-[var(--paper-accent)]">
                                {label}
                              </span>
                              {isBaseProof ? (
                                <span className="whitespace-nowrap rounded-full border border-[var(--paper-border)] bg-[var(--paper-bg)] px-1.5 py-0.5 text-[0.62rem] font-medium text-[var(--paper-muted)]">
                                  Base proof
                                </span>
                              ) : null}
                              {statusMeta ? (
                                <span
                                  className={`inline-flex items-center gap-1 whitespace-nowrap font-medium ${statusMeta.textClass}`}
                                >
                                  <span
                                    aria-hidden="true"
                                    className={`h-1.5 w-1.5 rounded-full ${statusMeta.dotClass}`}
                                  />
                                  {statusMeta.label}
                                </span>
                              ) : null}
                            </span>
                            <span className="reading-def-body mt-0.5 block min-w-0 break-words leading-[1.45] text-[var(--paper-ink)] transition-colors group-hover:text-[var(--paper-accent)]">
                              <MathText text={ancestor.title} />
                            </span>
                          </span>
                          <svg
                            width="14"
                            height="14"
                            viewBox="0 0 24 24"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth="2"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            aria-hidden="true"
                            className="shrink-0 text-[var(--paper-muted)] transition-colors group-hover:text-[var(--paper-accent)]"
                          >
                            <path d="m9 18 6-6-6-6" />
                          </svg>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </div>
            );
          })}

          {lineage.bedrockAxioms.length > 0 ? (
            <div className="border-l-2 border-[var(--paper-accent)]/40 pl-2.5">
              <div className="font-ui mb-1.5 flex items-center justify-between gap-2 text-[0.68rem] font-semibold uppercase tracking-wider text-[var(--paper-muted)]">
                <span>Bedrock Axioms</span>
                <span>
                  {lineage.bedrockAxioms.length}{' '}
                  {lineage.bedrockAxioms.length === 1 ? 'foundation' : 'foundations'}
                </span>
              </div>
              <ul className="space-y-1.5">
                {lineage.bedrockAxioms.map((axiom) => {
                  const isAxiom = axiom.kind === 'axiom';
                  return (
                    <li key={axiom.id}>
                      <button
                        type="button"
                        onClick={() => onDrillDownAxiom(axiom)}
                        aria-label={`View bedrock ${isAxiom ? 'axiom' : 'definition'}: ${axiom.title}`}
                        className="group flex w-full min-h-[44px] items-center justify-between gap-2 rounded-xl border border-[var(--paper-border)] bg-[var(--paper-card)] px-3 py-2 text-left transition-colors hover:border-[var(--paper-accent)] active:bg-[var(--paper-elevated)]"
                      >
                        <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1">
                          <span
                            className={`font-ui shrink-0 whitespace-nowrap rounded-full px-2 py-0.5 text-[0.64rem] font-semibold tracking-wider ${
                              isAxiom
                                ? 'bg-[var(--paper-accent-soft)] text-[var(--paper-accent)]'
                                : 'border border-[var(--paper-border)] bg-[var(--paper-bg)] text-[var(--paper-muted)]'
                            }`}
                          >
                            {isAxiom ? 'AXIOM' : 'DEF'}
                          </span>
                          <span className="reading-def-body min-w-0 break-words leading-[1.45] text-[var(--paper-ink)] transition-colors group-hover:text-[var(--paper-accent)]">
                            <MathText text={axiom.title} />
                          </span>
                        </span>
                        <svg
                          width="14"
                          height="14"
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="2"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          aria-hidden="true"
                          className="shrink-0 text-[var(--paper-muted)] transition-colors group-hover:text-[var(--paper-accent)]"
                        >
                          <path d="m9 18 6-6-6-6" />
                        </svg>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
