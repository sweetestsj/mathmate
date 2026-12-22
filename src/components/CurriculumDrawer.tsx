import { useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import {
  getAxiomCategoryMeta,
  getTheoremsUsingAxiom,
  groupAxiomsByCategory,
} from '../core/axioms';
import {
  createTheoremIndex,
  getReviewQueue,
  getSectionKey,
  getSectionMetaForTheorem,
  getSectionsSummary,
  getSectionTheorems,
  getTheoremById,
  getTheoremNumberLabel,
} from '../core/curriculum';
import { searchCurriculum } from '../core/search';
import {
  ALL_AXIOM_CATEGORIES,
  FONT_SCALES,
  getThemeMeta,
  THEME_CATALOG,
  type AxiomCategory,
  type AxiomEntry,
  type FontScale,
  type ProgressMap,
  type SectionKey,
  type ThemeMode,
  type Theorem,
} from '../core/types';
import type { ImportBackupResult } from '../state/store';
import { MathText } from './MathText';

export interface CurriculumDrawerProps {
  open: boolean;
  theorems: readonly Theorem[];
  axioms?: readonly AxiomEntry[];
  progress: Readonly<ProgressMap>;
  activeTheoremId: string | null;
  activeAxiomId?: string | null;
  theme?: ThemeMode;
  onSelectTheme?: (theme: ThemeMode) => void;
  fontScale?: FontScale;
  onSelectFontScale?: (scale: FontScale) => void;
  onClose: () => void;
  onSelectTheorem: (theoremId: string) => void;
  onSelectAxiom?: (axiomId: string) => void;
  onOpenAllBedrocks?: () => void;
  onExportBackup: () => string;
  onImportBackup: (raw: unknown) => Promise<ImportBackupResult>;
}

const FONT_SCALE_META: Record<FontScale, { label: string; glyph: string; shortCode: string }> = {
  compact: { label: 'Compact', glyph: 'A−', shortCode: 'A-' },
  standard: { label: 'Standard', glyph: 'A', shortCode: 'A' },
  large: { label: 'Large', glyph: 'A+', shortCode: 'A+' },
};

type DrawerTab = 'map' | 'axioms' | 'review';

const EMPTY_AXIOMS: readonly AxiomEntry[] = [];
const DRAWER_SEARCH_LIMIT = 50;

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
  axioms = EMPTY_AXIOMS,
  progress,
  activeTheoremId,
  activeAxiomId = null,
  theme = 'light',
  onSelectTheme,
  fontScale = 'standard',
  onSelectFontScale,
  onClose,
  onSelectTheorem,
  onSelectAxiom,
  onOpenAllBedrocks,
  onExportBackup,
  onImportBackup,
}: CurriculumDrawerProps) {
  const [activeTab, setActiveTab] = useState<DrawerTab>('map');
  const [expandedSection, setExpandedSection] = useState<SectionKey | null>(() => {
    const current = getTheoremById(theorems, activeTheoremId);
    return current ? getSectionKey(current) : 'main-1';
  });
  const [expandedAxiomCategories, setExpandedAxiomCategories] = useState<
    ReadonlySet<AxiomCategory>
  >(() => new Set(ALL_AXIOM_CATEGORIES.map((c) => c.key)));
  const [searchQuery, setSearchQuery] = useState('');
  const [feedback, setFeedback] = useState<BackupFeedback | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const searchQueryRef = useRef('');
  searchQueryRef.current = searchQuery;

  const isSearching = searchQuery.trim().length > 0;
  const searchResults = useMemo(
    () =>
      isSearching
        ? searchCurriculum(searchQuery, theorems, axioms, DRAWER_SEARCH_LIMIT)
        : null,
    [isSearching, searchQuery, theorems, axioms],
  );

  const theoremIndex = useMemo(() => createTheoremIndex(theorems), [theorems]);
  const sections = useMemo(
    () => getSectionsSummary(theorems, progress),
    [theorems, progress],
  );
  const reviewQueue = useMemo(
    () => getReviewQueue(theorems, progress),
    [theorems, progress],
  );
  const axiomGroups = useMemo(() => groupAxiomsByCategory(axioms), [axioms]);
  const axiomUsageCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const axiom of axioms) {
      counts.set(
        axiom.id,
        getTheoremsUsingAxiom(axiom, theorems, theoremIndex, axioms).length,
      );
    }
    return counts;
  }, [axioms, theorems, theoremIndex]);

  // Sync default expanded section to active theorem whenever drawer opens, and reset search on close
  useEffect(() => {
    if (!open) {
      setSearchQuery('');
      return;
    }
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
        if (
          document.activeElement === searchInputRef.current &&
          searchQueryRef.current.length > 0
        ) {
          setSearchQuery('');
          return;
        }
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

  const handleClearSearch = (): void => {
    setSearchQuery('');
    searchInputRef.current?.focus();
  };

  const handleJump = (theoremId: string): void => {
    setSearchQuery('');
    onSelectTheorem(theoremId);
    onClose();
  };

  const handleJumpAxiom = (axiomId: string): void => {
    setSearchQuery('');
    onSelectAxiom?.(axiomId);
    onClose();
  };

  const handleOpenAllBedrocks = (): void => {
    setSearchQuery('');
    onOpenAllBedrocks?.();
    onClose();
  };

  const toggleAxiomCategory = (category: AxiomCategory): void => {
    setExpandedAxiomCategories((prev) => {
      const next = new Set(prev);
      if (next.has(category)) {
        next.delete(category);
      } else {
        next.add(category);
      }
      return next;
    });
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

        {/* Search Bar */}
        <div className="border-b border-[var(--paper-border)] bg-[var(--paper-card)] px-4 py-2.5">
          <div className="curriculum-search-pill flex items-center rounded-xl border border-[var(--paper-border)] bg-[var(--paper-bg)] transition-colors focus-within:border-[var(--paper-accent)]">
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
              className="pointer-events-none ml-3 shrink-0 text-[var(--paper-muted)]"
            >
              <circle cx="11" cy="11" r="8" />
              <path d="m21 21-4.3-4.3" />
            </svg>
            <input
              ref={searchInputRef}
              type="search"
              inputMode="search"
              autoComplete="off"
              autoCorrect="off"
              autoCapitalize="off"
              spellCheck={false}
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              aria-label="Search theorems and axioms"
              placeholder={`Search ${theorems.length} theorems & ${axioms.length} axioms (e.g. 4.10, Sylow, Cauchy)…`}
              className="curriculum-search-input font-ui min-h-[44px] min-w-0 flex-1 rounded-xl bg-transparent pl-2.5 pr-2 py-2 text-sm text-[var(--paper-ink)] placeholder:text-[var(--paper-muted)] [&::-webkit-search-cancel-button]:hidden [&::-webkit-search-decoration]:hidden"
            />
            {searchQuery.length > 0 ? (
              <button
                type="button"
                onClick={handleClearSearch}
                aria-label="Clear search"
                className="font-ui flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-r-xl text-[var(--paper-muted)] transition-colors hover:text-[var(--paper-ink)]"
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
                >
                  <path d="M18 6 6 18" />
                  <path d="m6 6 12 12" />
                </svg>
              </button>
            ) : (
              <div className="w-2 shrink-0" aria-hidden="true" />
            )}
          </div>
        </div>

        {/* Tabs */}
        {!isSearching ? (
          <div
            role="tablist"
            aria-label="Drawer sections"
            className="font-ui grid grid-cols-3 border-b border-[var(--paper-border)] bg-[var(--paper-card)] px-2 pt-2 gap-1"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'map'}
              onClick={() => setActiveTab('map')}
              className={`min-h-[44px] whitespace-nowrap rounded-t-lg border-b-2 px-1.5 py-2 text-[0.8rem] sm:text-sm font-medium transition-colors ${
                activeTab === 'map'
                  ? 'border-[var(--paper-accent)] text-[var(--paper-accent)] bg-[var(--paper-bg)]'
                  : 'border-transparent text-[var(--paper-muted)] hover:text-[var(--paper-ink)]'
              }`}
            >
              Curriculum
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'axioms'}
              onClick={() => setActiveTab('axioms')}
              className={`min-h-[44px] whitespace-nowrap rounded-t-lg border-b-2 px-1.5 py-2 text-[0.8rem] sm:text-sm font-medium transition-colors ${
                activeTab === 'axioms'
                  ? 'border-[var(--paper-accent)] text-[var(--paper-accent)] bg-[var(--paper-bg)]'
                  : 'border-transparent text-[var(--paper-muted)] hover:text-[var(--paper-ink)]'
              }`}
            >
              Axioms ({axioms.length})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'review'}
              onClick={() => setActiveTab('review')}
              className={`min-h-[44px] whitespace-nowrap rounded-t-lg border-b-2 px-1.5 py-2 text-[0.8rem] sm:text-sm font-medium transition-colors ${
                activeTab === 'review'
                  ? 'border-[var(--paper-accent)] text-[var(--paper-accent)] bg-[var(--paper-bg)]'
                  : 'border-transparent text-[var(--paper-muted)] hover:text-[var(--paper-ink)]'
              }`}
            >
              Review ({reviewQueue.length})
            </button>
          </div>
        ) : null}

        {/* Scrollable Content */}
        <div className="flex-1 overflow-x-hidden overflow-y-auto px-4 py-4">
          {isSearching && searchResults ? (
            <div className="space-y-4">
              {searchResults.totalCount === 0 ? (
                <div
                  role="status"
                  className="rounded-xl border border-[var(--paper-border)] bg-[var(--paper-card)] p-5 text-center"
                >
                  <p className="text-base break-words text-[var(--paper-ink)]">
                    No matching theorems or axioms for &ldquo;{searchResults.query}&rdquo;.
                  </p>
                  <p className="font-ui mt-1.5 text-xs text-[var(--paper-muted)]">
                    Try a theorem number like 4.10 or LA 19, a name like Sylow or Hopital, or a topic like compactness.
                  </p>
                  <button
                    type="button"
                    onClick={handleClearSearch}
                    className="font-ui mt-4 inline-flex min-h-[44px] items-center justify-center rounded-lg border border-[var(--paper-border)] bg-[var(--paper-bg)] px-4 py-2 text-sm font-medium text-[var(--paper-ink)] transition-colors hover:border-[var(--paper-accent)] hover:text-[var(--paper-accent)]"
                  >
                    Clear search
                  </button>
                </div>
              ) : (
                <>
                  {searchResults.theorems.length > 0 ? (
                    <section aria-labelledby="drawer-search-theorems-heading">
                      <h3
                        id="drawer-search-theorems-heading"
                        className="textbook-label mb-2 px-0.5 text-[var(--paper-muted)]"
                      >
                        Theorems ({searchResults.theorems.length})
                      </h3>
                      <ul className="divide-y divide-[var(--paper-border)] overflow-hidden rounded-xl border border-[var(--paper-border)] bg-[var(--paper-card)]">
                        {searchResults.theorems.map(({ theorem: t }) => {
                          const rec = progress[t.id];
                          const status = rec?.status ?? 'unseen';
                          const meta = getSectionMetaForTheorem(t);
                          const isCurrent = t.id === activeTheoremId;
                          return (
                            <li key={t.id}>
                              <button
                                type="button"
                                onClick={() => handleJump(t.id)}
                                className={`flex w-full min-h-[52px] items-center justify-between gap-2.5 px-3.5 py-2.5 text-left transition-colors hover:bg-[var(--paper-elevated)] ${
                                  isCurrent ? 'bg-[var(--paper-accent-soft)]' : ''
                                }`}
                              >
                                <div className="min-w-0 flex-1">
                                  <div className="textbook-label flex flex-wrap items-center gap-x-1.5 text-[10px] text-[var(--paper-muted)]">
                                    <span className="text-[var(--paper-accent)]">
                                      {getTheoremNumberLabel(t)}
                                    </span>
                                    {meta ? (
                                      <>
                                        <span aria-hidden="true">·</span>
                                        <span>{meta.shortLabel}</span>
                                      </>
                                    ) : null}
                                  </div>
                                  <div className="mt-0.5 break-words text-sm leading-snug text-[var(--paper-ink)]">
                                    <MathText text={t.title} />
                                  </div>
                                </div>
                                <StatusDot status={status} />
                              </button>
                            </li>
                          );
                        })}
                      </ul>
                    </section>
                  ) : null}

                  {searchResults.axioms.length > 0 ? (
                    <section aria-labelledby="drawer-search-axioms-heading">
                      <h3
                        id="drawer-search-axioms-heading"
                        className="textbook-label mb-2 px-0.5 text-[var(--paper-muted)]"
                      >
                        Bedrock Axioms ({searchResults.axioms.length})
                      </h3>
                      <ul className="divide-y divide-[var(--paper-border)] overflow-hidden rounded-xl border border-[var(--paper-border)] bg-[var(--paper-card)]">
                        {searchResults.axioms.map(({ axiom }) => {
                          const catMeta = getAxiomCategoryMeta(axiom.category);
                          const isCurrent = axiom.id === activeAxiomId;
                          return (
                            <li key={axiom.id}>
                              <button
                                type="button"
                                onClick={() => handleJumpAxiom(axiom.id)}
                                className={`flex w-full min-h-[48px] items-center justify-between gap-2.5 px-3.5 py-2.5 text-left transition-colors hover:bg-[var(--paper-elevated)] ${
                                  isCurrent ? 'bg-[var(--paper-accent-soft)]' : ''
                                }`}
                              >
                                <div className="flex min-w-0 flex-1 items-start gap-2">
                                  <span
                                    className={`font-ui mt-0.5 shrink-0 rounded-full px-1.5 py-0.5 text-[9px] font-semibold tracking-wider ${
                                      axiom.kind === 'axiom'
                                        ? 'bg-[var(--paper-accent-soft)] text-[var(--paper-accent)]'
                                        : 'border border-[var(--paper-border)] bg-[var(--paper-bg)] text-[var(--paper-muted)]'
                                    }`}
                                  >
                                    {axiom.kind === 'axiom' ? 'AXIOM' : 'DEF'}
                                  </span>
                                  <span className="min-w-0 flex-1 break-words text-sm leading-snug text-[var(--paper-ink)]">
                                    <MathText text={axiom.title} />
                                  </span>
                                </div>
                                <span className="font-ui shrink-0 whitespace-nowrap text-[11px] text-[var(--paper-muted)]">
                                  {catMeta?.shortLabel ?? axiom.category}
                                </span>
                              </button>
                            </li>
                          );
                        })}
                      </ul>
                    </section>
                  ) : null}

                  {searchResults.totalCount >
                  searchResults.theorems.length + searchResults.axioms.length ? (
                    <p className="font-ui px-0.5 text-center text-xs text-[var(--paper-muted)]">
                      Showing top {searchResults.theorems.length + searchResults.axioms.length} of{' '}
                      {searchResults.totalCount} matches. Type more to narrow results.
                    </p>
                  ) : null}
                </>
              )}
            </div>
          ) : activeTab === 'map' ? (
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
          ) : activeTab === 'axioms' ? (
            <div className="space-y-3">
              <p className="font-ui text-xs leading-relaxed text-[var(--paper-muted)] px-0.5">
                Bedrock axioms and foundational definitions taken without further proof.
              </p>

              {axioms.length > 0 && onOpenAllBedrocks ? (
                <button
                  type="button"
                  onClick={handleOpenAllBedrocks}
                  aria-label="Browse All Bedrocks & Axioms"
                  className="font-ui flex w-full min-h-[44px] items-center justify-between gap-2 rounded-xl border border-[var(--paper-accent)]/35 bg-[var(--paper-accent-soft)] px-3.5 py-2.5 text-left text-sm font-medium text-[var(--paper-accent)] transition-colors hover:border-[var(--paper-accent)] hover:bg-[var(--paper-card)]"
                >
                  <span>Browse All Bedrocks &amp; Axioms</span>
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
                    <path d="M5 12h14" />
                    <path d="m12 5 7 7-7 7" />
                  </svg>
                </button>
              ) : null}

              {axiomGroups.length === 0 || axioms.length === 0 ? (
                <div className="rounded-xl border border-[var(--paper-border)] bg-[var(--paper-card)] p-5 text-center">
                  <p className="text-base text-[var(--paper-ink)]">
                    No axioms pack loaded.
                  </p>
                </div>
              ) : (
                axiomGroups.map((group) => {
                  if (group.axioms.length === 0) return null;
                  const isExpanded = expandedAxiomCategories.has(group.meta.key);
                  return (
                    <div
                      key={group.meta.key}
                      className="rounded-xl border border-[var(--paper-border)] bg-[var(--paper-card)] overflow-hidden"
                    >
                      <button
                        type="button"
                        aria-expanded={isExpanded}
                        onClick={() => toggleAxiomCategory(group.meta.key)}
                        className="flex w-full min-h-[48px] items-center justify-between gap-2 px-3.5 py-2.5 text-left transition-colors hover:bg-[var(--paper-elevated)]"
                      >
                        <div className="min-w-0">
                          <div className="textbook-label text-[var(--paper-accent)]">
                            {group.meta.displayName}
                          </div>
                          <div className="font-ui mt-0.5 text-[11px] text-[var(--paper-muted)]">
                            {group.axioms.length}{' '}
                            {group.axioms.length === 1 ? 'entry' : 'entries'}
                          </div>
                        </div>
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
                            isExpanded ? 'rotate-180' : ''
                          }`}
                        >
                          <path d="m6 9 6 6 6-6" />
                        </svg>
                      </button>

                      {isExpanded ? (
                        <ul className="border-t border-[var(--paper-border)] bg-[var(--paper-bg)] divide-y divide-[var(--paper-border)]">
                          {group.axioms.map((axiom) => {
                            const useCount = axiomUsageCounts.get(axiom.id) ?? 0;
                            const isCurrent = axiom.id === activeAxiomId;
                            return (
                              <li key={axiom.id}>
                                <button
                                  type="button"
                                  onClick={() => handleJumpAxiom(axiom.id)}
                                  className={`flex w-full min-h-[44px] items-center justify-between gap-2 px-3.5 py-2.5 text-left transition-colors hover:bg-[var(--paper-card)] ${
                                    isCurrent ? 'bg-[var(--paper-accent-soft)]' : ''
                                  }`}
                                >
                                  <div className="flex min-w-0 flex-1 items-center gap-2">
                                    <span
                                      className={`font-ui shrink-0 rounded-full px-1.5 py-0.5 text-[9px] font-semibold tracking-wider ${
                                        axiom.kind === 'axiom'
                                          ? 'bg-[var(--paper-accent-soft)] text-[var(--paper-accent)]'
                                          : 'border border-[var(--paper-border)] bg-[var(--paper-card)] text-[var(--paper-muted)]'
                                      }`}
                                    >
                                      {axiom.kind === 'axiom' ? 'AXIOM' : 'DEF'}
                                    </span>
                                    <span className="truncate text-sm text-[var(--paper-ink)]">
                                      <MathText text={axiom.title} />
                                    </span>
                                  </div>
                                  <span className="font-ui shrink-0 whitespace-nowrap text-[11px] text-[var(--paper-muted)]">
                                    {useCount > 0
                                      ? `${useCount} ${useCount === 1 ? 'use' : 'uses'}`
                                      : 'Core'}
                                  </span>
                                </button>
                              </li>
                            );
                          })}
                        </ul>
                      ) : null}
                    </div>
                  );
                })
              )}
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

        {/* Theme, Reading Size & Backup Footer */}
        <div className="border-t border-[var(--paper-border)] bg-[var(--paper-card)] px-4 py-2.5 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
          {onSelectTheme ? (
            <div className="mb-2.5 border-b border-[var(--paper-border)] pb-2.5">
              <div className="mb-1.5 flex items-center justify-between gap-2">
                <span className="textbook-label text-[var(--paper-muted)]">
                  Theme
                </span>
                <span className="font-ui text-xs text-[var(--paper-muted)]">
                  {getThemeMeta(theme).label}
                </span>
              </div>
              <div
                role="group"
                aria-label="Theme"
                className="font-ui grid grid-cols-3 gap-1.5"
              >
                {THEME_CATALOG.map((meta) => {
                  const active = theme === meta.id;
                  return (
                    <button
                      key={meta.id}
                      type="button"
                      aria-label={`${meta.label} theme`}
                      aria-pressed={active}
                      onClick={() => onSelectTheme(meta.id)}
                      className={`flex min-h-[44px] min-w-0 items-center justify-center gap-1 rounded-lg border px-1.5 py-2 text-[0.72rem] font-medium transition-colors ${
                        active
                          ? 'border-[var(--paper-accent)] bg-[var(--paper-accent-soft)] text-[var(--paper-accent)]'
                          : 'border-[var(--paper-border)] bg-[var(--paper-bg)] text-[var(--paper-ink)] hover:border-[var(--paper-accent)] hover:text-[var(--paper-accent)]'
                      }`}
                    >
                      <span
                        aria-hidden="true"
                        className="relative h-3.5 w-3.5 shrink-0 overflow-hidden rounded-full border border-[var(--paper-ink)]/25"
                        style={{ backgroundColor: meta.bg }}
                      >
                        <span
                          className="absolute inset-y-0 right-0 w-1/2"
                          style={{ backgroundColor: meta.accent }}
                        />
                      </span>
                      <span className="truncate">{meta.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          ) : null}

          {onSelectFontScale ? (
            <div className="mb-2.5 border-b border-[var(--paper-border)] pb-2.5">
              <div className="mb-1.5 flex items-center justify-between gap-2">
                <span className="textbook-label text-[var(--paper-muted)]">
                  Reading Size
                </span>
                <span className="font-ui text-xs text-[var(--paper-muted)]">
                  {FONT_SCALE_META[fontScale].label}
                </span>
              </div>
              <div
                role="group"
                aria-label="Reading size"
                className="font-ui grid grid-cols-3 gap-1.5"
              >
                {FONT_SCALES.map((scale) => {
                  const active = fontScale === scale;
                  const meta = FONT_SCALE_META[scale];
                  return (
                    <button
                      key={scale}
                      type="button"
                      aria-label={`${meta.label} reading size (${meta.shortCode})`}
                      aria-pressed={active}
                      onClick={() => onSelectFontScale(scale)}
                      className={`min-h-[44px] rounded-lg border px-2 py-2 text-sm font-medium transition-colors ${
                        active
                          ? 'border-[var(--paper-accent)] bg-[var(--paper-accent-soft)] text-[var(--paper-accent)]'
                          : 'border-[var(--paper-border)] bg-[var(--paper-bg)] text-[var(--paper-ink)] hover:border-[var(--paper-accent)] hover:text-[var(--paper-accent)]'
                      }`}
                    >
                      <span aria-hidden="true">{meta.glyph}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          ) : null}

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
