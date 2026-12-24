import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import {
  buildPaymentProofWaUrl,
  buildFastTrackWaUrl,
  getOperationalScheduleNotice,
} from '../src/utils/operationalHours.js';
import {
  buildOrderWhatsAppMessage,
  calculatePromoDiscount,
} from '../src/utils/format.js';
import {
  formatFlashSaleEndText,
  getActiveFlashSaleForPackage,
  getNextFlashSaleBoundaryMs,
  getTodayEndOfDayWib,
  isFlashSaleActive,
  parseWibDateTimeInput,
  selectBestPromo,
} from '../src/utils/promo.js';
import {
  buildFlashSaleNotification,
  FLASH_SALE_ENDING_SOON_TEXT,
  getFlashSaleCycleId,
  getFlashSaleNotificationPhase,
  getFlashSaleWarningTimeMs,
  isRecentlyEndedFlashSale,
} from '../src/utils/promoNotifications.js';
import {
  ALLOWED_ADMIN_ORDER_TRANSITIONS,
  FLASH_SALE_DOC_ID,
  PromoRecord,
} from '../src/types/store.js';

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

test('flash-sale calculation uses calculatePromoDiscount consistently and honors targets & time bounds', () => {
  const start = new Date('2026-12-23T01:00:00Z'); // 08:00 WIB
  const end = new Date('2026-12-23T16:59:59.999Z'); // 23:59:59.999 WIB
  const flashSale: PromoRecord = {
    id: FLASH_SALE_DOC_ID,
    code: FLASH_SALE_DOC_ID,
    autoApply: true,
    discountType: 'percent',
    discountValue: 15,
    minOrder: 0,
    maxDiscount: 0,
    targetRobux: [100, 500],
    startsAt: start,
    endsAt: end,
    isActive: true,
  };

  const duringMs = new Date('2026-12-23T10:00:00Z').getTime(); // 17:00 WIB
  const beforeMs = new Date('2026-12-23T00:59:59Z').getTime();
  const afterMs = new Date('2026-12-23T17:00:00Z').getTime(); // 00:00 WIB next day

  assert.equal(isFlashSaleActive(flashSale, beforeMs), false);
  assert.equal(isFlashSaleActive(flashSale, duringMs), true);
  assert.equal(isFlashSaleActive(flashSale, afterMs), false);
  assert.equal(isFlashSaleActive({ ...flashSale, isActive: false }, duringMs), false);
  assert.equal(isFlashSaleActive({ ...flashSale, startsAt: null }, duringMs), false);

  assert.equal(getNextFlashSaleBoundaryMs(flashSale, beforeMs), start.getTime());
  assert.equal(getNextFlashSaleBoundaryMs(flashSale, duringMs), end.getTime());
  assert.equal(getNextFlashSaleBoundaryMs(flashSale, afterMs), null);
  assert.equal(getNextFlashSaleBoundaryMs({ ...flashSale, isActive: false }, duringMs), null);

  const res100 = getActiveFlashSaleForPackage(flashSale, 100, 15000, duringMs);
  assert.ok(res100);
  assert.equal(res100.discountAmount, calculatePromoDiscount(15000, flashSale));
  assert.equal(res100.discountAmount, 2250);
  assert.equal(res100.finalPrice, 12750);

  const res500 = getActiveFlashSaleForPackage(flashSale, 500, 75000, duringMs);
  assert.ok(res500);
  assert.equal(res500.finalPrice, 63750);

  // Non-target package excluded
  assert.equal(getActiveFlashSaleForPackage(flashSale, 200, 30000, duringMs), null);
  // Expired returns null
  assert.equal(getActiveFlashSaleForPackage(flashSale, 100, 15000, afterMs), null);

  // Percent flooring matches firestore math.floor((subtotal * value) / 100)
  const oddFlash: PromoRecord = { ...flashSale, discountValue: 15, targetRobux: [] };
  const oddRes = getActiveFlashSaleForPackage(oddFlash, 10, 1501, duringMs);
  assert.ok(oddRes);
  assert.equal(oddRes.discountAmount, Math.floor((1501 * 15) / 100));
});

test('WIB flash-sale schedule helpers handle day boundaries and label formatting', () => {
  // 2026-12-23 20:00 UTC is 2026-12-24 03:00 WIB
  const earlyWib = new Date('2026-12-23T20:00:00Z');
  const endToday = getTodayEndOfDayWib(earlyWib);
  assert.equal(endToday.toISOString(), '2026-12-24T16:59:59.999Z'); // 24 Dec 23:59:59.999 WIB
  assert.equal(formatFlashSaleEndText(endToday, earlyWib), 'Berakhir hari ini jam 23.59');

  const customToday = parseWibDateTimeInput('2026-12-24', '18:30');
  assert.ok(customToday);
  assert.equal(customToday.toISOString(), '2026-12-24T11:30:00.000Z');
  assert.equal(formatFlashSaleEndText(customToday, earlyWib), 'Berakhir hari ini jam 18.30 WIB');

  const nextDay = parseWibDateTimeInput('2026-12-25', '21:00');
  assert.ok(nextDay);
  assert.equal(formatFlashSaleEndText(nextDay, earlyWib), 'Berakhir 25 Des jam 21.00 WIB');
  assert.equal(parseWibDateTimeInput('2026-02-30', '10:00'), null);
});

test('selectBestPromo picks the single largest discount and notifies the buyer on overlap', () => {
  const nowMs = new Date('2026-12-23T10:00:00Z').getTime();
  const flashSale: PromoRecord = {
    id: FLASH_SALE_DOC_ID,
    code: FLASH_SALE_DOC_ID,
    autoApply: true,
    discountType: 'percent',
    discountValue: 15, // Rp2.250 on Rp15.000
    minOrder: 0,
    maxDiscount: 0,
    targetRobux: [],
    startsAt: new Date('2026-12-23T00:00:00Z'),
    endsAt: new Date('2026-12-23T16:59:59Z'),
    isActive: true,
  };
  const smallerCode: PromoRecord = {
    id: 'HEMAT10',
    code: 'HEMAT10',
    discountType: 'percent',
    discountValue: 10, // Rp1.500
    minOrder: 0,
    maxDiscount: 0,
    isActive: true,
  };
  const biggerCode: PromoRecord = {
    id: 'BIG3000',
    code: 'BIG3000',
    discountType: 'fixed',
    discountValue: 3000, // Rp3.000
    minOrder: 0,
    maxDiscount: 0,
    isActive: true,
  };

  // Auto-apply only flash sale
  const onlyFlash = selectBestPromo({ subtotal: 15000, robux: 100, flashSale, manualPromo: null, nowMs });
  assert.equal(onlyFlash.source, 'flash-sale');
  assert.equal(onlyFlash.discountAmount, 2250);
  assert.equal(onlyFlash.notice, null);

  // Flash sale beats smaller manual code
  const flashWins = selectBestPromo({ subtotal: 15000, robux: 100, flashSale, manualPromo: smallerCode, nowMs });
  assert.equal(flashWins.source, 'flash-sale');
  assert.equal(flashWins.appliedPromo?.code, FLASH_SALE_DOC_ID);
  assert.equal(flashWins.discountAmount, 2250);
  assert.match(flashWins.notice || '', /HEMAT10/);

  // Bigger manual code beats flash sale
  const manualWins = selectBestPromo({ subtotal: 15000, robux: 100, flashSale, manualPromo: biggerCode, nowMs });
  assert.equal(manualWins.source, 'manual');
  assert.equal(manualWins.appliedPromo?.code, 'BIG3000');
  assert.equal(manualWins.discountAmount, 3000);
  assert.match(manualWins.notice || '', /BIG3000/);

  // Expired flash sale falls back cleanly to manual code
  const afterExpiry = selectBestPromo({
    subtotal: 15000,
    robux: 100,
    flashSale,
    manualPromo: smallerCode,
    nowMs: new Date('2026-12-23T17:00:00Z').getTime(),
  });
  assert.equal(afterExpiry.source, 'manual');
  assert.equal(afterExpiry.discountAmount, 1500);
  assert.equal(afterExpiry.notice, null);
});

test('WhatsApp order, proof, and fast-track messages display Harga Asli, Diskon Cepat, and Total', () => {
  const msg = buildOrderWhatsAppMessage({
    orderId: 'ARM-261223-FLASH',
    username: 'PlayerSatu',
    robux: 100,
    price: 12750,
    promoCode: FLASH_SALE_DOC_ID,
    discountAmount: 2250,
  });
  assert.match(msg, /Harga Asli : Rp15\.000/);
  assert.match(msg, /Diskon     : Diskon Cepat \(-Rp2\.250\)/);
  assert.match(msg, /Total Bayar : Rp12\.750/);

  const proofText = new URL(
    buildPaymentProofWaUrl({
      adminPhone: '081234567890',
      orderId: 'ARM-261223-FLASH',
      username: 'PlayerSatu',
      robux: 100,
      price: 12750,
      promoCode: FLASH_SALE_DOC_ID,
      discountAmount: 2250,
      operationalNotice: 'Order diproses hari ini.',
    })
  ).searchParams.get('text') || '';
  assert.match(proofText, /Harga Asli : Rp15\.000/);
  assert.match(proofText, /Diskon     : Diskon Cepat \(-Rp2\.250\)/);
  assert.match(proofText, /Total      : Rp12\.750/);

  const fastText = new URL(
    buildFastTrackWaUrl({
      adminPhone: '081234567890',
      orderId: 'ARM-261223-FLASH',
      username: 'PlayerSatu',
      robux: 100,
      price: 12750,
      promoCode: FLASH_SALE_DOC_ID,
      discountAmount: 2250,
    })
  ).searchParams.get('text') || '';
  assert.match(fastText, /Harga Asli : Rp15\.000/);
  assert.match(fastText, /Diskon     : Diskon Cepat \(-Rp2\.250\)/);
  assert.match(fastText, /Total      : Rp12\.750/);
});

test('promoNotifications builds exact Indonesian lifecycle copy and warning timing', () => {
  const start = new Date('2026-12-23T01:00:00Z'); // 08:00 WIB
  const end = new Date('2026-12-23T03:00:00Z'); // 10:00 WIB (2 hours)
  const promo: PromoRecord = {
    id: FLASH_SALE_DOC_ID,
    code: FLASH_SALE_DOC_ID,
    autoApply: true,
    discountType: 'percent',
    discountValue: 15,
    minOrder: 0,
    maxDiscount: 0,
    targetRobux: [100, 500],
    startsAt: start,
    endsAt: end,
    isActive: true,
  };

  // Warning time for 2-hour sale is 30 minutes before end
  const warningMs = getFlashSaleWarningTimeMs(start.getTime(), end.getTime());
  assert.equal(warningMs, end.getTime() - 30 * 60_000);

  // Short 10-minute sale warns at midpoint
  assert.equal(getFlashSaleWarningTimeMs(0, 10 * 60_000), 5 * 60_000);

  // 45-minute sale warns 10 minutes before end
  assert.equal(getFlashSaleWarningTimeMs(0, 45 * 60_000), 35 * 60_000);

  assert.equal(getFlashSaleNotificationPhase(promo, start.getTime() + 60_000), 'active');
  assert.equal(getFlashSaleNotificationPhase(promo, warningMs), 'ending_soon');
  assert.equal(getFlashSaleNotificationPhase(promo, end.getTime() + 1000), 'ended');
  assert.equal(isRecentlyEndedFlashSale(promo, end.getTime() + 5 * 60_000), true);
  assert.equal(isRecentlyEndedFlashSale(promo, end.getTime() + 15 * 60_000), false);
  assert.equal(getFlashSaleCycleId(promo), `${end.getTime()}-15-100,500`);

  const activated = buildFlashSaleNotification('activated', promo, start);
  assert.match(activated.title, /15%/);
  assert.match(activated.message, /100R, 500R/);

  const endingSoon = buildFlashSaleNotification('ending_soon', promo, new Date(warningMs));
  assert.equal(endingSoon.title, 'Diskon Cepat 15% Segera Berakhir');
  assert.equal(endingSoon.message.includes(FLASH_SALE_ENDING_SOON_TEXT), true);
  assert.match(FLASH_SALE_ENDING_SOON_TEXT, /hampir habis/i);

  const ended = buildFlashSaleNotification('ended', promo, end);
  assert.match(ended.message, /Terima kasih/);
  assert.match(ended.message, /WhatsApp/);
});
