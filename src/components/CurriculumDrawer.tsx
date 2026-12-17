import { useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import {
  getReviewQueue,
  getSectionKey,
  getSectionMetaForTheorem,
  getSectionsSummary,
  getSectionTheorems,
  getTheoremById,
  getTheoremNumberLabel,
} from '../core/curriculum';
import type { ProgressMap, SectionKey, Theorem } from '../core/types';
import type { ImportBackupResult } from '../state/store';
import { MathText } from './MathText';

export interface CurriculumDrawerProps {
  open: boolean;
  theorems: readonly Theorem[];
  progress: Readonly<ProgressMap>;
  activeTheoremId: string | null;
  onClose: () => void;
  onSelectTheorem: (theoremId: string) => void;
  onExportBackup: () => string;
  onImportBackup: (raw: unknown) => Promise<ImportBackupResult>;
}

type DrawerTab = 'map' | 'review';

interface BackupFeedback {
  kind: 'success' | 'error';
  message: string;
}

function getBackupFilename(date = new Date()): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `mathmate-backup-${year}-${month}-${day}.json`;
}

export function CurriculumDrawer({
  open,
  theorems,
  progress,
  activeTheoremId,
  onClose,
  onSelectTheorem,
  onExportBackup,
  onImportBackup,
}: CurriculumDrawerProps) {
  const [activeTab, setActiveTab] = useState<DrawerTab>('map');
  const [expandedSection, setExpandedSection] = useState<SectionKey | null>(() => {
    const current = getTheoremById(theorems, activeTheoremId);
    return current ? getSectionKey(current) : 'main-1';
  });
  const [feedback, setFeedback] = useState<BackupFeedback | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const sections = useMemo(
    () => getSectionsSummary(theorems, progress),
    [theorems, progress],
  );
  const reviewQueue = useMemo(
    () => getReviewQueue(theorems, progress),
    [theorems, progress],
  );

  // Sync default expanded section to active theorem whenever drawer opens
  useEffect(() => {
    if (!open) return;
    const current = getTheoremById(theorems, activeTheoremId);
    const key = current ? getSectionKey(current) : null;
    if (key) {
      setExpandedSection(key);
    }
  }, [open, activeTheoremId, theorems]);

  // Body scroll lock and Escape key handler while open
  useEffect(() => {
    if (!open) return;

    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);

    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open, onClose]);

  if (!open) {
    return null;
  }

  const handleJump = (theoremId: string): void => {
    onSelectTheorem(theoremId);
    onClose();
  };

  const handleExport = (): void => {
    try {
      const json = onExportBackup();
      const blob = new Blob([json], { type: 'application/json' });
      const filename = getBackupFilename();

      if (typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = filename;
        link.style.display = 'none';
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      }

      setFeedback({
        kind: 'success',
        message: `Exported backup (${filename}).`,
      });
    } catch {
      setFeedback({
        kind: 'error',
        message: 'Could not export backup file.',
      });
    }
  };

  const handleImportFileChange = async (event: ChangeEvent<HTMLInputElement>): Promise<void> => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;

    try {
      const rawText = await file.text();
      const res = await onImportBackup(rawText);
      if (!res.ok) {
        setFeedback({
          kind: 'error',
          message: res.error ?? 'Backup file is invalid.',
        });
        return;
      }
      const warningNote =
        res.warnings.length > 0 ? ` (${res.warnings.length} warning(s))` : '';
      setFeedback({
        kind: 'success',
        message: `Imported ${res.importedCount} theorem record(s)${warningNote}.`,
      });
    } catch {
      setFeedback({
        kind: 'error',
        message: 'Could not read selected backup file.',
      });
    }
  };

  return (
    <div
      className="fixed inset-0 z-40 flex justify-end"
      role="dialog"
      aria-modal="true"
      aria-label="Curriculum map and review queue"
    >
      {/* Backdrop */}
      <div
        className="fixed inset-0 bg-black/40 backdrop-blur-[1px]"
        aria-hidden="true"
        onClick={onClose}
      />

      {/* Drawer Sheet */}
      <aside className="relative z-10 flex h-full w-full max-w-md flex-col border-l border-[var(--paper-border)] bg-[var(--paper-bg)] text-[var(--paper-ink)] shadow-xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-[var(--paper-border)] px-4 py-3">
          <h2 className="textbook-label text-[var(--paper-ink)]">
            Mathmate Index
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close curriculum drawer"
            className="font-ui flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg text-[var(--paper-muted)] transition-colors hover:bg-[var(--paper-card)] hover:text-[var(--paper-ink)]"
          >
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M18 6 6 18" />
              <path d="m6 6 12 12" />
            </svg>
          </button>
        </div>

        {/* Tabs */}
        <div
          role="tablist"
          aria-label="Drawer sections"
          className="font-ui grid grid-cols-2 border-b border-[var(--paper-border)] bg-[var(--paper-card)] px-3 pt-2 gap-2"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'map'}
            onClick={() => setActiveTab('map')}
            className={`min-h-[44px] rounded-t-lg border-b-2 px-3 py-2 text-sm font-medium transition-colors ${
              activeTab === 'map'
                ? 'border-[var(--paper-accent)] text-[var(--paper-accent)] bg-[var(--paper-bg)]'
                : 'border-transparent text-[var(--paper-muted)] hover:text-[var(--paper-ink)]'
            }`}
          >
            Curriculum Map
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'review'}
            onClick={() => setActiveTab('review')}
            className={`min-h-[44px] rounded-t-lg border-b-2 px-3 py-2 text-sm font-medium transition-colors ${
              activeTab === 'review'
                ? 'border-[var(--paper-accent)] text-[var(--paper-accent)] bg-[var(--paper-bg)]'
                : 'border-transparent text-[var(--paper-muted)] hover:text-[var(--paper-ink)]'
            }`}
          >
            Review Queue ({reviewQueue.length})
          </button>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto px-4 py-4">
          {activeTab === 'map' ? (
            <div className="space-y-2.5">
              {sections.map((section) => {
                const isExpanded = expandedSection === section.meta.key;
                const sectionTheorems =
                  isExpanded && section.total > 0
                    ? getSectionTheorems(theorems, section.meta.key)
                    : [];
                const pct =
                  section.total > 0
                    ? Math.round((section.solved / section.total) * 100)
                    : 0;

                return (
                  <div
                    key={section.meta.key}
                    className="rounded-xl border border-[var(--paper-border)] bg-[var(--paper-card)] overflow-hidden"
                  >
                    <button
                      type="button"
                      disabled={section.total === 0}
                      aria-expanded={section.total > 0 ? isExpanded : undefined}
                      onClick={() =>
                        setExpandedSection((prev) =>
                          prev === section.meta.key ? null : section.meta.key,
                        )
                      }
                      className="flex w-full min-h-[52px] flex-col gap-2 px-3.5 py-3 text-left transition-colors hover:bg-[var(--paper-elevated)] disabled:cursor-default disabled:opacity-75"
                    >
                      <div className="flex w-full items-start justify-between gap-2">
                        <div>
                          <div className="textbook-label text-[var(--paper-accent)]">
                            {section.meta.track === 'main' ? section.meta.shortLabel : 'Side Track'}
                          </div>
                          <div className="mt-0.5 text-[0.98rem] font-medium text-[var(--paper-ink)]">
                            {section.meta.displayName}
                          </div>
                        </div>

                        <div className="font-ui flex shrink-0 items-center gap-1.5 text-xs text-[var(--paper-muted)]">
                          {section.total === 0 ? (
                            <span>Coming soon · 0 theorems</span>
                          ) : (
                            <span>
                              {section.solved}/{section.total} solved
                            </span>
                          )}
                          {section.total > 0 ? (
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
                              className={`transition-transform ${isExpanded ? 'rotate-180' : ''}`}
                            >
                              <path d="m6 9 6 6 6-6" />
                            </svg>
                          ) : null}
                        </div>
                      </div>

                      {section.total > 0 ? (
                        <div className="w-full space-y-1">
                          <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--paper-border)]">
                            <div
                              className="h-full rounded-full bg-[var(--paper-accent)] transition-[width]"
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                          {(section.withHints > 0 || section.revisit > 0) ? (
                            <div className="font-ui flex gap-3 text-[11px] text-[var(--paper-muted)]">
                              {section.withHints > 0 ? (
                                <span>{section.withHints} with hints</span>
                              ) : null}
                              {section.revisit > 0 ? (
                                <span>{section.revisit} revisit</span>
                              ) : null}
                            </div>
                          ) : null}
                        </div>
                      ) : null}
                    </button>

                    {isExpanded && sectionTheorems.length > 0 ? (
                      <ul className="border-t border-[var(--paper-border)] bg-[var(--paper-bg)] divide-y divide-[var(--paper-border)]">
                        {sectionTheorems.map((t) => {
                          const rec = progress[t.id];
                          const status = rec?.status ?? 'unseen';
                          const isCurrent = t.id === activeTheoremId;
                          return (
                            <li key={t.id}>
                              <button
                                type="button"
                                onClick={() => handleJump(t.id)}
                                className={`flex w-full min-h-[44px] items-center justify-between gap-2 px-3.5 py-2.5 text-left transition-colors hover:bg-[var(--paper-card)] ${
                                  isCurrent ? 'bg-[var(--paper-accent-soft)]' : ''
                                }`}
                              >
                                <div className="min-w-0 flex-1">
                                  <div className="textbook-label text-[10px] text-[var(--paper-muted)]">
                                    {getTheoremNumberLabel(t)}
                                  </div>
                                  <div className="truncate text-sm text-[var(--paper-ink)]">
                                    <MathText text={t.title} />
                                  </div>
                                </div>
                                <StatusDot status={status} />
                              </button>
                            </li>
                          );
                        })}
                      </ul>
                    ) : null}
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="space-y-2.5">
              {reviewQueue.length === 0 ? (
                <div className="rounded-xl border border-[var(--paper-border)] bg-[var(--paper-card)] p-5 text-center">
                  <p className="text-base text-[var(--paper-ink)]">
                    No theorems queued for review.
                  </p>
                  <p className="font-ui mt-1.5 text-xs text-[var(--paper-muted)]">
                    Items marked Revisit or With Hints appear here whenever you want another pass—without blocking forward progress.
                  </p>
                </div>
              ) : (
                reviewQueue.map((t) => {
                  const status = progress[t.id]?.status ?? 'revisit';
                  const meta = getSectionMetaForTheorem(t);
                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => handleJump(t.id)}
                      className="flex w-full min-h-[52px] items-center justify-between gap-3 rounded-xl border border-[var(--paper-border)] bg-[var(--paper-card)] px-4 py-3 text-left transition-colors hover:border-[var(--paper-accent)] hover:bg-[var(--paper-elevated)]"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="textbook-label text-[10px] text-[var(--paper-muted)]">
                          {meta ? `${meta.shortLabel} · ` : ''}
                          {getTheoremNumberLabel(t)}
                        </div>
                        <div className="mt-0.5 text-[0.98rem] text-[var(--paper-ink)]">
                          <MathText text={t.title} />
                        </div>
                      </div>
                      <span
                        className={`font-ui shrink-0 rounded-full px-2.5 py-0.5 text-xs font-medium ${
                          status === 'revisit'
                            ? 'bg-[var(--paper-revisit-soft)] text-[var(--paper-revisit)]'
                            : 'bg-[var(--paper-accent-soft)] text-[var(--paper-accent)]'
                        }`}
                      >
                        {status === 'revisit' ? 'Revisit' : 'With Hints'}
                      </span>
                    </button>
                  );
                })
              )}
            </div>
          )}
        </div>

        {/* Backup Footer */}
        <div className="border-t border-[var(--paper-border)] bg-[var(--paper-card)] px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
          <div className="textbook-label mb-2 text-[var(--paper-muted)]">
            Local Backup
          </div>
          <div className="font-ui flex gap-2.5">
            <button
              type="button"
              onClick={handleExport}
              className="flex-1 min-h-[44px] rounded-lg border border-[var(--paper-border)] bg-[var(--paper-bg)] px-3 py-2 text-sm font-medium text-[var(--paper-ink)] transition-colors hover:border-[var(--paper-accent)] hover:text-[var(--paper-accent)]"
            >
              Export JSON
            </button>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="flex-1 min-h-[44px] rounded-lg border border-[var(--paper-border)] bg-[var(--paper-bg)] px-3 py-2 text-sm font-medium text-[var(--paper-ink)] transition-colors hover:border-[var(--paper-accent)] hover:text-[var(--paper-accent)]"
            >
              Import JSON
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept="application/json,.json"
              aria-label="Import backup JSON file"
              onChange={(e) => void handleImportFileChange(e)}
              className="sr-only"
            />
          </div>

          {feedback ? (
            <p
              role="status"
              className={`font-ui mt-2 text-xs ${
                feedback.kind === 'error'
                  ? 'text-[var(--paper-accent)]'
                  : 'text-[var(--paper-solved)]'
              }`}
            >
              {feedback.message}
            </p>
          ) : null}
        </div>
      </aside>
    </div>
  );
}

function StatusDot({ status }: { status: string }) {
  if (status === 'solved') {
    return (
      <span className="font-ui shrink-0 rounded-full bg-[var(--paper-solved-soft)] px-2 py-0.5 text-[11px] font-medium text-[var(--paper-solved)]">
        Solved
      </span>
    );
  }
  if (status === 'with-hints') {
    return (
      <span className="font-ui shrink-0 rounded-full bg-[var(--paper-accent-soft)] px-2 py-0.5 text-[11px] font-medium text-[var(--paper-accent)]">
        With Hints
      </span>
    );
  }
  if (status === 'revisit') {
    return (
      <span className="font-ui shrink-0 rounded-full bg-[var(--paper-revisit-soft)] px-2 py-0.5 text-[11px] font-medium text-[var(--paper-revisit)]">
        Revisit
      </span>
    );
  }
  return null;
}
