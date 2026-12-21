function escapeHtml(text: string): string {
  return String(text || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export interface TelegramOrderPaidParams {
  orderId: string;
  robloxUsername: string;
  robux: number;
  price: number;
  promoCode?: string;
  discountAmount?: number;
  operationalMessage: string;
  paidAtWib: string;
}

/**
 * Sends a Telegram Bot notification to admin when an order transitions to Paid.
 * NEVER throws — failures are logged cleanly so Paid status is never rolled back.
 */
export async function sendAdminTelegramOrderPaidAlert(
  params: TelegramOrderPaidParams
): Promise<{ sent: boolean; reason?: string }> {
  const botToken = process.env.TELEGRAM_BOT_TOKEN?.trim();
  const chatId = process.env.TELEGRAM_ADMIN_CHAT_ID?.trim();

  if (!botToken || !chatId) {
    return { sent: false, reason: 'NOT_CONFIGURED' };
  }

  const formattedPrice = `Rp${Math.round(params.price).toLocaleString('id-ID')}`;
  const formattedRobux = Math.round(params.robux).toLocaleString('id-ID');
  const promoLine =
    params.promoCode && params.discountAmount && params.discountAmount > 0
      ? `\nPromo      : <code>${escapeHtml(params.promoCode)}</code> (-Rp${Math.round(params.discountAmount).toLocaleString('id-ID')})`
      : '';

  const text = [
    `<b>PEMBAYARAN QRIS DITERIMA (PAID)</b>`,
    `Order ID   : <code>${escapeHtml(params.orderId)}</code>`,
    `Username   : @${escapeHtml(params.robloxUsername)}`,
    `Paket      : <b>${formattedRobux} Robux</b>`,
    `Total      : <b>${formattedPrice}</b>${promoLine}`,
    `Waktu Bayar: ${escapeHtml(params.paidAtWib)}`,
    `Jadwal     : ${escapeHtml(params.operationalMessage)}`,
    ``,
    `Segera kirim Robux manual melalui panel admin ArmetStore.`,
  ].join('\n');

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 6_000);
  try {
    const res = await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: chatId,
        text,
        parse_mode: 'HTML',
        disable_web_page_preview: true,
      }),
      signal: controller.signal,
    });

    if (!res.ok) {
      console.error(`Telegram alert failed with HTTP ${res.status} for order ${params.orderId}`);
      return { sent: false, reason: `HTTP_${res.status}` };
    }
    return { sent: true };
  } catch {
    console.error(`Telegram alert network error/timeout for order ${params.orderId}`);
    return { sent: false, reason: 'NETWORK_ERROR' };
  } finally {
    clearTimeout(timer);
  }
}

export interface TelegramOrderReviewParams {
  orderId: string;
  robloxUsername: string;
  robux: number;
  price: number;
  reason: string;
  detectedAtWib: string;
}

/**
 * Sends a one-time Telegram Bot alert when a Cancelled order receives a settlement payment
 * and requires manual admin review (fulfill or refund). NEVER throws.
 */
export async function sendAdminTelegramOrderReviewAlert(
  params: TelegramOrderReviewParams
): Promise<{ sent: boolean; reason?: string }> {
  const botToken = process.env.TELEGRAM_BOT_TOKEN?.trim();
  const chatId = process.env.TELEGRAM_ADMIN_CHAT_ID?.trim();

  if (!botToken || !chatId) {
    return { sent: false, reason: 'NOT_CONFIGURED' };
  }

  const formattedPrice = `Rp${Math.round(params.price).toLocaleString('id-ID')}`;
  const formattedRobux = Math.round(params.robux).toLocaleString('id-ID');

  const text = [
    `<b>PERLU REVIEW MANUAL — PEMBAYARAN MASUK SETELAH CANCELLED</b>`,
    `Order ID   : <code>${escapeHtml(params.orderId)}</code>`,
    `Username   : @${escapeHtml(params.robloxUsername)}`,
    `Paket      : <b>${formattedRobux} Robux</b>`,
    `Total      : <b>${formattedPrice}</b>`,
    `Waktu Cek  : ${escapeHtml(params.detectedAtWib)}`,
    `Alasan     : ${escapeHtml(params.reason)}`,
    ``,
    `Buka panel admin ArmetStore untuk meninjau (kirim Robux manual atau proses refund).`,
  ].join('\n');

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 6_000);
  try {
    const res = await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: chatId,
        text,
        parse_mode: 'HTML',
        disable_web_page_preview: true,
      }),
      signal: controller.signal,
    });

    if (!res.ok) {
      console.error(`Telegram review alert failed with HTTP ${res.status} for order ${params.orderId}`);
      return { sent: false, reason: `HTTP_${res.status}` };
    }
    return { sent: true };
  } catch {
    console.error(`Telegram review alert network error/timeout for order ${params.orderId}`);
    return { sent: false, reason: 'NETWORK_ERROR' };
  } finally {
    clearTimeout(timer);
  }
}
