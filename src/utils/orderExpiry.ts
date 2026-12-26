export const PUBLIC_ORDER_TTL_MS = 24 * 60 * 60 * 1000;
export const PUBLIC_ORDER_MAX_TTL_MS = 25 * 60 * 60 * 1000;
export const LAST_ORDER_STORAGE_KEY = 'irmastore_last_order';
export const SAVED_ORDERS_STORAGE_KEY = 'irmastore_saved_orders';

export interface SavedOrderEntry {
  orderId: string;
  publicUntilMs: number;
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

/**
 * Returns a Date representing now + 24 hours for Firestore `publicUntil`.
 */
export function computePublicUntilDate(nowMs: number = Date.now()): Date {
  return new Date(nowMs + PUBLIC_ORDER_TTL_MS);
}

/**
 * Validates that a candidate publicUntil timestamp is strictly after now
 * and no further than now + 25 hours (matches firestore.rules).
 */
export function isValidPublicUntilMs(publicUntilMs: number, nowMs: number = Date.now()): boolean {
  return (
    Number.isFinite(publicUntilMs) &&
    publicUntilMs > nowMs &&
    publicUntilMs <= nowMs + PUBLIC_ORDER_MAX_TTL_MS
  );
}

/**
 * Converts a Firestore Timestamp, Date, ISO string, seconds object, or epoch ms to milliseconds.
 */
export function publicUntilToMs(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : null;
  }
  if (value instanceof Date) {
    const ms = value.getTime();
    return Number.isFinite(ms) ? ms : null;
  }
  if (typeof value === 'string') {
    const ms = Date.parse(value);
    return Number.isFinite(ms) ? ms : null;
  }
  if (typeof value === 'object') {
    if ('toMillis' in value && typeof (value as { toMillis: unknown }).toMillis === 'function') {
      const ms = (value as { toMillis: () => number }).toMillis();
      return Number.isFinite(ms) ? ms : null;
    }
    if ('seconds' in value && typeof (value as { seconds: unknown }).seconds === 'number') {
      const sec = (value as { seconds: number }).seconds;
      const nano =
        'nanoseconds' in value && typeof (value as { nanoseconds: unknown }).nanoseconds === 'number'
          ? (value as { nanoseconds: number }).nanoseconds
          : 0;
      return sec * 1000 + Math.floor(nano / 1_000_000);
    }
  }
  return null;
}

/**
 * Returns true if the public order view is expired (or missing publicUntil).
 */
export function isOrderPubliclyExpired(publicUntil: unknown, nowMs: number = Date.now()): boolean {
  const ms = publicUntilToMs(publicUntil);
  if (ms === null) return true;
  return nowMs >= ms;
}

/**
 * Formats a timestamp/Date/ISO string as a readable WIB (Asia/Jakarta) date and time.
 */
export function formatWibDateTime(value: unknown, lang: 'id' | 'en' = 'id'): string {
  const ms = publicUntilToMs(value);
  if (ms === null) return '-';
  const date = new Date(ms);
  const formatted = new Intl.DateTimeFormat(lang === 'en' ? 'en-GB' : 'id-ID', {
    timeZone: 'Asia/Jakarta',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(date);
  return `${formatted} WIB`;
}

/**
 * Pure helper that removes invalid/expired entries, deduplicates by uppercase orderId
 * keeping the latest publicUntilMs, and sorts descending by expiry.
 */
export function pruneExpiredSavedOrders(
  entries: unknown,
  nowMs: number = Date.now()
): SavedOrderEntry[] {
  if (!Array.isArray(entries)) return [];
  const byId = new Map<string, number>();

  for (const item of entries) {
    if (!item || typeof item !== 'object') continue;
    const rawId = (item as { orderId?: unknown }).orderId;
    const rawUntil = (item as { publicUntilMs?: unknown }).publicUntilMs;
    if (typeof rawId !== 'string') continue;
    const orderId = rawId.trim().toUpperCase();
    if (!orderId) continue;
    const untilMs = publicUntilToMs(rawUntil);
    if (untilMs === null || untilMs <= nowMs) continue;

    const existing = byId.get(orderId);
    if (existing === undefined || untilMs > existing) {
      byId.set(orderId, untilMs);
    }
  }

  return Array.from(byId.entries())
    .map(([orderId, publicUntilMs]) => ({ orderId, publicUntilMs }))
    .sort((a, b) => b.publicUntilMs - a.publicUntilMs);
}

function getDefaultStorage(): StorageLike | null {
  try {
    return typeof window !== 'undefined' && window.localStorage ? window.localStorage : null;
  } catch {
    return null;
  }
}

function persistSavedOrders(storage: StorageLike, entries: SavedOrderEntry[]): void {
  try {
    if (entries.length === 0) {
      storage.removeItem(SAVED_ORDERS_STORAGE_KEY);
      storage.removeItem(LAST_ORDER_STORAGE_KEY);
      return;
    }
    storage.setItem(SAVED_ORDERS_STORAGE_KEY, JSON.stringify(entries));
    storage.setItem(LAST_ORDER_STORAGE_KEY, entries[0].orderId);
  } catch {
    // Ignore storage quota or private-mode errors
  }
}

/**
 * Reads saved buyer orders from localStorage and automatically removes entries older than 24h.
 */
export function readSavedOrders(
  storage: StorageLike | null = getDefaultStorage(),
  nowMs: number = Date.now()
): SavedOrderEntry[] {
  if (!storage) return [];
  try {
    const raw = storage.getItem(SAVED_ORDERS_STORAGE_KEY);
    if (!raw) {
      // Remove orphaned legacy key that has no expiry timestamp
      if (storage.getItem(LAST_ORDER_STORAGE_KEY)) {
        storage.removeItem(LAST_ORDER_STORAGE_KEY);
      }
      return [];
    }
    const parsed = JSON.parse(raw);
    const pruned = pruneExpiredSavedOrders(parsed, nowMs);
    const changed = !Array.isArray(parsed) || pruned.length !== parsed.length;
    if (changed) {
      persistSavedOrders(storage, pruned);
    }
    return pruned;
  } catch {
    try {
      storage.removeItem(SAVED_ORDERS_STORAGE_KEY);
      storage.removeItem(LAST_ORDER_STORAGE_KEY);
    } catch {
      // Ignore cleanup errors
    }
    return [];
  }
}

/**
 * Saves or refreshes an order entry in localStorage while pruning expired entries.
 */
export function saveOrderEntry(
  orderId: string,
  publicUntilMs: number,
  storage: StorageLike | null = getDefaultStorage(),
  nowMs: number = Date.now()
): SavedOrderEntry[] {
  if (!storage) return [];
  const current = readSavedOrders(storage, nowMs);
  const next = pruneExpiredSavedOrders(
    [{ orderId: orderId.trim().toUpperCase(), publicUntilMs }, ...current],
    nowMs
  );
  persistSavedOrders(storage, next);
  return next;
}

/**
 * Removes a single order entry from localStorage (e.g. when expired or denied by rules).
 */
export function removeOrderEntry(
  orderId: string,
  storage: StorageLike | null = getDefaultStorage(),
  nowMs: number = Date.now()
): SavedOrderEntry[] {
  if (!storage) return [];
  const target = orderId.trim().toUpperCase();
  const next = readSavedOrders(storage, nowMs).filter((item) => item.orderId !== target);
  persistSavedOrders(storage, next);
  return next;
}
