import { describe, expect, it } from 'vitest';
import {
  BACKUP_SCHEMA_VERSION,
  parseBackup,
  sanitizeFontScale,
  sanitizeThemeMode,
  serializeBackup,
} from '../../src/core/backup';
import {
  getOppositeFamilyTheme,
  getThemeMeta,
  isDarkTheme,
  isThemeMode,
  THEME_CATALOG,
  THEME_MODES,
  type AppSettings,
  type ProgressMap,
} from '../../src/core/types';

describe('backup serializer and fail-closed parser', () => {
  it('roundtrips v1 backup deterministically with sorted progress keys', () => {
    const settings: AppSettings = {
      theme: 'dark',
      currentTheoremId: 'main-lv1-02',
      wakeLockPreferred: true,
      fontScale: 'large',
    };
    const progress: ProgressMap = {
      'main-lv1-02': { status: 'revisit', maxHintTier: 2, updatedAt: 2000 },
      'main-lv1-01': { status: 'solved', maxHintTier: 0, updatedAt: 1000 },
    };

    const json = serializeBackup({ settings, progress, exportedAt: 1700000000000 });
    const parsed = parseBackup(json);

    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    expect(parsed.migratedFromVersion).toBeNull();
    expect(parsed.warnings).toEqual([]);
    expect(parsed.payload).toEqual({
      version: BACKUP_SCHEMA_VERSION,
      exportedAt: 1700000000000,
      settings,
      progress: {
        'main-lv1-01': { status: 'solved', maxHintTier: 0, updatedAt: 1000 },
        'main-lv1-02': { status: 'revisit', maxHintTier: 2, updatedAt: 2000 },
      },
    });
    expect(Object.keys(parsed.payload.progress)).toEqual(['main-lv1-01', 'main-lv1-02']);
  });

  it('fails closed without throwing on invalid JSON, non-objects, and unsupported versions', () => {
    expect(parseBackup('')).toMatchObject({ ok: false });
    expect(parseBackup('{not valid json')).toMatchObject({ ok: false });
    expect(parseBackup('[]')).toMatchObject({ ok: false });
    expect(parseBackup('42')).toMatchObject({ ok: false });
    expect(parseBackup(null)).toMatchObject({ ok: false });
    expect(parseBackup(undefined)).toMatchObject({ ok: false });
    expect(parseBackup(new Date())).toMatchObject({ ok: false });
    expect(parseBackup({})).toMatchObject({ ok: false });
    expect(parseBackup({ foo: 'bar' })).toMatchObject({ ok: false });
    expect(parseBackup({ version: 2, progress: {} })).toMatchObject({ ok: false });
    expect(parseBackup({ version: -1, progress: {} })).toMatchObject({ ok: false });
    expect(parseBackup({ version: 1, progress: 'corrupt' })).toMatchObject({ ok: false });
    expect(parseBackup({ version: 1, progress: null })).toMatchObject({ ok: false });
    expect(parseBackup({ version: 1, settings: [] })).toMatchObject({ ok: false });
  });

  it('strips unknown/corrupt progress statuses and prevents prototype pollution', () => {
    const rawJson = JSON.stringify({
      version: 1,
      exportedAt: 5000,
      settings: { theme: 'neon', currentTheoremId: 123, wakeLockPreferred: 'yes', fontScale: 'giant' },
      progress: {
        'main-lv1-01': { status: 'solved', maxHintTier: 3, updatedAt: 1234 },
        'main-lv1-02': { status: 'unknown-status', maxHintTier: 1, updatedAt: 1234 },
        'main-lv1-03': { status: 999 },
        'main-lv1-04': null,
        'main-lv1-05': { status: 'with-hints', maxHintTier: 99, updatedAt: -5 },
        '__proto__': { status: 'solved', maxHintTier: 4, updatedAt: 1 },
        'constructor': { status: 'solved', maxHintTier: 4, updatedAt: 1 },
      },
    });

    const result = parseBackup(rawJson);
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.payload.settings).toEqual({
      theme: 'light',
      currentTheoremId: null,
      wakeLockPreferred: false,
      fontScale: 'standard',
    });
    expect(Object.keys(result.payload.progress)).toEqual(['main-lv1-01', 'main-lv1-05']);
    expect(result.payload.progress['main-lv1-05']).toEqual({
      status: 'with-hints',
      maxHintTier: 4,
      updatedAt: 5000,
    });
    expect(Object.prototype.hasOwnProperty.call(result.payload.progress, '__proto__')).toBe(false);
    expect(result.warnings.length).toBeGreaterThanOrEqual(4);
  });

  it('migrates legacy version 0 / partial payloads and filters unknown theorem IDs when provided', () => {
    const legacy = {
      darkMode: true,
      currentTheoremId: 'deleted-id',
      records: {
        'main-lv1-01': 'solved',
        'main-lv1-02': { status: 'revisit', hintTier: 2 },
        'nonexistent-id': { status: 'solved', maxHintTier: 0 },
      },
    };

    const result = parseBackup(legacy, {
      knownTheoremIds: new Set(['main-lv1-01', 'main-lv1-02']),
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.migratedFromVersion).toBe(0);
    expect(result.payload.version).toBe(1);
    expect(result.payload.settings).toEqual({
      theme: 'dark',
      currentTheoremId: null,
      wakeLockPreferred: false,
      fontScale: 'standard',
    });
    expect(result.payload.progress).toEqual({
      'main-lv1-01': { status: 'solved', maxHintTier: 0, updatedAt: 0 },
      'main-lv1-02': { status: 'revisit', maxHintTier: 2, updatedAt: 0 },
    });
  });

  it('normalizes -0 to +0, strips Object.prototype keys, and prevents untrimmed key collisions', () => {
    const raw = {
      version: 1,
      exportedAt: -0,
      settings: { theme: 'light', currentTheoremId: null, wakeLockPreferred: false },
      progress: {
        'main-lv1-01': { status: 'solved', maxHintTier: -0, updatedAt: -0 },
        'main-lv1-01 ': { status: 'revisit', maxHintTier: 3, updatedAt: 999 },
        toString: { status: 'solved', maxHintTier: 1, updatedAt: 10 },
        valueOf: { status: 'solved', maxHintTier: 1, updatedAt: 10 },
      },
    };

    const result = parseBackup(raw);
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(Object.is(result.payload.exportedAt, 0)).toBe(true);
    expect(Object.keys(result.payload.progress)).toEqual(['main-lv1-01']);
    const rec = result.payload.progress['main-lv1-01']!;
    expect(rec.status).toBe('solved');
    expect(Object.is(rec.maxHintTier, 0)).toBe(true);
    expect(Object.is(rec.updatedAt, 0)).toBe(true);
    expect(Object.prototype.hasOwnProperty.call(result.payload.progress, 'toString')).toBe(false);
    expect(Object.prototype.hasOwnProperty.call(result.payload.progress, 'valueOf')).toBe(false);
    expect(result.warnings.some((w) => w.includes('colliding'))).toBe(true);
  });

  it('sanitizes fontScale fail-closed and preserves backwards compatibility when v1 omits fontScale', () => {
    expect(sanitizeFontScale('compact')).toBe('compact');
    expect(sanitizeFontScale('standard')).toBe('standard');
    expect(sanitizeFontScale('large')).toBe('large');
    expect(sanitizeFontScale('xl')).toBe('standard');
    expect(sanitizeFontScale('LARGE')).toBe('standard');
    expect(sanitizeFontScale(null)).toBe('standard');
    expect(sanitizeFontScale(undefined)).toBe('standard');
    expect(sanitizeFontScale(123)).toBe('standard');
    expect(sanitizeFontScale({}, 'large')).toBe('large');
    expect(sanitizeFontScale('invalid', 'compact')).toBe('compact');
    expect(sanitizeFontScale('invalid', 'bogus' as never)).toBe('standard');

    const legacyV1WithoutFontScale = {
      version: 1,
      exportedAt: 1234,
      settings: {
        theme: 'dark',
        currentTheoremId: 'main-lv1-02',
        wakeLockPreferred: true,
      },
      progress: {},
    };
    const parsed = parseBackup(legacyV1WithoutFontScale);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.warnings).toEqual([]);
    expect(parsed.payload.settings).toEqual({
      theme: 'dark',
      currentTheoremId: 'main-lv1-02',
      wakeLockPreferred: true,
      fontScale: 'standard',
    });
  });

  it('supports all 6 curated themes across catalog helpers, sanitizeThemeMode, and backup roundtrips', () => {
    expect(THEME_MODES).toEqual(['light', 'sepia', 'chalk', 'dark', 'blackboard', 'midnight']);
    expect(THEME_CATALOG.map((m) => m.id)).toEqual(THEME_MODES);

    for (const theme of THEME_MODES) {
      expect(isThemeMode(theme)).toBe(true);
      expect(sanitizeThemeMode(theme)).toBe(theme);
      expect(getThemeMeta(theme).id).toBe(theme);

      const roundtrip = parseBackup(
        serializeBackup({
          settings: {
            theme,
            currentTheoremId: 'main-lv1-01',
            wakeLockPreferred: false,
            fontScale: 'standard',
          },
          progress: {},
          exportedAt: 42,
        }),
      );
      expect(roundtrip.ok).toBe(true);
      if (!roundtrip.ok) continue;
      expect(roundtrip.payload.settings.theme).toBe(theme);
    }

    // Family helpers
    expect(isDarkTheme('light')).toBe(false);
    expect(isDarkTheme('sepia')).toBe(false);
    expect(isDarkTheme('chalk')).toBe(false);
    expect(isDarkTheme('dark')).toBe(true);
    expect(isDarkTheme('blackboard')).toBe(true);
    expect(isDarkTheme('midnight')).toBe(true);
    expect(isDarkTheme('invalid' as never)).toBe(false);

    expect(getOppositeFamilyTheme('light')).toBe('dark');
    expect(getOppositeFamilyTheme('sepia')).toBe('dark');
    expect(getOppositeFamilyTheme('chalk')).toBe('dark');
    expect(getOppositeFamilyTheme('dark')).toBe('light');
    expect(getOppositeFamilyTheme('blackboard')).toBe('light');
    expect(getOppositeFamilyTheme('midnight')).toBe('light');
    expect(getOppositeFamilyTheme('invalid' as never)).toBe('dark');

    // Invalid, unknown, and prototype-polluting inputs fail closed
    expect(isThemeMode('neon')).toBe(false);
    expect(isThemeMode('__proto__')).toBe(false);
    expect(isThemeMode('constructor')).toBe(false);
    expect(isThemeMode('toString')).toBe(false);
    expect(isThemeMode(null)).toBe(false);
    expect(getThemeMeta('bogus' as never).id).toBe('light');

    expect(sanitizeThemeMode('neon')).toBe('light');
    expect(sanitizeThemeMode('__proto__')).toBe('light');
    expect(sanitizeThemeMode('constructor')).toBe('light');
    expect(sanitizeThemeMode('toString')).toBe('light');
    expect(sanitizeThemeMode(null)).toBe('light');
    expect(sanitizeThemeMode(123)).toBe('light');
    expect(sanitizeThemeMode('DARK')).toBe('light');
    expect(sanitizeThemeMode(undefined, true)).toBe('dark');
    expect(sanitizeThemeMode(undefined, false)).toBe('light');
    expect(sanitizeThemeMode('invalid', 'sepia')).toBe('sepia');
    expect(sanitizeThemeMode('invalid', 'bogus')).toBe('light');

    // Non-boolean darkMode string inside settings cannot override theme fallback
    const malformedDarkMode = parseBackup({
      version: 1,
      settings: { theme: 'neon', darkMode: 'blackboard' },
      progress: {},
    });
    expect(malformedDarkMode.ok).toBe(true);
    if (!malformedDarkMode.ok) return;
    expect(malformedDarkMode.payload.settings.theme).toBe('light');

    // Legacy v1 'light'/'dark' backups stay 100% backwards compatible
    const legacyLight = parseBackup({ version: 1, settings: { theme: 'light' }, progress: {} });
    const legacyDark = parseBackup({ version: 1, settings: { theme: 'dark' }, progress: {} });
    expect(legacyLight.ok && legacyLight.payload.settings.theme).toBe('light');
    expect(legacyDark.ok && legacyDark.payload.settings.theme).toBe('dark');
  });
});
