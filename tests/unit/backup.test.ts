import { describe, expect, it } from 'vitest';
import {
  BACKUP_SCHEMA_VERSION,
  parseBackup,
  sanitizeFontScale,
  serializeBackup,
} from '../../src/core/backup';
import type { AppSettings, ProgressMap } from '../../src/core/types';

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
});
