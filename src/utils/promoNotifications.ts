import { BRAND_NAME, PromoRecord } from '../types/store';
import { formatFlashSaleEndText, toMillis } from './promo';

export type FlashSaleNotificationEvent = 'activated' | 'ending_soon' | 'ended';
export type FlashSaleNotificationPhase = 'inactive' | 'pending' | 'active' | 'ending_soon' | 'ended';

export const FLASH_SALE_ENDING_SOON_TEXT =
  'Waktu diskon hampir habis. Yuk segera checkout sebelum harga kembali normal, atau chat kami lewat WhatsApp jika butuh bantuan.';
export const FLASH_SALE_ENDED_THANKS_MESSAGE =
  `Terima kasih sudah berbelanja di ${BRAND_NAME} selama promo berlangsung! Nantikan promo menarik berikutnya, dan jangan ragu menghubungi WhatsApp kami jika ingin order atau bertanya.`;

const STORAGE_KEY_PREFIX = 'armettstore_flash_notif_seen_';
const ENDED_CATCHUP_WINDOW_MS = 10 * 60_000;

export interface PromoNotificationPayload {
  event: FlashSaleNotificationEvent;
  title: string;
  message: string;
  tag: string;
  url: string;
}

export function getFlashSaleCycleId(promo: PromoRecord | null | undefined): string | null {
  if (!promo) return null;
  const endMs = toMillis(promo.endsAt);
  if (endMs === null) return null;
  const pct = Math.floor(Number(promo.discountValue) || 0);
  const targets = Array.isArray(promo.targetRobux)
    ? promo.targetRobux.slice().sort((a, b) => a - b).join(',')
    : 'all';
  return `${endMs}-${pct}-${targets || 'all'}`;
}

/**
 * Picks when to send the "hampir habis" alert for a flash sale:
 * - Sales longer than 60 min: 30 minutes before end
 * - Sales between 20 and 60 min: 10 minutes before end
 * - Short sales (<= 20 min): midpoint between start and end
 */
export function getFlashSaleWarningTimeMs(startMs: number, endMs: number): number {
  const duration = endMs - startMs;
  if (duration <= 0) return endMs;
  if (duration > 60 * 60_000) {
    return endMs - 30 * 60_000;
  }
  if (duration > 20 * 60_000) {
    return endMs - 10 * 60_000;
  }
  return startMs + Math.floor(duration / 2);
}

export function getFlashSaleNotificationPhase(
  promo: PromoRecord | null | undefined,
  nowMs: number = Date.now()
): FlashSaleNotificationPhase {
  if (!promo || !promo.isActive || promo.autoApply !== true) return 'inactive';
  const startMs = toMillis(promo.startsAt);
  const endMs = toMillis(promo.endsAt);
  if (startMs === null || endMs === null || endMs <= startMs) return 'inactive';
  if (nowMs < startMs) return 'pending';
  if (nowMs > endMs) return 'ended';
  const warningMs = getFlashSaleWarningTimeMs(startMs, endMs);
  if (nowMs >= warningMs) return 'ending_soon';
  return 'active';
}

export function isRecentlyEndedFlashSale(
  promo: PromoRecord | null | undefined,
  nowMs: number = Date.now()
): boolean {
  if (!promo || !promo.isActive || promo.autoApply !== true) return false;
  const endMs = toMillis(promo.endsAt);
  if (endMs === null) return false;
  return nowMs > endMs && nowMs - endMs <= ENDED_CATCHUP_WINDOW_MS;
}

export function buildFlashSaleScopeLabel(targetRobux?: number[], lang: 'id' | 'en' = 'id'): string {
  if (!Array.isArray(targetRobux) || targetRobux.length === 0) {
    return lang === 'en' ? 'all packages' : 'semua paket';
  }
  const sorted = Array.from(new Set(targetRobux)).sort((a, b) => a - b);
  if (sorted.length <= 4) {
    return lang === 'en'
      ? `packages ${sorted.map((r) => `${r}R`).join(', ')}`
      : `paket ${sorted.map((r) => `${r}R`).join(', ')}`;
  }
  return lang === 'en' ? `${sorted.length} selected packages` : `${sorted.length} paket pilihan`;
}

export function buildFlashSaleNotification(
  event: FlashSaleNotificationEvent,
  promo: {
    discountValue: number;
    targetRobux?: number[];
    endsAt?: unknown;
  },
  now: Date = new Date(),
  lang: 'id' | 'en' = 'id'
): PromoNotificationPayload {
  const pct = Math.max(1, Math.min(90, Math.floor(Number(promo.discountValue) || 0)));
  const scopeLabel = buildFlashSaleScopeLabel(promo.targetRobux, lang);
  const endText = formatFlashSaleEndText(promo.endsAt, now, lang);
  const endSuffix = endText ? ` ${endText}.` : '';
  const cycleId = `${toMillis(promo.endsAt) ?? now.getTime()}-${pct}`;

  if (lang === 'en') {
    if (event === 'activated') {
      return {
        event,
        title: `Flash Sale ${pct}% Off Is Live!`.slice(0, 100),
        message:
          `Enjoy an automatic ${pct}% discount on ${scopeLabel} with no promo code needed.${endSuffix} Order now before the sale ends or message our admin on WhatsApp.`.slice(
            0,
            400
          ),
        tag: `flash-sale-start-${cycleId}`,
        url: '/#harga',
      };
    }

    if (event === 'ending_soon') {
      return {
        event,
        title: `Flash Sale ${pct}% Ending Soon`.slice(0, 100),
        message:
          `This discount is almost over. Check out now before prices return to normal, or chat with us on WhatsApp if you need help. (${scopeLabel}${endText ? ` · ${endText}` : ''})`.slice(
            0,
            400
          ),
        tag: `flash-sale-soon-${cycleId}`,
        url: '/#harga',
      };
    }

    return {
      event: 'ended',
      title: 'Flash Sale Has Ended',
      message:
        `Thank you for shopping at ${BRAND_NAME} during the sale! Watch out for our next promo, and feel free to message us on WhatsApp anytime to order or ask questions.`.slice(
          0,
          400
        ),
      tag: `flash-sale-end-${cycleId}`,
      url: '/',
    };
  }

  if (event === 'activated') {
    const title = `Diskon Cepat ${pct}% Sedang Berlangsung!`.slice(0, 100);
    const message =
      `Nikmati potongan ${pct}% otomatis untuk ${scopeLabel} tanpa kode promo.${endSuffix} Pesan sekarang sebelum waktu promo berakhir atau hubungi admin via WhatsApp.`.slice(
        0,
        400
      );
    return {
      event,
      title,
      message,
      tag: `flash-sale-start-${cycleId}`,
      url: '/#harga',
    };
  }

  if (event === 'ending_soon') {
    const title = `Diskon Cepat ${pct}% Segera Berakhir`.slice(0, 100);
    const message = `${FLASH_SALE_ENDING_SOON_TEXT} (${scopeLabel}${endText ? ` · ${endText}` : ''})`.slice(
      0,
      400
    );
    return {
      event,
      title,
      message,
      tag: `flash-sale-soon-${cycleId}`,
      url: '/#harga',
    };
  }

  return {
    event: 'ended',
    title: 'Diskon Cepat Telah Berakhir',
    message: FLASH_SALE_ENDED_THANKS_MESSAGE.slice(0, 400),
    tag: `flash-sale-end-${cycleId}`,
    url: '/',
  };
}

export function hasFlashNotifBeenSent(
  scope: 'client' | 'admin',
  cycleId: string,
  event: FlashSaleNotificationEvent
): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.localStorage.getItem(`${STORAGE_KEY_PREFIX}${scope}_${cycleId}_${event}`) === '1';
  } catch {
    return false;
  }
}

export function markFlashNotifSent(
  scope: 'client' | 'admin',
  cycleId: string,
  event: FlashSaleNotificationEvent
): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(`${STORAGE_KEY_PREFIX}${scope}_${cycleId}_${event}`, '1');
  } catch {
    // Ignore storage quota errors
  }
}
