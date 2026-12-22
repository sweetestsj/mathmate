export type TrackId =
  | 'main'
  | 'linear-algebra'
  | 'number-theory'
  | 'abstract-algebra'
  | 'topology';

export const TRACK_IDS: readonly TrackId[] = [
  'main',
  'linear-algebra',
  'number-theory',
  'abstract-algebra',
  'topology',
] as const;

export interface TheoremDefinition {
  term: string;
  body: string;
  theoremId?: string;
}

export interface Theorem {
  id: string;
  track: TrackId;
  level: number;
  order: number;
  title: string;
  tags: string[];
  prerequisites: string[];
  statement: string;
  definitions: TheoremDefinition[];
  hints: [string, string, string];
  proof: string;
  examProof?: string;
  takeaway: string;
}

export interface CurriculumPack {
  packId: string;
  track: TrackId;
  level: number;
  title: string;
  theorems: Theorem[];
}

export type AxiomCategory =
  | 'logic'
  | 'integers'
  | 'sets'
  | 'analysis'
  | 'structures';

export const AXIOM_CATEGORIES: readonly AxiomCategory[] = [
  'logic',
  'integers',
  'sets',
  'analysis',
  'structures',
] as const;

export type AxiomKind = 'axiom' | 'definition';

export const AXIOM_KINDS: readonly AxiomKind[] = ['axiom', 'definition'] as const;

export interface AxiomCategoryMeta {
  key: AxiomCategory;
  displayName: string;
  shortLabel: string;
  description: string;
}

export const ALL_AXIOM_CATEGORIES: readonly AxiomCategoryMeta[] = [
  {
    key: 'logic',
    displayName: 'Logic & Proof Rules',
    shortLabel: 'Logic',
    description: 'Foundational inference rules, induction principles, and counting axioms.',
  },
  {
    key: 'integers',
    displayName: 'Integers & Arithmetic',
    shortLabel: 'Integers',
    description: 'Parity, closure, divisibility, primes, modular arithmetic, and rationals.',
  },
  {
    key: 'sets',
    displayName: 'Sets, Functions & Relations',
    shortLabel: 'Sets',
    description: 'Extensionality, operations, maps, equivalence relations, and countability.',
  },
  {
    key: 'analysis',
    displayName: 'Real Analysis & Ordered Field',
    shortLabel: 'Analysis',
    description: 'Ordered field axioms, completeness, limits, continuity, calculus, and series.',
  },
  {
    key: 'structures',
    displayName: 'Algebra, Metric & Topology',
    shortLabel: 'Structures',
    description: 'Vector spaces, inner products, groups, rings, metrics, topologies, and measures.',
  },
] as const;

export interface AxiomEntry {
  id: string;
  category: AxiomCategory;
  order: number;
  kind: AxiomKind;
  title: string;
  aliases: string[];
  statement: string;
  intuition: string;
  tags: string[];
}

export interface AxiomsPack {
  packId: string;
  title: string;
  axioms: AxiomEntry[];
}

export type SectionKey =
  | 'main-1'
  | 'main-2'
  | 'main-3'
  | 'main-4'
  | 'main-5'
  | 'main-6'
  | 'main-7'
  | 'main-8'
  | 'linear-algebra'
  | 'number-theory'
  | 'abstract-algebra'
  | 'topology';

export interface SectionMeta {
  key: SectionKey;
  track: TrackId;
  level: number;
  displayName: string;
  shortLabel: string;
  compactCode: string;
  targetCount: number;
  topicsSummary: string;
}

export const ALL_SECTIONS: readonly SectionMeta[] = [
  {
    key: 'main-1',
    track: 'main',
    level: 1,
    displayName: 'Proof Foundations',
    shortLabel: 'Main · Lv. 1',
    compactCode: 'Lv. 1',
    targetCount: 35,
    topicsSummary:
      'Direct proof, parity, divisibility, contrapositive, contradiction, sets/functions, weak & strong induction.',
  },
  {
    key: 'main-2',
    track: 'main',
    level: 2,
    displayName: 'Inequalities & Combinatorics',
    shortLabel: 'Main · Lv. 2',
    compactCode: 'Lv. 2',
    targetCount: 35,
    topicsSummary:
      'AM-GM, Cauchy–Schwarz, triangle inequality, telescoping sums, binomial identities, pigeonhole principle.',
  },
  {
    key: 'main-3',
    track: 'main',
    level: 3,
    displayName: 'Calculus I',
    shortLabel: 'Main · Lv. 3',
    compactCode: 'Lv. 3',
    targetCount: 40,
    topicsSummary:
      'ε-N limits, ε-δ limits, limit laws, Squeeze Theorem, algebraic & sequential continuity.',
  },
  {
    key: 'main-4',
    track: 'main',
    level: 4,
    displayName: 'Calculus II',
    shortLabel: 'Main · Lv. 4',
    compactCode: 'Lv. 4',
    targetCount: 45,
    topicsSummary:
      "IVT, EVT, Rolle's, Mean Value Theorem, monotonicity & convexity, L'Hôpital's Rule, Darboux/Riemann sums, FTC.",
  },
  {
    key: 'main-5',
    track: 'main',
    level: 5,
    displayName: 'Infinite Series & Taylor',
    shortLabel: 'Main · Lv. 5',
    compactCode: 'Lv. 5',
    targetCount: 35,
    topicsSummary:
      'Comparison, ratio/root, alternating, integral tests, absolute vs. conditional convergence, radius of convergence, Taylor remainder.',
  },
  {
    key: 'main-6',
    track: 'main',
    level: 6,
    displayName: 'Undergrad Real Analysis',
    shortLabel: 'Main · Lv. 6',
    compactCode: 'Lv. 6',
    targetCount: 45,
    topicsSummary:
      'Completeness (sup/inf), Bolzano–Weierstrass, Cauchy sequences, Heine–Borel, compactness, uniform continuity, uniform convergence & limit interchanges.',
  },
  {
    key: 'main-7',
    track: 'main',
    level: 7,
    displayName: 'Multivariable & Metric Spaces',
    shortLabel: 'Main · Lv. 7',
    compactCode: 'Lv. 7',
    targetCount: 35,
    topicsSummary:
      'Metric topologies, completeness, Banach Fixed-Point Theorem, norms/inner products, total derivative & chain rule in R^n, Arzelà–Ascoli.',
  },
  {
    key: 'main-8',
    track: 'main',
    level: 8,
    displayName: 'Entry-Level Grad Analysis',
    shortLabel: 'Main · Lv. 8',
    compactCode: 'Lv. 8',
    targetCount: 35,
    topicsSummary:
      'σ-algebras, outer measure, Fatou’s Lemma, Monotone & Dominated Convergence, L^p inequalities (Hölder/Minkowski), Stone–Weierstrass, intro Banach/Hilbert theorems.',
  },
  {
    key: 'linear-algebra',
    track: 'linear-algebra',
    level: 1,
    displayName: 'Linear Algebra',
    shortLabel: 'Linear Algebra',
    compactCode: 'LA',
    targetCount: 45,
    topicsSummary:
      'Vector spaces, linear independence & basis, Rank-Nullity, determinants, eigenvalues & diagonalization, inner product spaces, Spectral Theorem & SVD.',
  },
  {
    key: 'number-theory',
    track: 'number-theory',
    level: 1,
    displayName: 'Number Theory',
    shortLabel: 'Number Theory',
    compactCode: 'NT',
    targetCount: 40,
    topicsSummary:
      'Divisibility & Euclidean algorithm, unique factorization, modular arithmetic & CRT, Fermat/Euler/Wilson, primitive roots, quadratic reciprocity, Diophantine proofs.',
  },
  {
    key: 'abstract-algebra',
    track: 'abstract-algebra',
    level: 1,
    displayName: 'Abstract Algebra',
    shortLabel: 'Abstract Algebra',
    compactCode: 'AA',
    targetCount: 45,
    topicsSummary:
      'Groups & subgroups, cyclic/permutation groups, Lagrange & Cayley, normal subgroups & Isomorphism Theorems, Sylow theorems, rings, ideals, PIDs/UFDs, fields & Galois intro.',
  },
  {
    key: 'topology',
    track: 'topology',
    level: 1,
    displayName: 'General Topology',
    shortLabel: 'General Topology',
    compactCode: 'TOP',
    targetCount: 40,
    topicsSummary:
      'Topologies & bases, subspace/product/quotient spaces, continuity & homeomorphisms, connectedness & path-connectedness, compactness (Tube Lemma, Tychonoff), separation axioms (Urysohn, Tietze).',
  },
] as const;

export type TheoremStatus = 'unseen' | 'revisit' | 'with-hints' | 'solved';

export const THEOREM_STATUSES: readonly TheoremStatus[] = [
  'unseen',
  'revisit',
  'with-hints',
  'solved',
] as const;

export type HintTier = 0 | 1 | 2 | 3 | 4;

export interface ProgressRecord {
  status: TheoremStatus;
  maxHintTier: HintTier;
  updatedAt: number;
}

export type ProgressMap = Record<string, ProgressRecord>;

export interface SectionSummary {
  meta: SectionMeta;
  total: number;
  unseen: number;
  revisit: number;
  withHints: number;
  solved: number;
  attempted: number;
}

export type ThemeMode = 'light' | 'sepia' | 'chalk' | 'dark' | 'blackboard' | 'midnight';

export const THEME_MODES: readonly ThemeMode[] = [
  'light',
  'sepia',
  'chalk',
  'dark',
  'blackboard',
  'midnight',
] as const;

export interface ThemeMeta {
  readonly id: ThemeMode;
  readonly label: string;
  readonly family: 'light' | 'dark';
  readonly bg: string;
  readonly card: string;
  readonly ink: string;
  readonly accent: string;
}

export const THEME_CATALOG: readonly ThemeMeta[] = [
  {
    id: 'light',
    label: 'Paper',
    family: 'light',
    bg: '#FBF8F1',
    card: '#F4EFE4',
    ink: '#241E17',
    accent: '#8C3B2B',
  },
  {
    id: 'sepia',
    label: 'Sepia',
    family: 'light',
    bg: '#F2E8D5',
    card: '#EAE0CB',
    ink: '#2B2118',
    accent: '#7A3224',
  },
  {
    id: 'chalk',
    label: 'Crisp',
    family: 'light',
    bg: '#FAFBFD',
    card: '#F2F4F8',
    ink: '#1A202C',
    accent: '#2B4C7E',
  },
  {
    id: 'dark',
    label: 'Charcoal',
    family: 'dark',
    bg: '#191714',
    card: '#221F1B',
    ink: '#ECE5D8',
    accent: '#D9826C',
  },
  {
    id: 'blackboard',
    label: 'Chalkboard',
    family: 'dark',
    bg: '#14211C',
    card: '#1B2B25',
    ink: '#E9EFEA',
    accent: '#D4B46A',
  },
  {
    id: 'midnight',
    label: 'Midnight',
    family: 'dark',
    bg: '#11151E',
    card: '#181E2B',
    ink: '#E4E8F1',
    accent: '#7EA2D6',
  },
] as const;

const THEME_META_BY_ID: ReadonlyMap<ThemeMode, ThemeMeta> = new Map(
  THEME_CATALOG.map((meta) => [meta.id, meta]),
);

const DEFAULT_THEME_META: ThemeMeta = THEME_CATALOG[0]!;

export function isThemeMode(value: unknown): value is ThemeMode {
  return typeof value === 'string' && THEME_META_BY_ID.has(value as ThemeMode);
}

export function getThemeMeta(theme: ThemeMode): ThemeMeta {
  return THEME_META_BY_ID.get(theme) ?? DEFAULT_THEME_META;
}

export function isDarkTheme(theme: ThemeMode): boolean {
  return getThemeMeta(theme).family === 'dark';
}

export function getOppositeFamilyTheme(current: ThemeMode): ThemeMode {
  return isDarkTheme(current) ? 'light' : 'dark';
}

export type FontScale = 'compact' | 'standard' | 'large';

export const FONT_SCALES: readonly FontScale[] = [
  'compact',
  'standard',
  'large',
] as const;

export interface AppSettings {
  theme: ThemeMode;
  currentTheoremId: string | null;
  wakeLockPreferred: boolean;
  fontScale: FontScale;
}

export const DEFAULT_APP_SETTINGS: Readonly<AppSettings> = {
  theme: 'light',
  currentTheoremId: null,
  wakeLockPreferred: false,
  fontScale: 'standard',
};

export interface BackupPayload {
  version: 1;
  exportedAt: number;
  settings: AppSettings;
  progress: ProgressMap;
}
