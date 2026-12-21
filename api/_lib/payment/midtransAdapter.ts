import crypto from 'crypto';
import {
  type GatewayStatusResult,
  type NormalizedWebhookEvent,
  PaymentConfigError,
  type PaymentGatewayAdapter,
  PaymentGatewayError,
  type QrisChargeInput,
  type QrisChargeResult,
} from './types.js';

function formatMidtransOrderTimeWib(date: Date = new Date()): string {
  const formatter = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Jakarta',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
  const parts = formatter.formatToParts(date);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '00';
  const hourRaw = get('hour');
  const hour = hourRaw === '24' ? '00' : hourRaw;
  return `${get('year')}-${get('month')}-${get('day')} ${hour}:${get('minute')}:${get('second')} +0700`;
}

function parseMidtransTimestampToIso(value: unknown): string | null {
  if (typeof value !== 'string' || !value.trim()) return null;
  const trimmed = value.trim();
  // Midtrans returns "yyyy-MM-dd HH:mm:ss" in WIB (+07:00)
  const normalized = trimmed.includes('T')
    ? trimmed
    : trimmed.replace(' ', 'T') + (/[+-]\d{2}:?\d{2}|Z$/i.test(trimmed) ? '' : '+07:00');
  const parsed = new Date(normalized);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed.toISOString();
}

export function computeMidtransSignature(
  orderId: string,
  statusCode: string,
  grossAmount: string,
  secretKey: string
): string {
  return crypto
    .createHash('sha512')
    .update(`${orderId}${statusCode}${grossAmount}${secretKey}`)
    .digest('hex');
}

export function verifyMidtransSignatureValue(params: {
  orderId: string;
  statusCode: string;
  grossAmount: string;
  signatureKey: string;
  secretKey: string;
}): boolean {
  if (
    !params.orderId ||
    !params.statusCode ||
    !params.grossAmount ||
    !params.signatureKey ||
    !params.secretKey
  ) {
    return false;
  }
  const expected = computeMidtransSignature(
    params.orderId,
    params.statusCode,
    params.grossAmount,
    params.secretKey
  );
  const actualBuf = Buffer.from(params.signatureKey.toLowerCase(), 'utf-8');
  const expectedBuf = Buffer.from(expected.toLowerCase(), 'utf-8');
  if (actualBuf.length !== expectedBuf.length) {
    return false;
  }
  return crypto.timingSafeEqual(actualBuf, expectedBuf);
}

interface MidtransChargeResponse {
  status_code?: string;
  status_message?: string;
  transaction_id?: string;
  order_id?: string;
  gross_amount?: string;
  transaction_status?: string;
  fraud_status?: string;
  qr_string?: string;
  expiry_time?: string;
  actions?: Array<{ name?: string; method?: string; url?: string }>;
}

export class MidtransQrisAdapter implements PaymentGatewayAdapter {
  readonly name = 'midtrans';

  private getConfig() {
    const serverKey = process.env.MIDTRANS_SERVER_KEY?.trim() || '';
    const signatureSecret = process.env.MIDTRANS_SIGNATURE_KEY?.trim() || serverKey;
    const isProduction = process.env.MIDTRANS_IS_PRODUCTION === 'true';
    const baseUrl = isProduction
      ? 'https://api.midtrans.com'
      : 'https://api.sandbox.midtrans.com';
    return { serverKey, signatureSecret, isProduction, baseUrl };
  }

  private getAuthHeader(serverKey: string): string {
    return `Basic ${Buffer.from(`${serverKey}:`).toString('base64')}`;
  }

  private async requestJson<T>(url: string, init: RequestInit, timeoutMs = 12_000): Promise<{ ok: boolean; status: number; data: T }> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(url, { ...init, signal: controller.signal });
      const data = (await res.json()) as T;
      return { ok: res.ok, status: res.status, data };
    } finally {
      clearTimeout(timer);
    }
  }

  async createQrisCharge(input: QrisChargeInput): Promise<QrisChargeResult> {
    const { serverKey, baseUrl } = this.getConfig();
    if (!serverKey) {
      throw new PaymentConfigError(
        'Konfigurasi pembayaran QRIS (MIDTRANS_SERVER_KEY) belum diisi di server.'
      );
    }

    const grossAmount = Math.round(input.grossAmount);
    if (!Number.isFinite(grossAmount) || grossAmount < 1) {
      throw new PaymentGatewayError('Nominal pembayaran tidak valid.', 400);
    }

    const expiryMinutes = input.expiryMinutes ?? 15;
    const payload = {
      payment_type: 'qris',
      transaction_details: {
        order_id: input.orderId,
        gross_amount: grossAmount,
      },
      qris: {
        acquirer: 'gopay',
      },
      item_details: [
        {
          id: input.itemId.slice(0, 50),
          price: grossAmount,
          quantity: 1,
          name: input.itemName.slice(0, 50),
        },
      ],
      customer_details: {
        first_name: input.customerUsername.slice(0, 50),
      },
      custom_expiry: {
        order_time: formatMidtransOrderTimeWib(new Date()),
        expiry_duration: expiryMinutes,
        unit: 'minute',
      },
    };

    try {
      const { ok, status, data } = await this.requestJson<MidtransChargeResponse>(
        `${baseUrl}/v2/charge`,
        {
          method: 'POST',
          headers: {
            Accept: 'application/json',
            'Content-Type': 'application/json',
            Authorization: this.getAuthHeader(serverKey),
          },
          body: JSON.stringify(payload),
        }
      );

      if (!ok || (data.status_code !== '201' && data.status_code !== '200')) {
        const message =
          data.status_message || `Midtrans gagal membuat QRIS (status ${status}).`;
        throw new PaymentGatewayError(message, status >= 400 && status < 500 ? 400 : 502);
      }

      const actions = Array.isArray(data.actions) ? data.actions : [];
      const qrAction =
        actions.find((a) => a.name === 'generate-qr-code-v2' && a.url?.startsWith('https://')) ||
        actions.find((a) => a.name === 'generate-qr-code' && a.url?.startsWith('https://')) ||
        null;

      const expiryTimeIso =
        parseMidtransTimestampToIso(data.expiry_time) ||
        new Date(Date.now() + expiryMinutes * 60_000).toISOString();

      return {
        gateway: this.name,
        transactionId: data.transaction_id || '',
        orderId: data.order_id || input.orderId,
        grossAmount,
        qrString: typeof data.qr_string === 'string' && data.qr_string ? data.qr_string : null,
        qrImageUrl: qrAction?.url || null,
        expiryTimeIso,
        rawStatus: String(data.transaction_status || 'pending'),
      };
    } catch (err) {
      if (err instanceof PaymentConfigError || err instanceof PaymentGatewayError) {
        throw err;
      }
      throw new PaymentGatewayError(
        'Gagal terhubung ke gateway pembayaran QRIS. Silakan coba beberapa saat lagi.',
        502
      );
    }
  }

  verifyWebhookSignature(payload: Record<string, unknown>): boolean {
    const { signatureSecret } = this.getConfig();
    if (!signatureSecret) {
      return false;
    }
    const orderId = String(payload.order_id ?? '');
    const statusCode = String(payload.status_code ?? '');
    const grossAmount = String(payload.gross_amount ?? '');
    const signatureKey = String(payload.signature_key ?? '');

    return verifyMidtransSignatureValue({
      orderId,
      statusCode,
      grossAmount,
      signatureKey,
      secretKey: signatureSecret,
    });
  }

  normalizeWebhookEvent(payload: Record<string, unknown>): NormalizedWebhookEvent | null {
    const orderId = String(payload.order_id ?? '').trim();
    const transactionStatus = String(payload.transaction_status ?? '').trim().toLowerCase();
    const grossAmount = String(payload.gross_amount ?? '').trim();
    const statusCode = String(payload.status_code ?? '').trim();
    if (!orderId || !transactionStatus || !grossAmount) {
      return null;
    }
    return {
      orderId,
      transactionId: String(payload.transaction_id ?? '').trim(),
      statusCode,
      grossAmount,
      transactionStatus,
      fraudStatus: String(payload.fraud_status ?? '').trim().toLowerCase(),
      expiryTimeIso: parseMidtransTimestampToIso(payload.expiry_time),
    };
  }

  async getTransactionStatus(orderId: string): Promise<GatewayStatusResult> {
    const { serverKey, baseUrl } = this.getConfig();
    if (!serverKey) {
      throw new PaymentConfigError(
        'Konfigurasi pembayaran QRIS (MIDTRANS_SERVER_KEY) belum diisi di server.'
      );
    }

    try {
      const { ok, status, data } = await this.requestJson<MidtransChargeResponse>(
        `${baseUrl}/v2/${encodeURIComponent(orderId)}/status`,
        {
          method: 'GET',
          headers: {
            Accept: 'application/json',
            Authorization: this.getAuthHeader(serverKey),
          },
        }
      );

      if (!ok || !data.order_id || !data.transaction_status) {
        throw new PaymentGatewayError(
          data.status_message || `Gagal memeriksa status transaksi di Midtrans (${status}).`,
          status === 404 ? 404 : 502
        );
      }

      return {
        orderId: data.order_id,
        transactionId: String(data.transaction_id || ''),
        statusCode: String(data.status_code || ''),
        grossAmount: String(data.gross_amount || ''),
        transactionStatus: String(data.transaction_status).toLowerCase(),
        fraudStatus: String(data.fraud_status || '').toLowerCase(),
        expiryTimeIso: parseMidtransTimestampToIso(data.expiry_time),
      };
    } catch (err) {
      if (err instanceof PaymentConfigError || err instanceof PaymentGatewayError) {
        throw err;
      }
      throw new PaymentGatewayError(
        'Tidak dapat menghubungi Midtrans untuk memverifikasi status pembayaran.',
        502
      );
    }
  }
}
