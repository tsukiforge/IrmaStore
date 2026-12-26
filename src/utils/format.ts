import { BRAND_NAME, VALIDATION_LIMITS } from '../types/store';

export function formatIDR(amount: number): string {
  return `Rp${Math.round(amount).toLocaleString('id-ID')}`;
}

// Reference rate for Malaysia (MYR) display — orders settle using exact IDR price
export const IDR_PER_MYR = 3500;

export function formatMYR(idrAmount: number): string {
  const myr = idrAmount / IDR_PER_MYR;
  return `RM${myr.toLocaleString('en-MY', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function generateOrderId(): string {
  const now = new Date();
  const y = String(now.getFullYear()).slice(-2);
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let rand = '';
  const bytes = new Uint8Array(5);
  crypto.getRandomValues(bytes);
  for (let i = 0; i < bytes.length; i++) {
    rand += chars[bytes[i] % chars.length];
  }
  return `ARM-${y}${m}${d}-${rand}`;
}

export function normalizeWhatsapp(raw: string): string {
  const cleaned = raw.replace(/[^0-9+]/g, '').trim();
  return cleaned;
}

export function maskWhatsapp(raw: string): string {
  const digits = raw.replace(/\D/g, '');
  if (digits.length <= 6) return '****';
  const start = digits.slice(0, 4);
  const end = digits.slice(-3);
  return `${start}****${end}`;
}

export function formatWhatsappForUrl(phone: string): string {
  const digits = phone.replace(/\D/g, '');
  if (digits.startsWith('0')) return `62${digits.slice(1)}`;
  return digits;
}

export function calculatePromoDiscount(
  subtotal: number,
  promo: { discountType: 'percent' | 'fixed'; discountValue: number; minOrder: number; maxDiscount: number }
): number {
  if (subtotal < promo.minOrder) return 0;
  let discount = 0;
  if (promo.discountType === 'percent') {
    discount = Math.floor((subtotal * promo.discountValue) / 100);
    if (promo.maxDiscount > 0 && discount > promo.maxDiscount) {
      discount = promo.maxDiscount;
    }
  } else {
    discount = Math.floor(promo.discountValue);
  }
  return Math.max(0, Math.min(discount, subtotal));
}

export function buildOrderWhatsAppMessage(params: {
  username: string;
  robux: number;
  price: number;
  orderId: string;
  promoCode?: string;
  discountAmount?: number;
}): string {
  const cleanUsername = params.username.trim().replace(/^@/, '');
  const formattedRobux = Math.round(params.robux).toLocaleString('id-ID');
  const formattedPrice = formatIDR(params.price);
  const hasPromo = Boolean(params.promoCode && params.discountAmount && params.discountAmount > 0);
  const subtotal = hasPromo ? params.price + (params.discountAmount || 0) : params.price;
  const discountLabel = params.promoCode === 'flash-sale' ? 'Diskon Cepat' : params.promoCode;
  const pricingLines = hasPromo
    ? `\nHarga Asli : ${formatIDR(subtotal)}\nDiskon     : ${discountLabel} (-${formatIDR(params.discountAmount || 0)})`
    : '';

  return `*PESANAN BARU — ${BRAND_NAME.toUpperCase()}*
────────────────────
Order ID   : \`${params.orderId}\`
Produk     : Ready Robux via Username
Jumlah     : ${formattedRobux} Robux
Username   : @${cleanUsername}${pricingLines}
────────────────────
*Total Bayar : ${formattedPrice}*

Mohon informasi metode pembayaran dan instruksi selanjutnya.

Terima kasih,
*${BRAND_NAME}*`;
}

export function buildOrderWhatsAppUrl(params: {
  adminPhone: string;
  username: string;
  robux: number;
  price: number;
  orderId: string;
  promoCode?: string;
  discountAmount?: number;
}): string {
  const cleanPhone = formatWhatsappForUrl(params.adminPhone || '62895406016635');
  const message = buildOrderWhatsAppMessage(params);
  return `https://wa.me/${cleanPhone}?text=${encodeURIComponent(message)}`;
}

export function validateCustomerWhatsappForDelivery(rawPhone?: string | null): {
  valid: boolean;
  waDigits: string;
  error?: string;
} {
  const trimmed = (rawPhone || '').trim();
  if (!trimmed || trimmed.includes('*')) {
    return {
      valid: false,
      waDigits: '',
      error: 'Nomor WhatsApp pembeli tidak terdaftar di sistem.',
    };
  }
  const waDigits = formatWhatsappForUrl(trimmed);
  if (!/^[1-9]\d{8,14}$/.test(waDigits)) {
    return {
      valid: false,
      waDigits: '',
      error: `Nomor WhatsApp pembeli ("${trimmed}") tidak valid untuk dikirim.`,
    };
  }
  return { valid: true, waDigits };
}

export function buildAdminFollowUpUrl(params: {
  customerPhone: string;
  orderId: string;
  username: string;
  robux: number;
  price: number;
  status: string;
  adminNote?: string;
}): string {
  const cleanPhone = formatWhatsappForUrl(params.customerPhone);
  const cleanUsername = params.username.trim().replace(/^@/, '');
  const formattedRobux = Math.round(params.robux).toLocaleString('id-ID');
  const noteLine = params.adminNote?.trim() ? `\nCatatan    : ${params.adminNote.trim()}` : '';

  if (params.status === 'Completed' || params.status === 'Selesai') {
    const msg = `Halo kak, pesanan Robux Anda di *${BRAND_NAME}* sudah *SELESAI*!
────────────────────
Order ID   : \`${params.orderId}\`
Username   : @${cleanUsername}
Paket      : ${formattedRobux} Robux
Total      : ${formatIDR(params.price)}
Status     : *Completed (Selesai)*${noteLine}
────────────────────

Silakan cek saldo Robux di akun Roblox Anda. Terima kasih sudah order di *${BRAND_NAME}*!`;
    return `https://wa.me/${cleanPhone}?text=${encodeURIComponent(msg)}`;
  }

  const msg = `Halo kak, berikut pembaruan pesanan Anda di *${BRAND_NAME}*:
────────────────────
Order ID   : \`${params.orderId}\`
Username   : @${cleanUsername}
Paket      : ${formattedRobux} Robux
Total      : ${formatIDR(params.price)}
Status     : *${params.status}*${noteLine}
────────────────────

Ada yang dapat kami bantu terkait pembayaran atau proses pengiriman?

Salam hangat,
*Admin ${BRAND_NAME}*`;
  return `https://wa.me/${cleanPhone}?text=${encodeURIComponent(msg)}`;
}

export function validateRobloxUsername(username: string, lang: 'id' | 'en' = 'id'): string | null {
  const trimmed = username.trim();
  if (trimmed.length < VALIDATION_LIMITS.robloxUsernameMin) {
    return lang === 'en'
      ? `Roblox username must be at least ${VALIDATION_LIMITS.robloxUsernameMin} characters.`
      : `Username Roblox minimal ${VALIDATION_LIMITS.robloxUsernameMin} karakter.`;
  }
  if (trimmed.length > VALIDATION_LIMITS.robloxUsernameMax) {
    return lang === 'en'
      ? `Roblox username must be at most ${VALIDATION_LIMITS.robloxUsernameMax} characters.`
      : `Username Roblox maksimal ${VALIDATION_LIMITS.robloxUsernameMax} karakter.`;
  }
  if (!VALIDATION_LIMITS.robloxUsernamePattern.test(trimmed)) {
    return lang === 'en'
      ? 'Roblox username may only contain letters, numbers, and underscores (_).'
      : 'Username Roblox hanya boleh berisi huruf, angka, dan underscore (_).';
  }
  return null;
}

export function validateWhatsappInput(phone: string, lang: 'id' | 'en' = 'id'): string | null {
  const normalized = normalizeWhatsapp(phone);
  if (normalized.length < VALIDATION_LIMITS.whatsappMin) {
    return lang === 'en'
      ? `WhatsApp number must be at least ${VALIDATION_LIMITS.whatsappMin} digits.`
      : `Nomor WhatsApp minimal ${VALIDATION_LIMITS.whatsappMin} digit.`;
  }
  if (normalized.length > VALIDATION_LIMITS.whatsappMax) {
    return lang === 'en'
      ? `WhatsApp number must be at most ${VALIDATION_LIMITS.whatsappMax} digits.`
      : `Nomor WhatsApp maksimal ${VALIDATION_LIMITS.whatsappMax} digit.`;
  }
  if (!VALIDATION_LIMITS.whatsappPattern.test(normalized)) {
    return lang === 'en'
      ? 'WhatsApp number may only contain digits or a + sign.'
      : 'Nomor WhatsApp hanya boleh berisi angka atau tanda +.';
  }
  return null;
}

export function formatTimestamp(value: unknown, lang: 'id' | 'en' = 'id'): string {
  const fallback = lang === 'en' ? 'Just now' : 'Baru saja';
  if (!value) return fallback;
  if (typeof value === 'object' && value !== null && 'toDate' in value && typeof (value as { toDate: () => Date }).toDate === 'function') {
    const d = (value as { toDate: () => Date }).toDate();
    return d.toLocaleString(lang === 'en' ? 'en-US' : 'id-ID', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  }
  return fallback;
}

export function getStatusLabel(status: string, lang: 'id' | 'en' = 'id'): string {
  if (lang === 'en') {
    switch (status) {
      case 'Pending':
        return 'Awaiting Payment';
      case 'Paid':
        return 'Paid';
      case 'Processing':
        return 'Processing';
      case 'Completed':
        return 'Completed';
      case 'Cancelled':
        return 'Cancelled';
      default:
        return status;
    }
  }
  switch (status) {
    case 'Pending':
      return 'Menunggu Pembayaran';
    case 'Paid':
      return 'Sudah Dibayar';
    case 'Processing':
      return 'Sedang Diproses';
    case 'Completed':
      return 'Selesai';
    case 'Cancelled':
      return 'Dibatalkan';
    default:
      return status;
  }
}

export function getStatusStyle(status: string): string {
  switch (status) {
    case 'Pending':
      return 'bg-[#FEF3C7] text-[#92400E]';
    case 'Paid':
      return 'bg-[#DBEAFE] text-[#1E40AF]';
    case 'Processing':
      return 'bg-[#EDE7F8] text-[#543991]';
    case 'Completed':
      return 'bg-[#DCFCE7] text-[#166534]';
    case 'Cancelled':
      return 'bg-[#FEE2E2] text-[#991B1B]';
    default:
      return 'bg-[#F3EFFA] text-[#403652]';
  }
}
