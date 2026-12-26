import { BRAND_NAME, OrderRecord, OrderStatus } from '../types/store';
import { SITE_URL } from '../config/site';
import { formatIDR, getStatusLabel } from './format';
import { formatWibDateTime } from './orderExpiry';

export interface OrderReceiptInput {
  order: Pick<
    OrderRecord,
    'orderId' | 'robloxUsername' | 'robux' | 'price' | 'promoCode' | 'discountAmount' | 'status' | 'createdAt'
  >;
  lang?: 'id' | 'en';
}

function getReceiptDomain(): string {
  return SITE_URL.replace(/^https?:\/\//i, '').replace(/\/+$/, '');
}

function getStatusBadgeColors(status: OrderStatus): { bg: string; text: string; border: string } {
  switch (status) {
    case 'Completed':
    case 'Paid':
      return { bg: '#DCFCE7', text: '#166534', border: '#BBF7D0' };
    case 'Processing':
      return { bg: '#EDE7F8', text: '#543991', border: '#D4C2EE' };
    case 'Cancelled':
      return { bg: '#FEE2E2', text: '#991B1B', border: '#FECACA' };
    default:
      return { bg: '#FEF3C7', text: '#92400E', border: '#FDE68A' };
  }
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function drawRow(
  ctx: CanvasRenderingContext2D,
  label: string,
  value: string,
  xLeft: number,
  xRight: number,
  y: number,
  options?: { valueColor?: string; valueFont?: string; labelColor?: string; strike?: boolean }
): void {
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.font = '500 28px "DM Sans", ui-sans-serif, system-ui, sans-serif';
  ctx.fillStyle = options?.labelColor || '#625874';
  ctx.fillText(label, xLeft, y);

  ctx.textAlign = 'right';
  ctx.font = options?.valueFont || '600 30px "JetBrains Mono", ui-monospace, monospace';
  ctx.fillStyle = options?.valueColor || '#221B30';
  ctx.fillText(value, xRight, y);

  if (options?.strike) {
    const metrics = ctx.measureText(value);
    ctx.strokeStyle = options.valueColor || '#6E6482';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(xRight - metrics.width, y);
    ctx.lineTo(xRight, y);
    ctx.stroke();
  }
}

/**
 * Generates a crisp 1080px-wide PNG receipt image strictly without customer WhatsApp PII.
 */
export async function generateOrderReceiptBlob({
  order,
  lang = 'id',
}: OrderReceiptInput): Promise<Blob> {
  if (typeof document !== 'undefined' && document.fonts?.ready) {
    try {
      await document.fonts.ready;
    } catch {
      // Proceed even if a custom font fails to load
    }
  }

  const isEn = lang === 'en';
  const domain = getReceiptDomain();
  const discountAmount = Math.max(0, Math.floor(Number(order.discountAmount) || 0));
  const totalAmount = Math.max(0, Math.floor(Number(order.price) || 0));
  const originalPrice = totalAmount + discountAmount;
  const orderDateWib = formatWibDateTime(order.createdAt, lang);
  const statusLabel = getStatusLabel(order.status, lang);
  const badgeColors = getStatusBadgeColors(order.status);

  const width = 1080;
  const height = 1320;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Canvas 2D is unavailable');
  }

  // Outer soft lavender background
  ctx.fillStyle = '#FAF9FC';
  ctx.fillRect(0, 0, width, height);

  // Subtle decorative top lavender bar
  ctx.fillStyle = '#7C5CBF';
  ctx.fillRect(0, 0, width, 14);

  // Main white receipt card
  const cardX = 64;
  const cardY = 64;
  const cardW = width - cardX * 2;
  const cardH = height - cardY * 2;

  ctx.save();
  ctx.shadowColor = 'rgba(34, 27, 48, 0.06)';
  ctx.shadowBlur = 32;
  ctx.shadowOffsetY = 10;
  drawRoundedRect(ctx, cardX, cardY, cardW, cardH, 36);
  ctx.fillStyle = '#FFFFFF';
  ctx.fill();
  ctx.restore();

  drawRoundedRect(ctx, cardX, cardY, cardW, cardH, 36);
  ctx.strokeStyle = '#E8DFF5';
  ctx.lineWidth = 3;
  ctx.stroke();

  const padX = cardX + 64;
  const rightX = cardX + cardW - 64;
  let y = cardY + 78;

  // Brand + Domain header
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.font = '700 44px "Plus Jakarta Sans", ui-sans-serif, system-ui, sans-serif';
  ctx.fillStyle = '#221B30';
  ctx.fillText(BRAND_NAME, padX, y);

  ctx.font = '500 24px "DM Sans", ui-sans-serif, system-ui, sans-serif';
  ctx.fillStyle = '#6E6482';
  ctx.fillText(domain, padX, y + 42);

  // Status badge on top right
  ctx.font = '700 26px "DM Sans", ui-sans-serif, system-ui, sans-serif';
  const badgeTextW = ctx.measureText(statusLabel).width;
  const badgePadX = 28;
  const badgeW = badgeTextW + badgePadX * 2;
  const badgeH = 56;
  const badgeX = rightX - badgeW;
  const badgeY = y - 10;
  drawRoundedRect(ctx, badgeX, badgeY, badgeW, badgeH, 16);
  ctx.fillStyle = badgeColors.bg;
  ctx.fill();
  ctx.strokeStyle = badgeColors.border;
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.textAlign = 'center';
  ctx.fillStyle = badgeColors.text;
  ctx.fillText(statusLabel, badgeX + badgeW / 2, badgeY + badgeH / 2 + 1);

  y += 108;

  // Receipt title divider
  ctx.strokeStyle = '#E8DFF5';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(padX, y);
  ctx.lineTo(rightX, y);
  ctx.stroke();

  y += 52;
  ctx.textAlign = 'left';
  ctx.font = '600 22px "DM Sans", ui-sans-serif, system-ui, sans-serif';
  ctx.fillStyle = '#7C5CBF';
  ctx.fillText(isEn ? 'ORDER RECEIPT' : 'BUKTI PESANAN', padX, y);

  // Order ID Highlight Box
  y += 38;
  const boxH = 128;
  drawRoundedRect(ctx, padX, y, rightX - padX, boxH, 22);
  ctx.fillStyle = '#F3EFFA';
  ctx.fill();
  ctx.strokeStyle = '#E0D4F2';
  ctx.lineWidth = 2;
  ctx.stroke();

  ctx.textAlign = 'left';
  ctx.font = '500 22px "DM Sans", ui-sans-serif, system-ui, sans-serif';
  ctx.fillStyle = '#625874';
  ctx.fillText('Order ID', padX + 32, y + 38);

  ctx.font = '700 40px "JetBrains Mono", ui-monospace, monospace';
  ctx.fillStyle = '#221B30';
  ctx.fillText(order.orderId, padX + 32, y + 86);

  y += boxH + 64;

  // Order detail rows (strictly no customer WhatsApp number)
  drawRow(ctx, isEn ? 'Roblox Username' : 'Username Roblox', `@${order.robloxUsername}`, padX, rightX, y, {
    valueFont: '600 30px "DM Sans", ui-sans-serif, system-ui, sans-serif',
  });
  y += 72;

  drawRow(
    ctx,
    isEn ? 'Robux Amount' : 'Jumlah Robux',
    `${order.robux.toLocaleString(isEn ? 'en-US' : 'id-ID')} Robux`,
    padX,
    rightX,
    y
  );
  y += 72;

  drawRow(ctx, isEn ? 'Order Time (WIB)' : 'Waktu Pesan (WIB)', orderDateWib, padX, rightX, y, {
    valueFont: '500 26px "JetBrains Mono", ui-monospace, monospace',
    valueColor: '#403652',
  });
  y += 66;

  // Divider before price breakdown
  ctx.strokeStyle = '#E8DFF5';
  ctx.lineWidth = 2;
  ctx.setLineDash([10, 8]);
  ctx.beginPath();
  ctx.moveTo(padX, y);
  ctx.lineTo(rightX, y);
  ctx.stroke();
  ctx.setLineDash([]);

  y += 60;

  drawRow(ctx, isEn ? 'Original Price' : 'Harga Asli', formatIDR(originalPrice), padX, rightX, y, {
    valueColor: discountAmount > 0 ? '#6E6482' : '#221B30',
    strike: discountAmount > 0,
  });
  y += 70;

  const discountLabel =
    discountAmount > 0
      ? order.promoCode === 'flash-sale'
        ? isEn
          ? 'Discount (Flash Sale)'
          : 'Diskon (Diskon Cepat)'
        : `${isEn ? 'Discount' : 'Diskon'}${order.promoCode ? ` (${order.promoCode})` : ''}`
      : isEn
        ? 'Discount'
        : 'Diskon';

  drawRow(
    ctx,
    discountLabel,
    discountAmount > 0 ? `-${formatIDR(discountAmount)}` : formatIDR(0),
    padX,
    rightX,
    y,
    {
      valueColor: discountAmount > 0 ? '#166534' : '#6E6482',
    }
  );
  y += 68;

  // Solid divider before Total
  ctx.strokeStyle = '#E8DFF5';
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.moveTo(padX, y);
  ctx.lineTo(rightX, y);
  ctx.stroke();

  y += 68;

  // Total row
  ctx.textAlign = 'left';
  ctx.font = '700 32px "Plus Jakarta Sans", ui-sans-serif, system-ui, sans-serif';
  ctx.fillStyle = '#221B30';
  ctx.fillText(isEn ? 'Total Payment' : 'Total Pembayaran', padX, y);

  ctx.textAlign = 'right';
  ctx.font = '700 46px "JetBrains Mono", ui-monospace, monospace';
  ctx.fillStyle = '#7C5CBF';
  ctx.fillText(formatIDR(totalAmount), rightX, y);

  // Security reminder box at bottom
  const noticeH = 112;
  const noticeY = cardY + cardH - 168;
  drawRoundedRect(ctx, padX, noticeY, rightX - padX, noticeH, 20);
  ctx.fillStyle = '#FAF9FC';
  ctx.fill();
  ctx.strokeStyle = '#E8DFF5';
  ctx.lineWidth = 2;
  ctx.stroke();

  ctx.textAlign = 'center';
  ctx.font = '700 26px "DM Sans", ui-sans-serif, system-ui, sans-serif';
  ctx.fillStyle = '#403652';
  ctx.fillText(
    isEn ? 'Admins never ask for your password.' : 'Admin tidak pernah meminta password.',
    width / 2,
    noticeY + 42
  );
  ctx.font = '500 21px "DM Sans", ui-sans-serif, system-ui, sans-serif';
  ctx.fillStyle = '#6E6482';
  ctx.fillText(
    isEn
      ? `Keep this receipt as proof of your order at ${BRAND_NAME}.`
      : `Simpan bukti ini sebagai referensi pesanan di ${BRAND_NAME}.`,
    width / 2,
    noticeY + 78
  );

  // Tiny copyright / domain line at bottom of card
  ctx.font = '500 20px "DM Sans", ui-sans-serif, system-ui, sans-serif';
  ctx.fillStyle = '#6E6482';
  ctx.fillText(`${BRAND_NAME} · ${domain}`, width / 2, cardY + cardH - 28);

  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) {
          resolve(blob);
        } else {
          reject(new Error('Failed to export receipt PNG'));
        }
      },
      'image/png',
      1
    );
  });
}

/**
 * Shares the generated PNG receipt via Web Share API on mobile when supported,
 * otherwise triggers a direct download as `armettstore-<OrderID>.png`.
 */
export async function saveOrderReceipt(
  input: OrderReceiptInput
): Promise<'shared' | 'downloaded' | 'cancelled'> {
  const filename = `armettstore-${input.order.orderId}.png`;
  const blob = await generateOrderReceiptBlob(input);
  const file = new File([blob], filename, { type: 'image/png' });

  const nav = typeof navigator !== 'undefined' ? navigator : undefined;
  const canShareFiles =
    Boolean(nav?.share) &&
    typeof nav?.canShare === 'function' &&
    (() => {
      try {
        return nav.canShare({ files: [file] });
      } catch {
        return false;
      }
    })();

  if (canShareFiles && nav?.share) {
    try {
      await nav.share({
        title: `${BRAND_NAME} — ${input.order.orderId}`,
        text:
          input.lang === 'en'
            ? `Order receipt for ${input.order.orderId}`
            : `Bukti pesanan ${input.order.orderId}`,
        files: [file],
      });
      return 'shared';
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        return 'cancelled';
      }
      // Fall back to direct download if share fails for another reason
    }
  }

  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  return 'downloaded';
}
