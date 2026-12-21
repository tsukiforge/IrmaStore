import crypto from 'crypto';

export const DEFAULT_PRICE_PER_ROBUX = 150;
export const ROBLOX_USERNAME_RE = /^[a-zA-Z0-9_]{3,20}$/;
export const WHATSAPP_RE = /^[0-9+]{8,20}$/;
export const ORDER_ID_RE = /^[A-Z0-9-]{8,32}$/;
export const PROMO_CODE_RE = /^[A-Z0-9_-]{3,24}$/;
export const PRODUCT_ID_RE = /^[a-zA-Z0-9_-]{1,64}$/;

export interface PromoData {
  code?: string;
  discountType: 'percent' | 'fixed';
  discountValue: number;
  minOrder: number;
  maxDiscount: number;
  targetRobux?: number[];
  isActive: boolean;
}

export function generateServerOrderId(): string {
  const now = new Date();
  const wibFormatter = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Jakarta',
    year: '2-digit',
    month: '2-digit',
    day: '2-digit',
  });
  const parts = wibFormatter.formatToParts(now);
  const y = parts.find((p) => p.type === 'year')?.value ?? '26';
  const m = parts.find((p) => p.type === 'month')?.value ?? '01';
  const d = parts.find((p) => p.type === 'day')?.value ?? '01';
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = crypto.randomBytes(5);
  let rand = '';
  for (let i = 0; i < bytes.length; i++) {
    rand += chars[bytes[i] % chars.length];
  }
  return `ARM-${y}${m}${d}-${rand}`;
}

export function normalizeWhatsapp(raw: string): string {
  return String(raw || '').replace(/[^0-9+]/g, '').trim();
}

export function maskWhatsapp(raw: string): string {
  const digits = String(raw || '').replace(/\D/g, '');
  if (digits.length <= 6) return '****';
  return `${digits.slice(0, 4)}****${digits.slice(-3)}`;
}

export function calculatePromoDiscount(
  subtotal: number,
  promo: Pick<PromoData, 'discountType' | 'discountValue' | 'minOrder' | 'maxDiscount'>
): number {
  const safeSubtotal = Math.max(0, Math.floor(Number(subtotal) || 0));
  const minOrder = Math.max(0, Number(promo.minOrder) || 0);
  if (safeSubtotal < minOrder) return 0;

  let discount = 0;
  if (promo.discountType === 'percent') {
    const pct = Math.max(0, Math.min(100, Number(promo.discountValue) || 0));
    discount = Math.floor((safeSubtotal * pct) / 100);
    const maxDisc = Math.max(0, Math.floor(Number(promo.maxDiscount) || 0));
    if (maxDisc > 0 && discount > maxDisc) {
      discount = maxDisc;
    }
  } else {
    discount = Math.floor(Math.max(0, Number(promo.discountValue) || 0));
  }

  return Math.max(0, Math.min(discount, safeSubtotal));
}

export function computeServerOrderPricing(params: {
  subtotal: number;
  robux: number;
  promoCode?: string | null;
  promoData?: PromoData | null;
}): {
  ok: boolean;
  error?: string;
  subtotal: number;
  discountAmount: number;
  finalPrice: number;
  appliedPromoCode?: string;
} {
  const subtotal = Math.floor(Number(params.subtotal));
  const robux = Math.floor(Number(params.robux));

  if (!Number.isFinite(subtotal) || subtotal < 1000) {
    return {
      ok: false,
      error: 'Harga paket tidak valid.',
      subtotal: 0,
      discountAmount: 0,
      finalPrice: 0,
    };
  }

  const cleanPromoCode = String(params.promoCode || '').trim().toUpperCase();
  if (!cleanPromoCode) {
    return {
      ok: true,
      subtotal,
      discountAmount: 0,
      finalPrice: subtotal,
    };
  }

  if (!PROMO_CODE_RE.test(cleanPromoCode)) {
    return {
      ok: false,
      error: 'Format kode promo tidak valid.',
      subtotal,
      discountAmount: 0,
      finalPrice: subtotal,
    };
  }

  const promo = params.promoData;
  if (!promo) {
    return {
      ok: false,
      error: `Kode promo "${cleanPromoCode}" tidak ditemukan.`,
      subtotal,
      discountAmount: 0,
      finalPrice: subtotal,
    };
  }

  if (!promo.isActive) {
    return {
      ok: false,
      error: `Kode promo "${cleanPromoCode}" sudah tidak aktif.`,
      subtotal,
      discountAmount: 0,
      finalPrice: subtotal,
    };
  }

  if (Array.isArray(promo.targetRobux) && promo.targetRobux.length > 0) {
    if (!promo.targetRobux.includes(robux)) {
      const tiers = promo.targetRobux
        .slice()
        .sort((a, b) => a - b)
        .map((r) => `${r}R`)
        .join(', ');
      return {
        ok: false,
        error: `Kode promo "${cleanPromoCode}" hanya berlaku untuk paket ${tiers}.`,
        subtotal,
        discountAmount: 0,
        finalPrice: subtotal,
      };
    }
  }

  if (subtotal < (Number(promo.minOrder) || 0)) {
    return {
      ok: false,
      error: `Minimal pembelian Rp${Math.round(Number(promo.minOrder)).toLocaleString('id-ID')} untuk kode "${cleanPromoCode}".`,
      subtotal,
      discountAmount: 0,
      finalPrice: subtotal,
    };
  }

  const discountAmount = calculatePromoDiscount(subtotal, promo);
  const finalPrice = subtotal - discountAmount;

  if (finalPrice < 1) {
    return {
      ok: false,
      error: 'Total pembayaran tidak boleh Rp0 atau negatif untuk pembayaran QRIS.',
      subtotal,
      discountAmount,
      finalPrice,
    };
  }

  return {
    ok: true,
    subtotal,
    discountAmount,
    finalPrice,
    appliedPromoCode: cleanPromoCode,
  };
}

export function isValidPaymentAmountMatch(expectedRupiah: number, receivedAmount: unknown): boolean {
  const num = Number(receivedAmount);
  if (!Number.isFinite(num) || num <= 0) return false;
  return Math.abs(num - Math.round(expectedRupiah)) < 0.01;
}
