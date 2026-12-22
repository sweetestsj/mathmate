import {
  DEFAULT_APP_SETTINGS,
  FONT_SCALES,
  isThemeMode,
  THEOREM_STATUSES,
  type AppSettings,
  type BackupPayload,
  type FontScale,
  type HintTier,
  type ProgressMap,
  type ProgressRecord,
  type ThemeMode,
} from './types';
import { normalizeHintTier } from './hints';

export const BACKUP_SCHEMA_VERSION = 1 as const;

const VALID_STATUS_SET: ReadonlySet<string> = new Set(THEOREM_STATUSES);
const VALID_FONT_SCALE_SET: ReadonlySet<string> = new Set(FONT_SCALES);
export const FORBIDDEN_KEYS: ReadonlySet<string> = new Set([
  '__proto__',
  'constructor',
  'prototype',
  'toString',
  'valueOf',
  'hasOwnProperty',
  'isPrototypeOf',
  'propertyIsEnumerable',
  'toLocaleString',
]);

export function isForbiddenObjectKey(key: string): boolean {
  return FORBIDDEN_KEYS.has(key);
}

export interface ParseBackupOptions {
  knownTheoremIds?: ReadonlySet<string>;
}

export type ParseBackupResult =
  | {
      ok: true;
      payload: BackupPayload;
      warnings: string[];
      migratedFromVersion: number | null;
    }
  | {
      ok: false;
      error: string;
    };

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

export function sanitizeThemeMode(
  value: unknown,
  fallbackOrLegacyDarkMode: unknown = DEFAULT_APP_SETTINGS.theme,
): ThemeMode {
  if (isThemeMode(value)) {
    return value;
  }
  if (typeof fallbackOrLegacyDarkMode === 'boolean') {
    return fallbackOrLegacyDarkMode ? 'dark' : 'light';
  }
  if (isThemeMode(fallbackOrLegacyDarkMode)) {
    return fallbackOrLegacyDarkMode;
  }
  return DEFAULT_APP_SETTINGS.theme;
}

export function sanitizeFontScale(
  value: unknown,
  fallback: FontScale = DEFAULT_APP_SETTINGS.fontScale,
): FontScale {
  if (typeof value === 'string' && VALID_FONT_SCALE_SET.has(value)) {
    return value as FontScale;
  }
  if (typeof fallback === 'string' && VALID_FONT_SCALE_SET.has(fallback)) {
    return fallback;
  }
  return DEFAULT_APP_SETTINGS.fontScale;
}

export function sanitizeAppSettings(
  rawSettings: unknown,
  options: {
    knownTheoremIds?: ReadonlySet<string>;
    warnings?: string[];
    fallbackTopLevel?: Record<string, unknown>;
  } = {},
): AppSettings {
  const warnings = options.warnings;
  const fallback = options.fallbackTopLevel ?? {};
  const source = isPlainObject(rawSettings) ? rawSettings : fallback;

  const theme = sanitizeThemeMode(
    source.theme,
    typeof source.darkMode === 'boolean' ? source.darkMode : undefined,
  );

  let currentTheoremId: string | null = null;
  if (typeof source.currentTheoremId === 'string') {
    const trimmed = source.currentTheoremId.trim();
    if (trimmed.length > 0 && !FORBIDDEN_KEYS.has(trimmed)) {
      if (options.knownTheoremIds && !options.knownTheoremIds.has(trimmed)) {
        warnings?.push(`Cleared unknown currentTheoremId "${trimmed}"`);
      } else {
        currentTheoremId = trimmed;
      }
    }
  } else if (source.currentTheoremId !== undefined && source.currentTheoremId !== null) {
    warnings?.push('Reset invalid currentTheoremId to null');
  }

  const wakeLockPreferred =
    typeof source.wakeLockPreferred === 'boolean'
      ? source.wakeLockPreferred
      : DEFAULT_APP_SETTINGS.wakeLockPreferred;

  const fontScale = sanitizeFontScale(source.fontScale);

  return {
    theme,
    currentTheoremId,
    wakeLockPreferred,
    fontScale,
  };
}

function sanitizeTimestamp(value: unknown, fallback: number): number {
  if (typeof value === 'number' && Number.isFinite(value) && value >= 0) {
    const truncated = Math.trunc(value);
    return truncated === 0 ? 0 : truncated;
  }
  const normalizedFallback = Number.isFinite(fallback) && fallback >= 0 ? Math.trunc(fallback) : 0;
  return normalizedFallback === 0 ? 0 : normalizedFallback;
}

export function sanitizeProgressEntry(
  theoremId: string,
  rawEntry: unknown,
  fallbackTimestamp = 0,
  warnings?: string[],
): ProgressRecord | null {
  const trimmedId = typeof theoremId === 'string' ? theoremId.trim() : '';
  if (!trimmedId || FORBIDDEN_KEYS.has(trimmedId)) {
    return null;
  }

  // Legacy shorthand: progress[id] = "solved"
  if (typeof rawEntry === 'string') {
    if (VALID_STATUS_SET.has(rawEntry)) {
      warnings?.push(`Migrated shorthand progress entry for "${trimmedId}"`);
      return {
        status: rawEntry as ProgressRecord['status'],
        maxHintTier: 0,
        updatedAt: sanitizeTimestamp(fallbackTimestamp, 0),
      };
    }
    warnings?.push(`Stripped corrupt status "${rawEntry}" for "${trimmedId}"`);
    return null;
  }

  if (!isPlainObject(rawEntry)) {
    warnings?.push(`Stripped non-object progress entry for "${trimmedId}"`);
    return null;
  }

  const rawStatus = rawEntry.status;
  if (typeof rawStatus !== 'string' || !VALID_STATUS_SET.has(rawStatus)) {
    warnings?.push(`Stripped unknown/corrupt status for "${trimmedId}"`);
    return null;
  }

  const rawTier = rawEntry.maxHintTier !== undefined ? rawEntry.maxHintTier : rawEntry.hintTier;
  let maxHintTier: HintTier = 0;
  if (rawTier !== undefined) {
    if (typeof rawTier === 'number' && Number.isInteger(rawTier) && rawTier >= 0 && rawTier <= 4) {
      maxHintTier = (rawTier === 0 ? 0 : rawTier) as HintTier;
    } else {
      maxHintTier = normalizeHintTier(rawTier);
      warnings?.push(`Normalized invalid maxHintTier for "${trimmedId}"`);
    }
  }

  if (rawEntry.maxHintTier === undefined && rawEntry.hintTier !== undefined) {
    warnings?.push(`Migrated legacy hintTier field for "${trimmedId}"`);
  }

  const updatedAt = sanitizeTimestamp(rawEntry.updatedAt, fallbackTimestamp);

  return {
    status: rawStatus as ProgressRecord['status'],
    maxHintTier,
    updatedAt,
  };
}

export function sanitizeProgressMap(
  rawProgress: unknown,
  options: {
    knownTheoremIds?: ReadonlySet<string>;
    fallbackTimestamp?: number;
    warnings?: string[];
  } = {},
): ProgressMap {
  const progress: ProgressMap = {};
  if (!isPlainObject(rawProgress)) {
    return progress;
  }

  const fallbackTimestamp = sanitizeTimestamp(options.fallbackTimestamp, 0);
  const keys = Object.keys(rawProgress).sort((a, b) => {
    const aUntrimmed = a === a.trim() ? 0 : 1;
    const bUntrimmed = b === b.trim() ? 0 : 1;
    if (aUntrimmed !== bUntrimmed) return aUntrimmed - bUntrimmed;
    return a.localeCompare(b);
  });

  for (const key of keys) {
    const trimmed = key.trim();
    if (!trimmed || FORBIDDEN_KEYS.has(trimmed)) {
      options.warnings?.push('Ignored unsafe or empty theorem ID in backup');
      continue;
    }
    if (key !== trimmed) {
      if (Object.prototype.hasOwnProperty.call(progress, trimmed)) {
        options.warnings?.push(`Ignored untrimmed colliding progress key "${key}"`);
        continue;
      }
      options.warnings?.push(`Normalized untrimmed progress key "${key}"`);
    }
    if (options.knownTheoremIds && !options.knownTheoremIds.has(trimmed)) {
      options.warnings?.push(`Ignored unknown theorem ID "${trimmed}"`);
      continue;
    }
    const sanitized = sanitizeProgressEntry(
      trimmed,
      rawProgress[key],
      fallbackTimestamp,
      options.warnings,
    );
    if (sanitized) {
      progress[trimmed] = sanitized;
    }
  }

  return progress;
}

export function serializeBackup(input: {
  settings?: Partial<AppSettings> | null;
  progress?: Readonly<ProgressMap> | null;
  exportedAt?: number;
}): string {
  const exportedAt =
    input?.exportedAt !== undefined ? sanitizeTimestamp(input.exportedAt, Date.now()) : Date.now();

  const settings = sanitizeAppSettings(input?.settings);
  const progress = sanitizeProgressMap(input?.progress, {
    fallbackTimestamp: exportedAt,
  });

  const payload: BackupPayload = {
    version: BACKUP_SCHEMA_VERSION,
    exportedAt,
    settings,
    progress,
  };

  return JSON.stringify(payload, null, 2);
}

/**
 * Parses, validates, and migrates untrusted JSON strings or objects into a normalized v1 BackupPayload.
 * Never throws; always fails closed on invalid JSON, non-object payloads, or unsupported future versions.
 */
export function parseBackup(
  raw: unknown,
  options: ParseBackupOptions = {},
): ParseBackupResult {
  let parsed: unknown = raw;

  if (typeof raw === 'string') {
    if (raw.trim().length === 0) {
      return { ok: false, error: 'Backup JSON input is empty' };
    }
    try {
      parsed = JSON.parse(raw);
    } catch {
      return { ok: false, error: 'Invalid JSON syntax in backup' };
    }
  }

  if (!isPlainObject(parsed)) {
    return { ok: false, error: 'Backup payload must be a JSON object' };
  }

  const warnings: string[] = [];
  const rawVersion =
    parsed.version !== undefined ? parsed.version : parsed.schemaVersion;

  let migratedFromVersion: number | null = null;

  if (rawVersion === BACKUP_SCHEMA_VERSION) {
    migratedFromVersion = null;
  } else if (
    rawVersion === 0 ||
    (rawVersion === undefined &&
      ('progress' in parsed || 'settings' in parsed || 'records' in parsed))
  ) {
    migratedFromVersion = rawVersion === 0 ? 0 : 0;
    warnings.push('Migrated legacy backup format to schema version 1');
  } else {
    return {
      ok: false,
      error:
        rawVersion === undefined
          ? 'Unrecognized backup format: missing version and data fields'
          : `Unsupported backup schema version: ${String(rawVersion)}`,
    };
  }

  const exportedAt = sanitizeTimestamp(parsed.exportedAt, 0);

  if (
    parsed.settings !== undefined &&
    parsed.settings !== null &&
    !isPlainObject(parsed.settings)
  ) {
    return { ok: false, error: 'Backup settings field must be an object' };
  }

  const settings = sanitizeAppSettings(parsed.settings, {
    fallbackTopLevel: parsed,
    knownTheoremIds: options.knownTheoremIds,
    warnings,
  });

  const rawProgressSource =
    parsed.progress !== undefined ? parsed.progress : parsed.records;

  if (parsed.progress === undefined && parsed.records !== undefined) {
    warnings.push('Migrated legacy records map to progress');
  }

  let progress: ProgressMap = {};

  if (rawProgressSource !== undefined) {
    if (!isPlainObject(rawProgressSource)) {
      return { ok: false, error: 'Backup progress field must be an object' };
    }
    progress = sanitizeProgressMap(rawProgressSource, {
      knownTheoremIds: options.knownTheoremIds,
      fallbackTimestamp: exportedAt,
      warnings,
    });
  } else {
    warnings.push('Backup did not include a progress object; defaulted to empty progress');
  }

  return {
    ok: true,
    payload: {
      version: BACKUP_SCHEMA_VERSION,
      exportedAt,
      settings,
      progress,
    },
    warnings,
    migratedFromVersion,
  };
}
