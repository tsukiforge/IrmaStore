export interface WibTimeParts {
  hour: number;
  minute: number;
  formattedTime: string;
}

export interface OperationalScheduleNotice {
  state: 'active' | 'late_night' | 'early_morning';
  message: string;
  wibTime: string;
  openHour: number;
  closeHour: number;
}

export const DEFAULT_OPEN_HOUR_WIB = 7;
export const DEFAULT_CLOSE_HOUR_WIB = 22; // Inclusive: 22:00 - 22:59 is still processed today

function pad2(num: number): string {
  return String(Math.max(0, Math.min(23, Math.floor(num)))).padStart(2, '0');
}

export function normalizeOperatingHour(value: unknown, fallback: number): number {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  const intVal = Math.floor(num);
  if (intVal < 0 || intVal > 23) return fallback;
  return intVal;
}

export function getWibTimeParts(date: Date = new Date()): WibTimeParts {
  const formatter = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Jakarta',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
  const parts = formatter.formatToParts(date);
  let hour = Number(parts.find((p) => p.type === 'hour')?.value ?? '0');
  const minute = Number(parts.find((p) => p.type === 'minute')?.value ?? '0');
  // Intl can return 24 for midnight in some runtimes
  if (hour === 24) hour = 0;

  return {
    hour,
    minute,
    formattedTime: `${pad2(hour)}.${pad2(minute)} WIB`,
  };
}

/**
 * Operational schedule notice strictly evaluated in Asia/Jakarta (WIB).
 * Default window: openHour=7, closeHour=22 (active 07.00-22.59 WIB).
 *  - 07.00-22.59: "Order diproses hari ini."
 *  - 23.00-23.59: "Order masuk di atas jam 23.00, dikirim besok mulai jam 07.00 WIB."
 *  - 00.00-06.59: "Order diproses hari ini mulai jam 07.00 WIB."
 */
export function getOperationalScheduleNotice(
  date: Date = new Date(),
  hours?: { openHour?: number; closeHour?: number },
  lang: 'id' | 'en' = 'id'
): OperationalScheduleNotice {
  const openHour = normalizeOperatingHour(hours?.openHour, DEFAULT_OPEN_HOUR_WIB);
  const closeHour = normalizeOperatingHour(hours?.closeHour, DEFAULT_CLOSE_HOUR_WIB);
  const { hour, formattedTime } = getWibTimeParts(date);

  const openLabel = `${pad2(openHour)}.00`;
  const cutoffHour = (closeHour + 1) % 24;
  const cutoffLabel = `${pad2(cutoffHour)}.00`;

  const activeMessage = lang === 'en' ? 'Orders are processed today.' : 'Order diproses hari ini.';
  const lateNightMessage =
    lang === 'en'
      ? `Orders placed after ${cutoffLabel} WIB will be delivered tomorrow starting at ${openLabel} WIB.`
      : `Order masuk di atas jam ${cutoffLabel}, dikirim besok mulai jam ${openLabel} WIB.`;
  const earlyMorningMessage =
    lang === 'en'
      ? `Orders will be processed today starting at ${openLabel} WIB.`
      : `Order diproses hari ini mulai jam ${openLabel} WIB.`;

  // Normal daytime schedule (e.g. 07:00 - 22:59)
  if (openHour <= closeHour) {
    if (hour >= openHour && hour <= closeHour) {
      return {
        state: 'active',
        message: activeMessage,
        wibTime: formattedTime,
        openHour,
        closeHour,
      };
    }
    if (hour > closeHour) {
      return {
        state: 'late_night',
        message: lateNightMessage,
        wibTime: formattedTime,
        openHour,
        closeHour,
      };
    }
    return {
      state: 'early_morning',
      message: earlyMorningMessage,
      wibTime: formattedTime,
      openHour,
      closeHour,
    };
  }

  // Fallback for wrap-around schedules (e.g., 20:00 - 06:59)
  if (hour >= openHour || hour <= closeHour) {
    return {
      state: 'active',
      message: activeMessage,
      wibTime: formattedTime,
      openHour,
      closeHour,
    };
  }

  return {
    state: 'early_morning',
    message: earlyMorningMessage,
    wibTime: formattedTime,
    openHour,
    closeHour,
  };
}

export function buildOperatingHoursLabel(
  openHour?: number,
  closeHour?: number,
  lang: 'id' | 'en' = 'id'
): string {
  const open = normalizeOperatingHour(openHour, DEFAULT_OPEN_HOUR_WIB);
  const close = normalizeOperatingHour(closeHour, DEFAULT_CLOSE_HOUR_WIB);
  return lang === 'en'
    ? `${pad2(open)}.00 – ${pad2(close)}.59 WIB daily`
    : `${pad2(open)}.00 – ${pad2(close)}.59 WIB setiap hari`;
}

export function buildFastTrackWaUrl(params: {
  adminPhone: string;
  orderId: string;
  username?: string;
  robux?: number;
  price?: number;
  promoCode?: string;
  discountAmount?: number;
  storeName?: string;
}): string {
  const digits = (params.adminPhone || '62895406016635').replace(/\D/g, '');
  const cleanPhone = digits.startsWith('0') ? `62${digits.slice(1)}` : digits;
  const brand = params.storeName || 'ArmettStore';
  const hasDiscount = Boolean(
    params.price !== undefined && params.discountAmount && params.discountAmount > 0
  );
  const originalPrice = hasDiscount ? (params.price || 0) + (params.discountAmount || 0) : 0;
  const discountLabel = params.promoCode === 'flash-sale' ? 'Diskon Cepat' : params.promoCode || 'Promo';
  const lines = [
    `Halo Admin *${brand}*,`,
    `Saya sudah membuat pesanan dan ingin konfirmasi agar diproses lebih cepat (jika admin aktif).`,
    `────────────────────`,
    `Order ID   : ${params.orderId}`,
    ...(params.username ? [`Username   : @${params.username.replace(/^@/, '')}`] : []),
    ...(params.robux ? [`Paket      : ${Math.round(params.robux).toLocaleString('id-ID')} Robux`] : []),
    ...(hasDiscount
      ? [
          `Harga Asli : Rp${Math.round(originalPrice).toLocaleString('id-ID')}`,
          `Diskon     : ${discountLabel} (-Rp${Math.round(params.discountAmount || 0).toLocaleString('id-ID')})`,
        ]
      : []),
    ...(params.price ? [`Total      : Rp${Math.round(params.price).toLocaleString('id-ID')}`] : []),
    `────────────────────`,
    `Terima kasih.`,
  ];
  return `https://wa.me/${cleanPhone}?text=${encodeURIComponent(lines.join('\n'))}`;
}

export function buildPaymentProofWaUrl(params: {
  adminPhone: string;
  orderId: string;
  username: string;
  robux: number;
  price: number;
  operationalNotice: string;
  promoCode?: string;
  discountAmount?: number;
  storeName?: string;
}): string {
  const digits = (params.adminPhone || '62895406016635').replace(/\D/g, '');
  const cleanPhone = digits.startsWith('0') ? `62${digits.slice(1)}` : digits;
  const brand = params.storeName || 'ArmettStore';
  const cleanUsername = params.username.trim().replace(/^@/, '');
  const hasDiscount = Boolean(params.discountAmount && params.discountAmount > 0);
  const originalPrice = hasDiscount ? params.price + (params.discountAmount || 0) : params.price;
  const discountLabel = params.promoCode === 'flash-sale' ? 'Diskon Cepat' : params.promoCode || 'Promo';
  const lines = [
    '*BUKTI PEMBAYARAN*',
    `Halo Admin *${brand}*,`,
    'Saya sudah menyelesaikan pembayaran QRIS. Mohon verifikasi dan proses pesanan berikut:',
    '────────────────────',
    `Order ID   : ${params.orderId}`,
    `Username   : @${cleanUsername}`,
    `Jumlah     : ${Math.round(params.robux).toLocaleString('id-ID')} Robux`,
    ...(hasDiscount
      ? [
          `Harga Asli : Rp${Math.round(originalPrice).toLocaleString('id-ID')}`,
          `Diskon     : ${discountLabel} (-Rp${Math.round(params.discountAmount || 0).toLocaleString('id-ID')})`,
        ]
      : []),
    `Total      : Rp${Math.round(params.price).toLocaleString('id-ID')}`,
    `Status     : Sudah dibayar via QRIS`,
    `Jadwal     : ${params.operationalNotice}`,
    '────────────────────',
    'Terima kasih.',
  ];
  return `https://wa.me/${cleanPhone}?text=${encodeURIComponent(lines.join('\n'))}`;
}

const PAID_WA_REDIRECT_KEY_PREFIX = 'armetstore_paid_wa_redirected_';

export function hasPaidWaRedirected(orderId: string): boolean {
  if (typeof window === 'undefined' || !orderId) return false;
  try {
    return window.localStorage.getItem(`${PAID_WA_REDIRECT_KEY_PREFIX}${orderId}`) === '1';
  } catch {
    return false;
  }
}

export function markPaidWaRedirected(orderId: string): void {
  if (typeof window === 'undefined' || !orderId) return;
  try {
    window.localStorage.setItem(`${PAID_WA_REDIRECT_KEY_PREFIX}${orderId}`, '1');
  } catch {
    // Ignore storage quota or private-mode errors
  }
}

