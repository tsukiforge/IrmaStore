import { VALIDATION_LIMITS } from '../types/store';

export function formatIDR(amount: number): string {
  return `Rp${Math.round(amount).toLocaleString('id-ID')}`;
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
  return `IRM-${y}${m}${d}-${rand}`;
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
  const formattedPrice = formatIDR(params.price);
  const promoLine =
    params.promoCode && params.discountAmount && params.discountAmount > 0
      ? `\n🎟️ Kode Promo: ${params.promoCode} (-${formatIDR(params.discountAmount)})`
      : '';
  return `Halo Admin IrmaStore! 💜
Saya ingin melakukan pemesanan Robux.
📦 DETAIL PESANAN
━━━━━━━━━━━━━━
🛒 Produk: Ready Robux via Username
🎮 Username Roblox: ${params.username}
💎 Jumlah: ${params.robux} Robux${promoLine}
💰 Total: ${formattedPrice}
📌 METODE PEMESANAN
Via Username
🆔 Order ID: ${params.orderId}
Mohon informasi pembayaran dan instruksi selanjutnya.
Terima kasih!
— IrmaStore`;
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

export function buildAdminFollowUpUrl(params: {
  customerPhone: string;
  orderId: string;
  username: string;
  robux: number;
  price: number;
  status: string;
}): string {
  const cleanPhone = formatWhatsappForUrl(params.customerPhone);
  const msg = `Halo kak! Pesanan IrmaStore kamu:
🆔 Order ID: ${params.orderId}
🎮 Username: ${params.username}
💎 Jumlah: ${params.robux} Robux (${formatIDR(params.price)})
📌 Status saat ini: ${params.status}

Ada yang ingin kami bantu terkait instruksi pembayaran atau proses pengiriman?
— Admin IrmaStore 💜`;
  return `https://wa.me/${cleanPhone}?text=${encodeURIComponent(msg)}`;
}

export function validateRobloxUsername(username: string): string | null {
  const trimmed = username.trim();
  if (trimmed.length < VALIDATION_LIMITS.robloxUsernameMin) {
    return `Username Roblox minimal ${VALIDATION_LIMITS.robloxUsernameMin} karakter.`;
  }
  if (trimmed.length > VALIDATION_LIMITS.robloxUsernameMax) {
    return `Username Roblox maksimal ${VALIDATION_LIMITS.robloxUsernameMax} karakter.`;
  }
  if (!VALIDATION_LIMITS.robloxUsernamePattern.test(trimmed)) {
    return 'Username Roblox hanya boleh berisi huruf, angka, dan underscore (_).';
  }
  return null;
}

export function validateWhatsappInput(phone: string): string | null {
  const normalized = normalizeWhatsapp(phone);
  if (normalized.length < VALIDATION_LIMITS.whatsappMin) {
    return `Nomor WhatsApp minimal ${VALIDATION_LIMITS.whatsappMin} digit.`;
  }
  if (normalized.length > VALIDATION_LIMITS.whatsappMax) {
    return `Nomor WhatsApp maksimal ${VALIDATION_LIMITS.whatsappMax} digit.`;
  }
  if (!VALIDATION_LIMITS.whatsappPattern.test(normalized)) {
    return 'Nomor WhatsApp hanya boleh berisi angka atau tanda +.';
  }
  return null;
}

export function formatTimestamp(value: unknown): string {
  if (!value) return 'Baru saja';
  if (typeof value === 'object' && value !== null && 'toDate' in value && typeof (value as { toDate: () => Date }).toDate === 'function') {
    const d = (value as { toDate: () => Date }).toDate();
    return d.toLocaleString('id-ID', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  }
  return 'Baru saja';
}

export function getStatusLabel(status: string): string {
  switch (status) {
    case 'Pending':
      return 'Menunggu Konfirmasi';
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
