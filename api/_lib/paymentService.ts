import { FieldValue } from 'firebase-admin/firestore';
import { getAdminDb } from './firebaseAdmin.js';
import { getPaymentGateway } from './payment/index.js';
import { PaymentConfigError, PaymentGatewayError } from './payment/types.js';
import {
  computeServerOrderPricing,
  DEFAULT_PRICE_PER_ROBUX,
  generateServerOrderId,
  isValidPaymentAmountMatch,
  maskWhatsapp,
  normalizeWhatsapp,
  ORDER_ID_RE,
  PRODUCT_ID_RE,
  type PromoData,
  ROBLOX_USERNAME_RE,
  WHATSAPP_RE,
} from './pricing.js';
import { checkRateLimit, lookupRobloxUsername } from './robloxLookup.js';
import {
  sendAdminTelegramOrderPaidAlert,
  sendAdminTelegramOrderReviewAlert,
} from './telegram.js';
import {
  getOperationalScheduleNotice,
  getWibTimeParts,
} from '../../src/utils/operationalHours.js';

export interface ApiResult {
  status: number;
  body: Record<string, unknown>;
}

export type OrderStatus = 'Pending' | 'Paid' | 'Processing' | 'Completed' | 'Cancelled';

export type PaymentTransitionDecision =
  | { action: 'MARK_PAID' }
  | { action: 'MARK_CANCELLED'; reason: string }
  | { action: 'FLAG_REVIEW'; reason: string }
  | { action: 'UPDATE_RAW_ONLY' }
  | { action: 'NOOP'; reason: string };

/**
 * Pure decision function for payment status transitions (unit-testable).
 * Rules:
 * - Only Pending -> Paid on settlement (or capture + accept).
 * - expire / cancel / deny NEVER overwrite Paid, Processing, or Completed.
 * - Late settlement on Cancelled flags needsReview=true ONCE (idempotent via alreadyNeedsReview).
 * - Duplicate settlement webhooks are NOOP (idempotent).
 */
export function decidePaymentStatusAction(
  currentStatus: string,
  gatewayStatus: string,
  fraudStatus = '',
  alreadyNeedsReview = false
): PaymentTransitionDecision {
  const status = String(gatewayStatus || '').toLowerCase();
  const fraud = String(fraudStatus || '').toLowerCase();

  const isSettled = status === 'settlement' || (status === 'capture' && fraud === 'accept');
  const isExpired = status === 'expire';
  const isCancelled = status === 'cancel' || status === 'deny';

  if (currentStatus === 'Paid' || currentStatus === 'Processing' || currentStatus === 'Completed') {
    return { action: 'NOOP', reason: `Order already ${currentStatus}` };
  }

  if (currentStatus === 'Cancelled') {
    if (isSettled) {
      if (alreadyNeedsReview) {
        return { action: 'NOOP', reason: 'Cancelled order already flagged for review' };
      }
      return {
        action: 'FLAG_REVIEW',
        reason:
          'Pembayaran QRIS masuk (settlement) setelah order berstatus Cancelled. Perlu verifikasi manual (kirim Robux atau refund).',
      };
    }
    return { action: 'NOOP', reason: 'Order already Cancelled' };
  }

  // Current status is Pending
  if (isSettled) {
    return { action: 'MARK_PAID' };
  }
  if (isExpired) {
    return { action: 'MARK_CANCELLED', reason: 'Pembayaran QRIS kedaluwarsa.' };
  }
  if (isCancelled) {
    return { action: 'MARK_CANCELLED', reason: 'Pembayaran QRIS dibatalkan.' };
  }
  return { action: 'UPDATE_RAW_ONLY' };
}

interface OrderDocData {
  orderId: string;
  productId: string;
  productName: string;
  robux: number;
  price: number;
  promoCode?: string;
  discountAmount?: number;
  robloxUsername: string;
  maskedWhatsapp: string;
  status: OrderStatus;
  adminNote: string;
  paymentMethod?: string;
  paymentGateway?: string;
  paymentTransactionId?: string;
  qrString?: string | null;
  qrImageUrl?: string | null;
  paymentExpiryAt?: string | null;
  paymentStatusRaw?: string;
  needsReview?: boolean;
  reviewReason?: string;
  paidAt?: unknown;
  createdAt?: unknown;
  updatedAt?: unknown;
}

async function readStoreSettings(db: FirebaseFirestore.Firestore) {
  const snap = await db.doc('settings/store').get();
  if (!snap.exists) {
    return {
      isOpen: true,
      pricePerRobux: DEFAULT_PRICE_PER_ROBUX,
      openHour: 7,
      closeHour: 22,
      storeName: 'ArmetStore',
    };
  }
  const data = snap.data() || {};
  return {
    isOpen: data.isOpen !== false,
    pricePerRobux:
      typeof data.pricePerRobux === 'number' && data.pricePerRobux >= 10
        ? data.pricePerRobux
        : DEFAULT_PRICE_PER_ROBUX,
    openHour: typeof data.openHour === 'number' ? data.openHour : 7,
    closeHour: typeof data.closeHour === 'number' ? data.closeHour : 22,
    storeName: typeof data.storeName === 'string' && data.storeName.trim() ? data.storeName.trim() : 'ArmetStore',
  };
}

export async function handleCreatePayment(
  rawBody: Record<string, unknown> | undefined,
  clientIp: string
): Promise<ApiResult> {
  const rate = checkRateLimit(`pay-create:${clientIp}`, 12, 60_000);
  if (!rate.allowed) {
    return {
      status: 429,
      body: {
        error: `Terlalu banyak percobaan membuat pesanan. Coba lagi dalam ${rate.retryAfterSeconds ?? 15} detik.`,
      },
    };
  }

  const body = rawBody || {};
  const productId = String(body.productId || '').trim();
  const customRobuxRaw = body.customRobux;
  const rawUsername = String(body.username || '').trim().replace(/^@/, '');
  const cleanPhone = normalizeWhatsapp(String(body.whatsapp || ''));
  const rawPromoCode = typeof body.promoCode === 'string' ? body.promoCode : '';
  const confirmUnverified = body.confirmUnverifiedUsername === true;

  // NOTE: Never read price, discountAmount, or total from the browser body.

  if (!PRODUCT_ID_RE.test(productId)) {
    return { status: 400, body: { error: 'ID produk tidak valid.' } };
  }

  if (!ROBLOX_USERNAME_RE.test(rawUsername)) {
    return {
      status: 400,
      body: { error: 'Username Roblox harus 3–20 karakter (huruf, angka, atau underscore).' },
    };
  }

  if (!WHATSAPP_RE.test(cleanPhone)) {
    return {
      status: 400,
      body: { error: 'Nomor WhatsApp harus 8–20 digit angka.' },
    };
  }

  let db: FirebaseFirestore.Firestore;
  try {
    db = getAdminDb();
  } catch (err) {
    console.error('Firebase Admin init failed:', err instanceof Error ? err.message : String(err));
    return {
      status: 503,
      body: {
        error: 'Server database belum siap memproses pembayaran otomatis. Hubungi admin toko.',
      },
    };
  }

  try {
    // 1. Verify store is open (server-side enforcement)
    const storeSettings = await readStoreSettings(db);
    if (!storeSettings.isOpen) {
      return {
        status: 403,
        body: { error: 'Toko sedang tutup sementara. Silakan coba lagi pada jam operasional.' },
      };
    }

    // 2. Verify product & authoritative price from Firestore
    let robux = 0;
    let subtotal = 0;
    let productName = '';

    if (productId === 'custom-robux') {
      robux = Math.floor(Number(customRobuxRaw));
      if (!Number.isFinite(robux) || robux < 10 || robux > 100_000) {
        return { status: 400, body: { error: 'Jumlah custom Robux harus antara 10 hingga 100.000.' } };
      }
      subtotal = robux * storeSettings.pricePerRobux;
      productName = `${robux.toLocaleString('id-ID')} Robux (Custom)`;
    } else {
      const productSnap = await db.collection('products').doc(productId).get();
      if (!productSnap.exists) {
        return { status: 404, body: { error: 'Paket Robux tidak ditemukan.' } };
      }
      const pData = productSnap.data() || {};
      if (pData.isActive !== true) {
        return { status: 400, body: { error: 'Paket Robux ini sedang tidak aktif.' } };
      }
      robux = Math.floor(Number(pData.robux));
      subtotal = Math.floor(Number(pData.price));
      productName = String(pData.name || `${robux} Robux`).slice(0, 80);
    }

    // 3. Recompute promo strictly on server
    const cleanPromoCode = rawPromoCode.trim().toUpperCase();
    let promoData: PromoData | null = null;
    if (cleanPromoCode) {
      const promoSnap = await db.collection('promos').doc(cleanPromoCode).get();
      if (promoSnap.exists) {
        promoData = promoSnap.data() as PromoData;
      }
    }

    const pricing = computeServerOrderPricing({
      subtotal,
      robux,
      promoCode: cleanPromoCode,
      promoData,
    });
    if (!pricing.ok) {
      return { status: 400, body: { error: pricing.error || 'Kode promo tidak valid.' } };
    }

    // 4. Verify Roblox username server-side
    const lookup = await lookupRobloxUsername(rawUsername, { bypassRateLimit: true });
    let finalUsername = rawUsername;
    if (lookup.body.exists && lookup.body.username) {
      finalUsername = lookup.body.username;
    } else if (lookup.body.errorType === 'NOT_FOUND' || lookup.body.errorType === 'INVALID_FORMAT') {
      return {
        status: 400,
        body: {
          error:
            lookup.body.error ||
            `Username "${rawUsername}" tidak ditemukan di Roblox. Mohon periksa ejaan.`,
          errorType: lookup.body.errorType,
        },
      };
    } else if (!confirmUnverified) {
      return {
        status: 400,
        body: {
          error:
            'Server Roblox sedang gangguan. Centang kotak konfirmasi username jika kamu yakin sudah benar.',
          errorType: lookup.body.errorType || 'UNAVAILABLE',
        },
      };
    }

    // 5. Create QRIS charge via gateway adapter
    const gateway = getPaymentGateway();
    const orderId = generateServerOrderId();
    const charge = await gateway.createQrisCharge({
      orderId,
      grossAmount: pricing.finalPrice,
      itemId: productId,
      itemName: `${productName} (@${finalUsername})`,
      customerUsername: finalUsername,
      expiryMinutes: 15,
    });

    // 6. Persist order + private PII + deterministic admin new_order notification atomically
    const masked = maskWhatsapp(cleanPhone);
    const now = FieldValue.serverTimestamp();
    const batch = db.batch();

    const orderDoc: Record<string, unknown> = {
      orderId,
      productId,
      productName,
      robux,
      price: pricing.finalPrice,
      robloxUsername: finalUsername,
      maskedWhatsapp: masked,
      status: 'Pending',
      adminNote: '',
      paymentMethod: 'qris',
      paymentGateway: charge.gateway,
      paymentTransactionId: charge.transactionId,
      qrString: charge.qrString,
      qrImageUrl: charge.qrImageUrl,
      paymentExpiryAt: charge.expiryTimeIso,
      paymentStatusRaw: charge.rawStatus,
      createdAt: now,
      updatedAt: now,
    };

    if (pricing.appliedPromoCode && pricing.discountAmount > 0) {
      orderDoc.promoCode = pricing.appliedPromoCode;
      orderDoc.discountAmount = pricing.discountAmount;
    }

    batch.set(db.collection('orders').doc(orderId), orderDoc);
    batch.set(db.collection('orderPrivate').doc(orderId), {
      orderId,
      whatsapp: cleanPhone,
      createdAt: now,
    });
    batch.set(db.collection('notifications').doc(`order_new_${orderId}`), {
      audience: 'admin',
      orderId,
      title: `Pesanan Baru ${orderId}`,
      message: `@${finalUsername} membuat pesanan ${robux} Robux (Rp${pricing.finalPrice.toLocaleString('id-ID')}) — menunggu QRIS.`,
      type: 'new_order',
      isRead: false,
      createdAt: now,
    });

    await batch.commit();

    const schedule = getOperationalScheduleNotice(new Date(), {
      openHour: storeSettings.openHour,
      closeHour: storeSettings.closeHour,
    });

    return {
      status: 201,
      body: {
        orderId,
        productName,
        robux,
        subtotal: pricing.subtotal,
        discountAmount: pricing.discountAmount,
        promoCode: pricing.appliedPromoCode || null,
        price: pricing.finalPrice,
        username: finalUsername,
        status: 'Pending',
        paymentGateway: charge.gateway,
        qrString: charge.qrString,
        qrImageUrl: charge.qrImageUrl,
        paymentExpiryAt: charge.expiryTimeIso,
        operationalNotice: schedule.message,
        operationalState: schedule.state,
        wibTime: schedule.wibTime,
      },
    };
  } catch (err) {
    if (err instanceof PaymentConfigError || err instanceof PaymentGatewayError) {
      return { status: err.statusCode, body: { error: err.message } };
    }
    console.error('handleCreatePayment error:', err instanceof Error ? err.message : String(err));
    return {
      status: 500,
      body: { error: 'Gagal membuat pesanan pembayaran QRIS. Silakan coba lagi.' },
    };
  }
}

async function applyGatewayStatusIdempotently(params: {
  db: FirebaseFirestore.Firestore;
  orderId: string;
  transactionId: string;
  grossAmount: string;
  transactionStatus: string;
  fraudStatus: string;
}): Promise<{
  ok: boolean;
  httpStatus: number;
  error?: string;
  newStatus?: OrderStatus;
  didTransitionToPaid: boolean;
  didFlagReview: boolean;
  orderData?: OrderDocData;
}> {
  const orderRef = params.db.collection('orders').doc(params.orderId);
  let didTransitionToPaid = false;
  let didFlagReview = false;
  let reviewReason = '';
  let finalStatus: OrderStatus = 'Pending';
  let snapshotOrderData: OrderDocData | undefined;

  const txResult = await params.db.runTransaction(async (tx) => {
    const snap = await tx.get(orderRef);
    if (!snap.exists) {
      return { ok: false, httpStatus: 404, error: 'Order tidak ditemukan.' };
    }

    const order = snap.data() as OrderDocData;
    snapshotOrderData = order;

    if (!isValidPaymentAmountMatch(order.price, params.grossAmount)) {
      return {
        ok: false,
        httpStatus: 400,
        error: 'Nominal pembayaran tidak cocok dengan harga order.',
      };
    }

    const decision = decidePaymentStatusAction(
      order.status,
      params.transactionStatus,
      params.fraudStatus,
      Boolean(order.needsReview)
    );
    finalStatus = order.status;

    if (decision.action === 'NOOP') {
      return { ok: true, httpStatus: 200 };
    }

    const now = FieldValue.serverTimestamp();
    if (decision.action === 'MARK_PAID') {
      finalStatus = 'Paid';
      didTransitionToPaid = true;

      tx.update(orderRef, {
        status: 'Paid',
        paymentStatusRaw: params.transactionStatus,
        paymentTransactionId: params.transactionId || order.paymentTransactionId || '',
        paidAt: now,
        updatedAt: now,
      });

      const paidNotifRef = params.db.collection('notifications').doc(`order_paid_${params.orderId}`);
      tx.set(
        paidNotifRef,
        {
          audience: 'admin',
          orderId: params.orderId,
          title: `Pembayaran Diterima — ${params.orderId}`,
          message: `@${order.robloxUsername} telah melunasi ${order.robux} Robux (Rp${Math.round(order.price).toLocaleString('id-ID')}) via QRIS.`,
          type: 'paid',
          isRead: false,
          createdAt: now,
        },
        { merge: false }
      );
      return { ok: true, httpStatus: 200 };
    }

    if (decision.action === 'FLAG_REVIEW') {
      didFlagReview = true;
      reviewReason = decision.reason;

      tx.update(orderRef, {
        needsReview: true,
        reviewReason: decision.reason,
        paymentStatusRaw: params.transactionStatus,
        paymentTransactionId: params.transactionId || order.paymentTransactionId || '',
        updatedAt: now,
      });

      const reviewNotifRef = params.db
        .collection('notifications')
        .doc(`order_review_${params.orderId}`);
      tx.set(
        reviewNotifRef,
        {
          audience: 'admin',
          orderId: params.orderId,
          title: `Perlu Review Manual — ${params.orderId}`,
          message: `@${order.robloxUsername} (${order.robux}R, Rp${Math.round(order.price).toLocaleString('id-ID')}): pembayaran settlement masuk setelah order Cancelled.`,
          type: 'review_required',
          isRead: false,
          createdAt: now,
        },
        { merge: false }
      );
      return { ok: true, httpStatus: 200 };
    }

    if (decision.action === 'MARK_CANCELLED') {
      finalStatus = 'Cancelled';
      tx.update(orderRef, {
        status: 'Cancelled',
        adminNote: order.adminNote || decision.reason,
        paymentStatusRaw: params.transactionStatus,
        paymentTransactionId: params.transactionId || order.paymentTransactionId || '',
        updatedAt: now,
      });
      return { ok: true, httpStatus: 200 };
    }

    // UPDATE_RAW_ONLY
    tx.update(orderRef, {
      paymentStatusRaw: params.transactionStatus,
      paymentTransactionId: params.transactionId || order.paymentTransactionId || '',
      updatedAt: now,
    });
    return { ok: true, httpStatus: 200 };
  });

  if (!txResult.ok) {
    return { ...txResult, didTransitionToPaid: false, didFlagReview: false };
  }

  // Phase 5: Send Telegram alert ONLY on first transition to Paid or first FLAG_REVIEW.
  // Failure MUST NOT rollback Firestore state.
  if (didTransitionToPaid && snapshotOrderData) {
    try {
      const storeSettings = await readStoreSettings(params.db);
      const nowDate = new Date();
      const schedule = getOperationalScheduleNotice(nowDate, {
        openHour: storeSettings.openHour,
        closeHour: storeSettings.closeHour,
      });
      const wib = getWibTimeParts(nowDate);
      await sendAdminTelegramOrderPaidAlert({
        orderId: snapshotOrderData.orderId,
        robloxUsername: snapshotOrderData.robloxUsername,
        robux: snapshotOrderData.robux,
        price: snapshotOrderData.price,
        promoCode: snapshotOrderData.promoCode,
        discountAmount: snapshotOrderData.discountAmount,
        operationalMessage: schedule.message,
        paidAtWib: wib.formattedTime,
      });
    } catch (err) {
      console.error('Non-fatal Telegram alert error:', err instanceof Error ? err.message : String(err));
    }
  } else if (didFlagReview && snapshotOrderData) {
    try {
      const wib = getWibTimeParts(new Date());
      await sendAdminTelegramOrderReviewAlert({
        orderId: snapshotOrderData.orderId,
        robloxUsername: snapshotOrderData.robloxUsername,
        robux: snapshotOrderData.robux,
        price: snapshotOrderData.price,
        reason: reviewReason,
        detectedAtWib: wib.formattedTime,
      });
    } catch (err) {
      console.error('Non-fatal Telegram review alert error:', err instanceof Error ? err.message : String(err));
    }
  }

  return {
    ok: true,
    httpStatus: 200,
    newStatus: finalStatus,
    didTransitionToPaid,
    didFlagReview,
    orderData: snapshotOrderData,
  };
}

export async function handlePaymentWebhook(
  rawBody: Record<string, unknown> | undefined
): Promise<ApiResult> {
  const payload = rawBody || {};
  const gateway = getPaymentGateway();

  // 1. Verify webhook signature
  if (!gateway.verifyWebhookSignature(payload)) {
    return { status: 401, body: { error: 'Signature webhook tidak valid.' } };
  }

  const event = gateway.normalizeWebhookEvent(payload);
  if (!event || !ORDER_ID_RE.test(event.orderId)) {
    return { status: 400, body: { error: 'Payload webhook tidak valid.' } };
  }

  let db: FirebaseFirestore.Firestore;
  try {
    db = getAdminDb();
  } catch (err) {
    console.error('Firebase Admin init failed in webhook:', err instanceof Error ? err.message : String(err));
    return { status: 503, body: { error: 'Database server belum siap.' } };
  }

  try {
    // 2. Verify order exists and webhook amount matches
    const orderSnap = await db.collection('orders').doc(event.orderId).get();
    if (!orderSnap.exists) {
      return { status: 404, body: { error: 'Order tidak ditemukan.' } };
    }
    const order = orderSnap.data() as OrderDocData;
    if (!isValidPaymentAmountMatch(order.price, event.grossAmount)) {
      return { status: 400, body: { error: 'Nominal webhook tidak cocok dengan order.' } };
    }

    // 3. Always re-confirm transaction status directly with Midtrans API
    const verifiedStatus = await gateway.getTransactionStatus(event.orderId);
    if (verifiedStatus.orderId !== event.orderId) {
      return { status: 400, body: { error: 'Order ID dari gateway tidak cocok.' } };
    }
    if (!isValidPaymentAmountMatch(order.price, verifiedStatus.grossAmount)) {
      return { status: 400, body: { error: 'Nominal terverifikasi dari gateway tidak cocok.' } };
    }

    // 4. Apply idempotent state transition
    const result = await applyGatewayStatusIdempotently({
      db,
      orderId: event.orderId,
      transactionId: verifiedStatus.transactionId || event.transactionId,
      grossAmount: verifiedStatus.grossAmount,
      transactionStatus: verifiedStatus.transactionStatus,
      fraudStatus: verifiedStatus.fraudStatus,
    });

    if (!result.ok) {
      return { status: result.httpStatus, body: { error: result.error } };
    }

    return {
      status: 200,
      body: {
        ok: true,
        orderId: event.orderId,
        status: result.newStatus,
        transitionedToPaid: result.didTransitionToPaid,
        flaggedForReview: result.didFlagReview,
      },
    };
  } catch (err) {
    if (err instanceof PaymentConfigError || err instanceof PaymentGatewayError) {
      return { status: err.statusCode, body: { error: err.message } };
    }
    console.error('handlePaymentWebhook error:', err instanceof Error ? err.message : String(err));
    return { status: 500, body: { error: 'Gagal memproses webhook pembayaran.' } };
  }
}

export async function handleCheckPaymentStatus(
  rawOrderId: string,
  clientIp: string
): Promise<ApiResult> {
  const rate = checkRateLimit(`pay-status:${clientIp}`, 30, 60_000);
  if (!rate.allowed) {
    return {
      status: 429,
      body: { error: 'Terlalu banyak permintaan cek status. Coba lagi sebentar.' },
    };
  }

  const orderId = String(rawOrderId || '').trim().toUpperCase();
  if (!ORDER_ID_RE.test(orderId)) {
    return { status: 400, body: { error: 'Order ID tidak valid.' } };
  }

  let db: FirebaseFirestore.Firestore;
  try {
    db = getAdminDb();
  } catch {
    return { status: 503, body: { error: 'Database server belum siap.' } };
  }

  try {
    const orderSnap = await db.collection('orders').doc(orderId).get();
    if (!orderSnap.exists) {
      return { status: 404, body: { error: 'Pesanan tidak ditemukan.' } };
    }
    let order = orderSnap.data() as OrderDocData;

    // If order is still Pending QRIS, actively confirm status with gateway
    if (order.status === 'Pending' && order.paymentGateway) {
      try {
        const gateway = getPaymentGateway();
        const verified = await gateway.getTransactionStatus(orderId);
        if (
          verified.orderId === orderId &&
          isValidPaymentAmountMatch(order.price, verified.grossAmount)
        ) {
          const applied = await applyGatewayStatusIdempotently({
            db,
            orderId,
            transactionId: verified.transactionId,
            grossAmount: verified.grossAmount,
            transactionStatus: verified.transactionStatus,
            fraudStatus: verified.fraudStatus,
          });
          if (applied.ok && applied.newStatus) {
            order = { ...order, status: applied.newStatus, paymentStatusRaw: verified.transactionStatus };
          }
        }
      } catch (err) {
        // Return current Firestore state cleanly if gateway is momentarily unreachable
        console.error('Status sync warning:', err instanceof Error ? err.message : String(err));
      }
    }

    const storeSettings = await readStoreSettings(db);
    const schedule = getOperationalScheduleNotice(new Date(), {
      openHour: storeSettings.openHour,
      closeHour: storeSettings.closeHour,
    });

    return {
      status: 200,
      body: {
        orderId: order.orderId,
        status: order.status,
        price: order.price,
        robux: order.robux,
        robloxUsername: order.robloxUsername,
        paymentExpiryAt: order.paymentExpiryAt || null,
        paymentStatusRaw: order.paymentStatusRaw || null,
        operationalNotice: schedule.message,
        operationalState: schedule.state,
        wibTime: schedule.wibTime,
      },
    };
  } catch (err) {
    console.error('handleCheckPaymentStatus error:', err instanceof Error ? err.message : String(err));
    return { status: 500, body: { error: 'Gagal memeriksa status pembayaran.' } };
  }
}
