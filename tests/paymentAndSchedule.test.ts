import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { computeServerOrderPricing, isValidPaymentAmountMatch } from '../api/_lib/pricing.js';
import {
  computeMidtransSignature,
  verifyMidtransSignatureValue,
} from '../api/_lib/payment/midtransAdapter.js';
import { decidePaymentStatusAction } from '../api/_lib/paymentService.js';
import {
  buildPaymentProofWaUrl,
  getOperationalScheduleNotice,
} from '../src/utils/operationalHours.js';
import { ALLOWED_ADMIN_ORDER_TRANSITIONS } from '../src/types/store.js';

test('pricing rejects fake promo, inactive promo, wrong tier, and Rp0 final price', () => {
  const noPromo = computeServerOrderPricing({
    subtotal: 15000,
    robux: 100,
    promoCode: '',
    promoData: null,
  });
  assert.equal(noPromo.ok, true);
  assert.equal(noPromo.discountAmount, 0);
  assert.equal(noPromo.finalPrice, 15000);

  const fakePromo = computeServerOrderPricing({
    subtotal: 15000,
    robux: 100,
    promoCode: 'PALSU99',
    promoData: null,
  });
  assert.equal(fakePromo.ok, false);

  const zeroPricePromo = computeServerOrderPricing({
    subtotal: 15000,
    robux: 100,
    promoCode: 'GRATIS100',
    promoData: {
      discountType: 'percent',
      discountValue: 100,
      minOrder: 0,
      maxDiscount: 0,
      isActive: true,
    },
  });
  assert.equal(zeroPricePromo.ok, false);

  const inactivePromo = computeServerOrderPricing({
    subtotal: 15000,
    robux: 100,
    promoCode: 'MATI10',
    promoData: {
      discountType: 'percent',
      discountValue: 10,
      minOrder: 0,
      maxDiscount: 0,
      isActive: false,
    },
  });
  assert.equal(inactivePromo.ok, false);

  const wrongTierPromo = computeServerOrderPricing({
    subtotal: 15000,
    robux: 100,
    promoCode: 'KHUSUS500',
    promoData: {
      discountType: 'percent',
      discountValue: 10,
      minOrder: 0,
      maxDiscount: 0,
      targetRobux: [500],
      isActive: true,
    },
  });
  assert.equal(wrongTierPromo.ok, false);

  const validPromo = computeServerOrderPricing({
    subtotal: 15000,
    robux: 100,
    promoCode: 'HEMAT12',
    promoData: {
      discountType: 'percent',
      discountValue: 12,
      minOrder: 15000,
      maxDiscount: 5000,
      targetRobux: [100],
      isActive: true,
    },
  });
  assert.equal(validPromo.ok, true);
  assert.equal(validPromo.discountAmount, 1800);
  assert.equal(validPromo.finalPrice, 13200);
});

test('payment amount matcher handles decimal strings and rejects mismatches', () => {
  assert.equal(isValidPaymentAmountMatch(15000, '15000.00'), true);
  assert.equal(isValidPaymentAmountMatch(15000, 15000), true);
  assert.equal(isValidPaymentAmountMatch(15000, '14999.00'), false);
  assert.equal(isValidPaymentAmountMatch(15000, 0), false);
});

test('Midtrans SHA-512 webhook signature rejects invalid or tampered payloads', () => {
  const secret = 'test-server-key-123';
  const validSig = computeMidtransSignature('ARM-261220-ABCDE', '200', '15000.00', secret);
  assert.equal(
    verifyMidtransSignatureValue({
      orderId: 'ARM-261220-ABCDE',
      statusCode: '200',
      grossAmount: '15000.00',
      signatureKey: validSig,
      secretKey: secret,
    }),
    true
  );
  assert.equal(
    verifyMidtransSignatureValue({
      orderId: 'ARM-261220-ABCDE',
      statusCode: '200',
      grossAmount: '15000.00',
      signatureKey: 'deadbeef',
      secretKey: secret,
    }),
    false
  );
  assert.equal(
    verifyMidtransSignatureValue({
      orderId: 'ARM-261220-ABCDE',
      statusCode: '200',
      grossAmount: '1000.00',
      signatureKey: validSig,
      secretKey: secret,
    }),
    false
  );
});

test('payment status transitions are idempotent and flag late settlement on Cancelled once', () => {
  assert.deepEqual(decidePaymentStatusAction('Pending', 'settlement'), { action: 'MARK_PAID' });
  assert.deepEqual(decidePaymentStatusAction('Paid', 'settlement'), {
    action: 'NOOP',
    reason: 'Order already Paid',
  });
  assert.deepEqual(decidePaymentStatusAction('Pending', 'expire'), {
    action: 'MARK_CANCELLED',
    reason: 'Pembayaran QRIS kedaluwarsa.',
  });
  assert.deepEqual(decidePaymentStatusAction('Paid', 'expire'), {
    action: 'NOOP',
    reason: 'Order already Paid',
  });
  assert.deepEqual(decidePaymentStatusAction('Processing', 'cancel'), {
    action: 'NOOP',
    reason: 'Order already Processing',
  });
  assert.deepEqual(decidePaymentStatusAction('Pending', 'capture', 'accept'), {
    action: 'MARK_PAID',
  });
  assert.deepEqual(decidePaymentStatusAction('Pending', 'pending'), {
    action: 'UPDATE_RAW_ONLY',
  });

  // Late settlement on Cancelled order flags manual review ONCE
  const firstLate = decidePaymentStatusAction('Cancelled', 'settlement', '', false);
  assert.equal(firstLate.action, 'FLAG_REVIEW');

  // Duplicate settlement webhook on already-flagged Cancelled order is NOOP
  const secondLate = decidePaymentStatusAction('Cancelled', 'settlement', '', true);
  assert.deepEqual(secondLate, {
    action: 'NOOP',
    reason: 'Cancelled order already flagged for review',
  });
});

test('admin status transition matrix allows manual fulfillment from Pending', () => {
  assert.equal(ALLOWED_ADMIN_ORDER_TRANSITIONS.Pending.includes('Paid'), true);
  assert.equal(ALLOWED_ADMIN_ORDER_TRANSITIONS.Pending.includes('Processing'), true);
  assert.equal(ALLOWED_ADMIN_ORDER_TRANSITIONS.Pending.includes('Completed'), true);
  assert.equal(ALLOWED_ADMIN_ORDER_TRANSITIONS.Pending.includes('Cancelled'), true);
  assert.equal(ALLOWED_ADMIN_ORDER_TRANSITIONS.Paid.includes('Processing'), true);
  assert.equal(ALLOWED_ADMIN_ORDER_TRANSITIONS.Processing.includes('Completed'), true);
});

test('WIB operational schedule boundaries return exact required messages', () => {
  const h2259 = getOperationalScheduleNotice(new Date('2026-12-20T15:59:00Z')); // 22:59 WIB
  assert.equal(h2259.message, 'Order diproses hari ini.');
  assert.equal(h2259.state, 'active');

  const h2300 = getOperationalScheduleNotice(new Date('2026-12-20T16:00:00Z')); // 23:00 WIB
  assert.equal(h2300.message, 'Order masuk di atas jam 23.00, dikirim besok mulai jam 07.00 WIB.');
  assert.equal(h2300.state, 'late_night');

  const h0659 = getOperationalScheduleNotice(new Date('2026-12-20T23:59:00Z')); // 06:59 WIB
  assert.equal(h0659.message, 'Order diproses hari ini mulai jam 07.00 WIB.');
  assert.equal(h0659.state, 'early_morning');

  const h0700 = getOperationalScheduleNotice(new Date('2026-12-21T00:00:00Z')); // 07:00 WIB
  assert.equal(h0700.message, 'Order diproses hari ini.');
  assert.equal(h0700.state, 'active');
});

test('all relative imports in api/ use explicit .js extensions for Node ESM', () => {
  const apiDir = path.resolve(process.cwd(), 'api');
  const walk = (dir: string): string[] =>
    fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
      const full = path.join(dir, entry.name);
      return entry.isDirectory() ? walk(full) : entry.name.endsWith('.ts') ? [full] : [];
    });

  const relImportRe = /from\s+['"](\.\.?\/[^'"]+)['"]/g;
  const missingExt: string[] = [];

  for (const file of walk(apiDir)) {
    const content = fs.readFileSync(file, 'utf-8');
    for (const match of content.matchAll(relImportRe)) {
      const specifier = match[1];
      if (!specifier.endsWith('.js')) {
        missingExt.push(`${path.relative(process.cwd(), file)}: ${specifier}`);
      }
    }
  }

  assert.deepEqual(missingExt, []);
});

test('buildPaymentProofWaUrl includes all required proof fields and uses settings phone', () => {
  const url = buildPaymentProofWaUrl({
    adminPhone: '0812-3456-7890',
    orderId: 'ARM-261220-PROOF',
    username: '@PlayerSatu',
    robux: 250,
    price: 37500,
    operationalNotice: 'Order diproses hari ini.',
    storeName: 'ArmetStore',
  });

  const parsed = new URL(url);
  assert.equal(parsed.origin, 'https://wa.me');
  assert.equal(parsed.pathname, '/6281234567890');

  const text = parsed.searchParams.get('text') || '';
  assert.match(text, /BUKTI PEMBAYARAN/);
  assert.match(text, /ARM-261220-PROOF/);
  assert.match(text, /@PlayerSatu/);
  assert.match(text, /250 Robux/);
  assert.match(text, /Rp37\.500/);
  assert.match(text, /Sudah dibayar via QRIS/);
  assert.match(text, /Order diproses hari ini\./);
});

