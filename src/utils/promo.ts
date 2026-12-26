import { FLASH_SALE_DOC_ID, PromoRecord } from '../types/store';
import { calculatePromoDiscount } from './format';

export const FLASH_SALE_MIN_PERCENT = 1;
export const FLASH_SALE_MAX_PERCENT = 90;

const WIB_OFFSET_MS = 7 * 60 * 60 * 1000;
const SHORT_MONTHS_ID = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'Mei',
  'Jun',
  'Jul',
  'Agu',
  'Sep',
  'Okt',
  'Nov',
  'Des',
];

const SHORT_MONTHS_EN = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];

function pad2(num: number): string {
  return String(Math.max(0, Math.floor(num))).padStart(2, '0');
}

export function isFlashSalePromo(promoCode?: string | null): boolean {
  return promoCode === FLASH_SALE_DOC_ID;
}

export function getPromoDisplayLabel(promoCode?: string | null, lang: 'id' | 'en' = 'id'): string {
  if (!promoCode) return '';
  if (isFlashSalePromo(promoCode)) return lang === 'en' ? 'Flash Sale' : 'Diskon Cepat';
  return promoCode;
}

export function toMillis(value: unknown): number | null {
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
    if ('toMillis' in value && typeof (value as { toMillis: () => number }).toMillis === 'function') {
      const ms = (value as { toMillis: () => number }).toMillis();
      return Number.isFinite(ms) ? ms : null;
    }
    if ('toDate' in value && typeof (value as { toDate: () => Date }).toDate === 'function') {
      const ms = (value as { toDate: () => Date }).toDate().getTime();
      return Number.isFinite(ms) ? ms : null;
    }
    if ('seconds' in value && typeof (value as { seconds: unknown }).seconds === 'number') {
      const secs = (value as { seconds: number }).seconds;
      const nanos =
        'nanoseconds' in value && typeof (value as { nanoseconds: unknown }).nanoseconds === 'number'
          ? (value as { nanoseconds: number }).nanoseconds
          : 0;
      return secs * 1000 + Math.floor(nanos / 1_000_000);
    }
  }
  return null;
}

export function getWibCalendarParts(date: Date = new Date()): {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  dateStr: string;
  timeStr: string;
} {
  const wib = new Date(date.getTime() + WIB_OFFSET_MS);
  const year = wib.getUTCFullYear();
  const month = wib.getUTCMonth() + 1;
  const day = wib.getUTCDate();
  const hour = wib.getUTCHours();
  const minute = wib.getUTCMinutes();
  return {
    year,
    month,
    day,
    hour,
    minute,
    dateStr: `${year}-${pad2(month)}-${pad2(day)}`,
    timeStr: `${pad2(hour)}:${pad2(minute)}`,
  };
}

/**
 * Returns today's 23:59:59.999 in WIB (Asia/Jakarta, UTC+07:00).
 */
export function getTodayEndOfDayWib(now: Date = new Date()): Date {
  const { dateStr } = getWibCalendarParts(now);
  return new Date(`${dateStr}T23:59:59.999+07:00`);
}

/**
 * Parses a YYYY-MM-DD date and HH:mm time strictly as WIB (UTC+07:00).
 */
export function parseWibDateTimeInput(dateStr: string, timeStr: string): Date | null {
  const trimmedDate = dateStr.trim();
  const trimmedTime = timeStr.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmedDate)) return null;
  if (!/^\d{2}:\d{2}$/.test(trimmedTime)) return null;

  const [y, m, d] = trimmedDate.split('-').map(Number);
  const [h, min] = trimmedTime.split(':').map(Number);
  if (m < 1 || m > 12 || d < 1 || d > 31 || h < 0 || h > 23 || min < 0 || min > 59) {
    return null;
  }

  const parsed = new Date(`${trimmedDate}T${trimmedTime}:00+07:00`);
  if (!Number.isFinite(parsed.getTime())) return null;

  const check = getWibCalendarParts(parsed);
  if (check.year !== y || check.month !== m || check.day !== d || check.hour !== h || check.minute !== min) {
    return null;
  }
  return parsed;
}

export function formatFlashSaleEndText(
  endsAt: unknown,
  now: Date = new Date(),
  lang: 'id' | 'en' = 'id'
): string {
  const endMs = toMillis(endsAt);
  if (endMs === null) return '';

  const endParts = getWibCalendarParts(new Date(endMs));
  const nowParts = getWibCalendarParts(now);
  const sameDay =
    endParts.year === nowParts.year &&
    endParts.month === nowParts.month &&
    endParts.day === nowParts.day;

  if (lang === 'en') {
    if (sameDay && endParts.hour === 23 && endParts.minute === 59) {
      return 'Ends today at 23:59 WIB';
    }
    if (sameDay) {
      return `Ends today at ${pad2(endParts.hour)}:${pad2(endParts.minute)} WIB`;
    }
    const monthLabel = SHORT_MONTHS_EN[endParts.month - 1] || String(endParts.month);
    return `Ends ${endParts.day} ${monthLabel} at ${pad2(endParts.hour)}:${pad2(endParts.minute)} WIB`;
  }

  if (sameDay && endParts.hour === 23 && endParts.minute === 59) {
    return 'Berakhir hari ini jam 23.59';
  }
  if (sameDay) {
    return `Berakhir hari ini jam ${pad2(endParts.hour)}.${pad2(endParts.minute)} WIB`;
  }
  const monthLabel = SHORT_MONTHS_ID[endParts.month - 1] || String(endParts.month);
  return `Berakhir ${endParts.day} ${monthLabel} jam ${pad2(endParts.hour)}.${pad2(endParts.minute)} WIB`;
}

export function isPromoTargetingRobux(promo: PromoRecord, robux: number): boolean {
  if (!Array.isArray(promo.targetRobux) || promo.targetRobux.length === 0) return true;
  return promo.targetRobux.includes(robux);
}

export function isFlashSaleActive(
  promo: PromoRecord | null | undefined,
  nowMs: number = Date.now()
): boolean {
  if (!promo) return false;
  if (!promo.isActive || promo.autoApply !== true) return false;
  if (promo.discountType !== 'percent') return false;
  if (
    typeof promo.discountValue !== 'number' ||
    !Number.isFinite(promo.discountValue) ||
    promo.discountValue < FLASH_SALE_MIN_PERCENT ||
    promo.discountValue > FLASH_SALE_MAX_PERCENT
  ) {
    return false;
  }
  const startMs = toMillis(promo.startsAt);
  const endMs = toMillis(promo.endsAt);
  if (startMs === null || endMs === null) return false;
  return nowMs >= startMs && nowMs <= endMs;
}

/**
 * Returns the next timestamp (startsAt or endsAt) in the future when the
 * flash-sale active state will transition, or null if no timer is needed.
 */
export function getNextFlashSaleBoundaryMs(
  promo: PromoRecord | null | undefined,
  nowMs: number = Date.now()
): number | null {
  if (!promo?.isActive || promo.autoApply !== true) return null;
  const startMs = toMillis(promo.startsAt);
  const endMs = toMillis(promo.endsAt);
  if (endMs === null || nowMs > endMs) return null;
  if (startMs !== null && nowMs < startMs) return startMs;
  return endMs;
}

export function getActiveFlashSaleForPackage(
  flashSale: PromoRecord | null | undefined,
  robux: number,
  subtotal: number,
  nowMs: number = Date.now()
): { promo: PromoRecord; discountAmount: number; finalPrice: number } | null {
  if (!flashSale || !isFlashSaleActive(flashSale, nowMs)) return null;
  if (!isPromoTargetingRobux(flashSale, robux)) return null;

  const discountAmount = calculatePromoDiscount(subtotal, flashSale);
  if (discountAmount <= 0 || subtotal - discountAmount < 1) return null;

  return {
    promo: flashSale,
    discountAmount,
    finalPrice: subtotal - discountAmount,
  };
}

export interface BestPromoSelection {
  appliedPromo: PromoRecord | null;
  discountAmount: number;
  source: 'flash-sale' | 'manual' | 'none';
  notice: string | null;
  flashSaleDiscount: number;
  manualDiscount: number;
}

export function selectBestPromo(params: {
  subtotal: number;
  robux: number;
  flashSale: PromoRecord | null;
  manualPromo: PromoRecord | null;
  nowMs?: number;
  lang?: 'id' | 'en';
}): BestPromoSelection {
  const { subtotal, robux, flashSale, manualPromo } = params;
  const nowMs = params.nowMs ?? Date.now();
  const lang = params.lang ?? 'id';

  const flashResult = getActiveFlashSaleForPackage(flashSale, robux, subtotal, nowMs);
  const flashSaleDiscount = flashResult ? flashResult.discountAmount : 0;

  let validManual: PromoRecord | null = null;
  let manualDiscount = 0;
  if (
    manualPromo &&
    manualPromo.isActive &&
    manualPromo.code !== FLASH_SALE_DOC_ID &&
    isPromoTargetingRobux(manualPromo, robux)
  ) {
    const startMs = toMillis(manualPromo.startsAt);
    const endMs = toMillis(manualPromo.endsAt);
    const timeOk = (startMs === null || nowMs >= startMs) && (endMs === null || nowMs <= endMs);
    if (timeOk) {
      const disc = calculatePromoDiscount(subtotal, manualPromo);
      if (disc > 0 && subtotal - disc >= 1) {
        validManual = manualPromo;
        manualDiscount = disc;
      }
    }
  }

  if (flashResult && validManual) {
    if (manualDiscount > flashSaleDiscount) {
      return {
        appliedPromo: validManual,
        discountAmount: manualDiscount,
        source: 'manual',
        notice:
          lang === 'en'
            ? `Code ${validManual.code} gives a bigger discount than the ${flashResult.promo.discountValue}% Flash Sale, so that code is applied (only 1 discount per order).`
            : `Kode ${validManual.code} memberi diskon lebih besar daripada Diskon Cepat ${flashResult.promo.discountValue}%, jadi kode tersebut yang dipakai (hanya 1 diskon per pesanan).`,
        flashSaleDiscount,
        manualDiscount,
      };
    }
    if (flashSaleDiscount > manualDiscount) {
      return {
        appliedPromo: flashResult.promo,
        discountAmount: flashSaleDiscount,
        source: 'flash-sale',
        notice:
          lang === 'en'
            ? `The ${flashResult.promo.discountValue}% Flash Sale gives a bigger discount than code ${validManual.code}, so the Flash Sale is automatically applied.`
            : `Diskon Cepat ${flashResult.promo.discountValue}% memberi potongan lebih besar daripada kode ${validManual.code}, jadi Diskon Cepat otomatis dipakai.`,
        flashSaleDiscount,
        manualDiscount,
      };
    }
    return {
      appliedPromo: flashResult.promo,
      discountAmount: flashSaleDiscount,
      source: 'flash-sale',
      notice:
        lang === 'en'
          ? `The ${flashResult.promo.discountValue}% Flash Sale matches code ${validManual.code}, so the Flash Sale is automatically applied.`
          : `Diskon Cepat ${flashResult.promo.discountValue}% sama besarnya dengan kode ${validManual.code}, jadi Diskon Cepat otomatis dipakai.`,
      flashSaleDiscount,
      manualDiscount,
    };
  }

  if (flashResult) {
    return {
      appliedPromo: flashResult.promo,
      discountAmount: flashSaleDiscount,
      source: 'flash-sale',
      notice: null,
      flashSaleDiscount,
      manualDiscount: 0,
    };
  }

  if (validManual) {
    return {
      appliedPromo: validManual,
      discountAmount: manualDiscount,
      source: 'manual',
      notice: null,
      flashSaleDiscount: 0,
      manualDiscount,
    };
  }

  return {
    appliedPromo: null,
    discountAmount: 0,
    source: 'none',
    notice: null,
    flashSaleDiscount: 0,
    manualDiscount: 0,
  };
}
