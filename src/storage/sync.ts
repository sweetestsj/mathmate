import {
  isForbiddenObjectKey,
  sanitizeAppSettings,
  sanitizeProgressEntry,
  sanitizeProgressMap,
} from '../core/backup';
import {
  getThemeMeta,
  isDarkTheme,
  isThemeMode,
  type AppSettings,
  type FontScale,
  type ProgressMap,
  type ProgressRecord,
  type ThemeMode,
} from '../core/types';

export const SYNC_CHANNEL_NAME = 'mathmate-sync';
export const THEME_STORAGE_KEY = 'mathmate:theme';
export const FONT_SCALE_STORAGE_KEY = 'mathmate:fontScale';
export const SYNC_STORAGE_KEY = 'mathmate:sync-event';

export type SyncMessage =
  | {
      type: 'progress-updated';
      tabId: string;
      timestamp: number;
      theoremId: string;
      record: ProgressRecord;
    }
  | {
      type: 'settings-updated';
      tabId: string;
      timestamp: number;
      settings: AppSettings;
    }
  | {
      type: 'state-replaced';
      tabId: string;
      timestamp: number;
      settings: AppSettings;
      progress: ProgressMap;
    };

export type SyncMessageInput =
  | {
      type: 'progress-updated';
      theoremId: string;
      record: ProgressRecord;
      timestamp?: number;
    }
  | {
      type: 'settings-updated';
      settings: AppSettings;
      timestamp?: number;
    }
  | {
      type: 'state-replaced';
      settings: AppSettings;
      progress: ProgressMap;
      timestamp?: number;
    };

export interface SyncTransport {
  readonly tabId: string;
  publish(message: SyncMessageInput): void;
  close(): void;
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export interface SyncTransportOptions {
  channelName?: string;
  tabId?: string;
  BroadcastChannelCtor?: typeof BroadcastChannel | null;
  storage?: StorageLike | null;
  windowTarget?: Pick<Window, 'addEventListener' | 'removeEventListener'> | null;
  onMessage?: (message: SyncMessage) => void;
}

export function createTabId(): string {
  try {
    if (typeof globalThis !== 'undefined' && globalThis.crypto?.randomUUID) {
      return globalThis.crypto.randomUUID();
    }
  } catch {
    // ignore
  }
  return `tab-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function resolveStorage(override?: StorageLike | null): StorageLike | null {
  if (override !== undefined) return override;
  try {
    return typeof window !== 'undefined' && window.localStorage ? window.localStorage : null;
  } catch {
    return null;
  }
}

function resolveBroadcastChannelCtor(
  override?: typeof BroadcastChannel | null,
): typeof BroadcastChannel | null {
  if (override !== undefined) return override;
  try {
    return typeof BroadcastChannel !== 'undefined' ? BroadcastChannel : null;
  } catch {
    return null;
  }
}

function resolveWindowTarget(
  override?: Pick<Window, 'addEventListener' | 'removeEventListener'> | null,
): Pick<Window, 'addEventListener' | 'removeEventListener'> | null {
  if (override !== undefined) return override;
  try {
    return typeof window !== 'undefined' ? window : null;
  } catch {
    return null;
  }
}

export function parseSyncMessage(raw: unknown): SyncMessage | null {
  let obj: unknown = raw;
  if (typeof raw === 'string') {
    if (!raw.trim()) return null;
    try {
      obj = JSON.parse(raw);
    } catch {
      return null;
    }
  }

  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) {
    return null;
  }

  const record = obj as Record<string, unknown>;
  if (typeof record.tabId !== 'string' || record.tabId.trim().length === 0) {
    return null;
  }

  const rawTs = record.timestamp;
  const timestamp =
    typeof rawTs === 'number' && Number.isFinite(rawTs) && rawTs >= 0
      ? Math.trunc(rawTs) === 0
        ? 0
        : Math.trunc(rawTs)
      : 0;

  if (record.type === 'progress-updated') {
    const theoremId = typeof record.theoremId === 'string' ? record.theoremId.trim() : '';
    if (!theoremId || isForbiddenObjectKey(theoremId)) return null;
    const sanitized = sanitizeProgressEntry(theoremId, record.record, timestamp);
    if (!sanitized) return null;
    return {
      type: 'progress-updated',
      tabId: record.tabId,
      timestamp,
      theoremId,
      record: sanitized,
    };
  }

  if (record.type === 'settings-updated') {
    if (!record.settings || typeof record.settings !== 'object' || Array.isArray(record.settings)) {
      return null;
    }
    return {
      type: 'settings-updated',
      tabId: record.tabId,
      timestamp,
      settings: sanitizeAppSettings(record.settings),
    };
  }

  if (record.type === 'state-replaced') {
    if (!record.settings || typeof record.settings !== 'object' || Array.isArray(record.settings)) {
      return null;
    }
    if (!record.progress || typeof record.progress !== 'object' || Array.isArray(record.progress)) {
      return null;
    }
    return {
      type: 'state-replaced',
      tabId: record.tabId,
      timestamp,
      settings: sanitizeAppSettings(record.settings),
      progress: sanitizeProgressMap(record.progress, { fallbackTimestamp: timestamp }),
    };
  }

  return null;
}

export function readMirroredTheme(storageOverride?: StorageLike | null): ThemeMode | null {
  const storage = resolveStorage(storageOverride);
  if (!storage) return null;
  try {
    const raw = storage.getItem(THEME_STORAGE_KEY);
    return isThemeMode(raw) ? raw : null;
  } catch {
    return null;
  }
}

export function writeMirroredTheme(
  theme: ThemeMode,
  storageOverride?: StorageLike | null,
): void {
  if (!isThemeMode(theme)) return;
  const storage = resolveStorage(storageOverride);
  if (!storage) return;
  try {
    if (storage.getItem(THEME_STORAGE_KEY) !== theme) {
      storage.setItem(THEME_STORAGE_KEY, theme);
    }
  } catch {
    // Ignore storage quota or private-mode restrictions
  }
}

export function applyThemeToDocument(theme: ThemeMode, docOverride?: Document | null): void {
  if (!isThemeMode(theme)) return;
  let doc: Document | null = null;
  if (docOverride !== undefined) {
    doc = docOverride;
  } else {
    try {
      doc = typeof document !== 'undefined' ? document : null;
    } catch {
      doc = null;
    }
  }
  if (!doc || !doc.documentElement) return;

  const root = doc.documentElement;
  if (root.dataset.theme !== theme) {
    root.dataset.theme = theme;
  }
  const wantsDark = isDarkTheme(theme);
  if (root.classList.contains('dark') !== wantsDark) {
    root.classList.toggle('dark', wantsDark);
  }

  const expectedMetaColor = getThemeMeta(theme).bg;
  const meta = doc.querySelector('meta[name="theme-color"]');
  if (meta && meta.getAttribute('content') !== expectedMetaColor) {
    meta.setAttribute('content', expectedMetaColor);
  }
}

function isValidFontScale(value: unknown): value is FontScale {
  return value === 'compact' || value === 'standard' || value === 'large';
}

export function readMirroredFontScale(storageOverride?: StorageLike | null): FontScale | null {
  const storage = resolveStorage(storageOverride);
  if (!storage) return null;
  try {
    const raw = storage.getItem(FONT_SCALE_STORAGE_KEY);
    return isValidFontScale(raw) ? raw : null;
  } catch {
    return null;
  }
}

export function writeMirroredFontScale(
  scale: FontScale,
  storageOverride?: StorageLike | null,
): void {
  if (!isValidFontScale(scale)) return;
  const storage = resolveStorage(storageOverride);
  if (!storage) return;
  try {
    if (storage.getItem(FONT_SCALE_STORAGE_KEY) !== scale) {
      storage.setItem(FONT_SCALE_STORAGE_KEY, scale);
    }
  } catch {
    // Ignore storage quota or private-mode restrictions
  }
}

export function applyFontScaleToDocument(scale: FontScale, docOverride?: Document | null): void {
  if (!isValidFontScale(scale)) return;
  let doc: Document | null = null;
  if (docOverride !== undefined) {
    doc = docOverride;
  } else {
    try {
      doc = typeof document !== 'undefined' ? document : null;
    } catch {
      doc = null;
    }
  }
  if (!doc || !doc.documentElement) return;

  const root = doc.documentElement;
  if (root.dataset.fontScale !== scale) {
    root.dataset.fontScale = scale;
  }
}

export function createSyncTransport(options: SyncTransportOptions = {}): SyncTransport {
  const tabId = options.tabId ?? createTabId();
  const channelName = options.channelName ?? SYNC_CHANNEL_NAME;
  const storage = resolveStorage(options.storage);
  const BroadcastChannelCtor = resolveBroadcastChannelCtor(options.BroadcastChannelCtor);
  const windowTarget = resolveWindowTarget(options.windowTarget);
  let seq = 0;
  let closed = false;

  const handleIncomingRaw = (raw: unknown): void => {
    if (closed || !options.onMessage) return;
    const parsed = parseSyncMessage(raw);
    if (!parsed) return;
    if (parsed.tabId === tabId) return; // Self-echo guard
    options.onMessage(parsed);
  };

  let channel: BroadcastChannel | null = null;
  if (BroadcastChannelCtor) {
    try {
      channel = new BroadcastChannelCtor(channelName);
      channel.onmessage = (event: MessageEvent) => {
        handleIncomingRaw(event.data);
      };
    } catch {
      channel = null;
    }
  }

  // Fallback to `storage` event when BroadcastChannel is unavailable
  const storageListener = (event: StorageEvent): void => {
    if (event.key !== SYNC_STORAGE_KEY || event.newValue === null) return;
    handleIncomingRaw(event.newValue);
  };

  const usesStorageFallback = !channel && Boolean(windowTarget);
  if (usesStorageFallback && windowTarget) {
    try {
      windowTarget.addEventListener('storage', storageListener);
    } catch {
      // ignore
    }
  }

  const publish = (input: SyncMessageInput): void => {
    if (closed) return;
    const timestamp = input.timestamp ?? Date.now();
    const message: SyncMessage = {
      ...input,
      tabId,
      timestamp,
    } as SyncMessage;

    if (channel) {
      try {
        channel.postMessage(message);
        return;
      } catch {
        // Fall through to localStorage fallback if channel closed unexpectedly
      }
    }

    if (storage) {
      try {
        seq += 1;
        storage.setItem(SYNC_STORAGE_KEY, JSON.stringify({ ...message, _seq: seq }));
      } catch {
        // Ignore quota / private browsing errors
      }
    }
  };

  const close = (): void => {
    if (closed) return;
    closed = true;
    if (channel) {
      try {
        channel.onmessage = null;
        channel.close();
      } catch {
        // ignore
      }
      channel = null;
    }
    if (usesStorageFallback && windowTarget) {
      try {
        windowTarget.removeEventListener('storage', storageListener);
      } catch {
        // ignore
      }
    }
  };

  return {
    tabId,
    publish,
    close,
  };
}
