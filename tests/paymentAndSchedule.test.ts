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
import {
  computePublicUntilDate,
  formatWibDateTime,
  isOrderPubliclyExpired,
  isValidPublicUntilMs,
  LAST_ORDER_STORAGE_KEY,
  pruneExpiredSavedOrders,
  PUBLIC_ORDER_MAX_TTL_MS,
  PUBLIC_ORDER_TTL_MS,
  readSavedOrders,
  removeOrderEntry,
  SAVED_ORDERS_STORAGE_KEY,
  saveOrderEntry,
  StorageLike,
} from '../src/utils/orderExpiry.js';
import {
  getBootstrapAdminEmails,
  isAllowedPushEndpoint,
  sanitizePushSubscription,
  verifyAdminBearerToken,
} from '../api/_lib/webPush.js';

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

test('customer-facing helpers return accurate English copy when lang is en', () => {
  const earlyWib = new Date('2026-12-23T20:00:00Z'); // 2026-12-24 03:00 WIB
  const endToday = getTodayEndOfDayWib(earlyWib);
  assert.equal(formatFlashSaleEndText(endToday, earlyWib, 'en'), 'Ends today at 23:59 WIB');

  const nextDay = parseWibDateTimeInput('2026-12-25', '21:00');
  assert.ok(nextDay);
  assert.equal(formatFlashSaleEndText(nextDay, earlyWib, 'en'), 'Ends 25 Dec at 21:00 WIB');

  const h2300En = getOperationalScheduleNotice(new Date('2026-12-20T16:00:00Z'), undefined, 'en');
  assert.equal(
    h2300En.message,
    'Orders placed after 23.00 WIB will be delivered tomorrow starting at 07.00 WIB.'
  );
  const h0700En = getOperationalScheduleNotice(new Date('2026-12-21T00:00:00Z'), undefined, 'en');
  assert.equal(h0700En.message, 'Orders are processed today.');

  const flashSale: PromoRecord = {
    id: FLASH_SALE_DOC_ID,
    code: FLASH_SALE_DOC_ID,
    autoApply: true,
    discountType: 'percent',
    discountValue: 15,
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
    discountValue: 10,
    minOrder: 0,
    maxDiscount: 0,
    isActive: true,
  };
  const bestEn = selectBestPromo({
    subtotal: 15000,
    robux: 100,
    flashSale,
    manualPromo: smallerCode,
    nowMs: new Date('2026-12-23T10:00:00Z').getTime(),
    lang: 'en',
  });
  assert.match(bestEn.notice || '', /Flash Sale/);
  assert.match(bestEn.notice || '', /HEMAT10/);

  const soonEn = buildFlashSaleNotification(
    'ending_soon',
    flashSale,
    new Date('2026-12-23T16:30:00Z'),
    'en'
  );
  assert.equal(soonEn.title, 'Flash Sale 15% Ending Soon');
  assert.match(soonEn.message, /almost over/i);
});

function createMemoryStorage(): StorageLike {
  const map = new Map<string, string>();
  return {
    getItem: (k) => (map.has(k) ? map.get(k)! : null),
    setItem: (k, v) => {
      map.set(k, v);
    },
    removeItem: (k) => {
      map.delete(k);
    },
  };
}

test('publicUntil computes now + 24h, validates 25h max window, and formats WIB time', () => {
  const nowMs = Date.parse('2026-12-26T00:00:00Z');
  const until = computePublicUntilDate(nowMs);
  assert.equal(until.getTime(), nowMs + PUBLIC_ORDER_TTL_MS);

  assert.equal(isValidPublicUntilMs(until.getTime(), nowMs), true);
  assert.equal(isValidPublicUntilMs(nowMs, nowMs), false);
  assert.equal(isValidPublicUntilMs(nowMs - 1000, nowMs), false);
  assert.equal(isValidPublicUntilMs(nowMs + PUBLIC_ORDER_MAX_TTL_MS, nowMs), true);
  assert.equal(isValidPublicUntilMs(nowMs + PUBLIC_ORDER_MAX_TTL_MS + 1, nowMs), false);

  // Missing publicUntil (legacy order) is treated as publicly expired
  assert.equal(isOrderPubliclyExpired(undefined, nowMs), true);
  assert.equal(isOrderPubliclyExpired(null, nowMs), true);
  assert.equal(isOrderPubliclyExpired(until, nowMs), false);
  assert.equal(isOrderPubliclyExpired(until, until.getTime()), true);
  assert.equal(isOrderPubliclyExpired({ toMillis: () => until.getTime() }, nowMs), false);
  assert.equal(
    isOrderPubliclyExpired({ seconds: Math.floor(until.getTime() / 1000), nanoseconds: 0 }, nowMs),
    false
  );

  // 2026-12-26T00:00:00Z is 26 Des 2026, 07.00 WIB
  const wibLabel = formatWibDateTime(nowMs, 'id');
  assert.match(wibLabel, /26/);
  assert.match(wibLabel, /07[:.]00 WIB$/);
});

test('saved orders localStorage prunes expired entries, deduplicates, and cleans legacy key', () => {
  const nowMs = Date.parse('2026-12-26T12:00:00Z');
  const storage = createMemoryStorage();

  // Orphaned legacy key without timestamp is cleaned automatically
  storage.setItem(LAST_ORDER_STORAGE_KEY, 'ARM-OLD-LEGACY');
  assert.deepEqual(readSavedOrders(storage, nowMs), []);
  assert.equal(storage.getItem(LAST_ORDER_STORAGE_KEY), null);

  // Save one valid order and one soon-to-expire order
  const shortUntil = nowMs + 1000;
  const longUntil = nowMs + PUBLIC_ORDER_TTL_MS;
  saveOrderEntry('arm-261226-short', shortUntil, storage, nowMs);
  saveOrderEntry('arm-261226-long', longUntil, storage, nowMs);
  // Duplicate with extended expiry keeps latest
  saveOrderEntry('ARM-261226-LONG', longUntil + 5000, storage, nowMs);

  const beforeExpiry = readSavedOrders(storage, nowMs);
  assert.equal(beforeExpiry.length, 2);
  assert.equal(beforeExpiry[0].orderId, 'ARM-261226-LONG');
  assert.equal(storage.getItem(LAST_ORDER_STORAGE_KEY), 'ARM-261226-LONG');

  // After short order expires, readSavedOrders auto-prunes and persists cleaned list
  const afterShortExpiry = readSavedOrders(storage, shortUntil + 10);
  assert.equal(afterShortExpiry.length, 1);
  assert.equal(afterShortExpiry[0].orderId, 'ARM-261226-LONG');
  const rawStored = JSON.parse(storage.getItem(SAVED_ORDERS_STORAGE_KEY) || '[]');
  assert.equal(rawStored.length, 1);

  // removeOrderEntry removes target and clears both keys when empty
  assert.deepEqual(removeOrderEntry('arm-261226-long', storage, nowMs), []);
  assert.equal(storage.getItem(SAVED_ORDERS_STORAGE_KEY), null);
  assert.equal(storage.getItem(LAST_ORDER_STORAGE_KEY), null);

  // Pure pruning drops malformed items
  assert.deepEqual(
    pruneExpiredSavedOrders(
      [null, { orderId: '', publicUntilMs: longUntil }, { orderId: 'ARM-VALID-1', publicUntilMs: longUntil }],
      nowMs
    ),
    [{ orderId: 'ARM-VALID-1', publicUntilMs: longUntil }]
  );
});

test('push endpoint allowlist only accepts official FCM, Mozilla, Apple, and Windows WNS hosts', () => {
  const validKeys = {
    p256dh: 'BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U',
    auth: 'tBHItJI5svbpez7KI4CCXg',
  };

  const allowedEndpoints = [
    'https://fcm.googleapis.com/fcm/send/abc123',
    'https://updates.push.services.mozilla.com/wpush/v2/abc123',
    'https://web.push.apple.com/QH123456',
    'https://wns2-sg2p.notify.windows.com/w/?token=abc123',
    'https://db5.sub.notify.windows.com/w/?token=xyz',
  ];
  for (const endpoint of allowedEndpoints) {
    assert.equal(isAllowedPushEndpoint(endpoint), true, `Expected allowed: ${endpoint}`);
    assert.deepEqual(sanitizePushSubscription({ endpoint, ...validKeys }), {
      endpoint,
      ...validKeys,
    });
  }

  const rejectedEndpoints = [
    'http://fcm.googleapis.com/fcm/send/abc123',
    'https://evil.example.com/push/abc123',
    'https://fcm.googleapis.com.evil.com/fcm/send/abc123',
    'https://updates.push.services.mozilla.com.evil.com/push',
    'https://web.push.apple.com:8443/abc123',
    'https://user:pass@fcm.googleapis.com/fcm/send/abc123',
    'https://evil.com/foo.notify.windows.com',
    'https://notify.windows.com/w/?token=abc',
    'https://evilnotify.windows.com/w/?token=abc',
    'https://127.0.0.1/internal',
  ];
  for (const endpoint of rejectedEndpoints) {
    assert.equal(isAllowedPushEndpoint(endpoint), false, `Expected rejected: ${endpoint}`);
    assert.equal(sanitizePushSubscription({ endpoint, ...validKeys }), null);
  }
});

test('verifyAdminBearerToken relies on admins/{uid} role and optional ADMIN_BOOTSTRAP_EMAILS env only', async () => {
  const prevApiKey = process.env.FIREBASE_WEB_API_KEY;
  const prevBootstrap = process.env.ADMIN_BOOTSTRAP_EMAILS;
  const prevFetch = globalThis.fetch;

  process.env.FIREBASE_WEB_API_KEY = 'test-api-key';
  delete process.env.ADMIN_BOOTSTRAP_EMAILS;

  assert.equal(getBootstrapAdminEmails('').size, 0);
  assert.deepEqual([...getBootstrapAdminEmails(' Owner@Example.com , second@example.com ')], [
    'owner@example.com',
    'second@example.com',
  ]);

  let currentLookupUser = { localId: 'uid-1', email: 'someone@example.com', emailVerified: true };
  let currentAdminDocStatus = 200;
  let currentAdminRole = 'pending';

  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = String(input);
    if (url.includes('identitytoolkit.googleapis.com/v1/accounts:lookup')) {
      return new Response(JSON.stringify({ users: [currentLookupUser] }), { status: 200 });
    }
    if (url.includes('firestore.googleapis.com/v1/projects/')) {
      return new Response(
        JSON.stringify({ fields: { role: { stringValue: currentAdminRole } } }),
        { status: currentAdminDocStatus }
      );
    }
    throw new Error(`Unexpected fetch URL: ${url}`);
  }) as typeof fetch;

  try {
    // 1. Even with a verified email, pending role is denied when env is unset
    const pendingRes = await verifyAdminBearerToken('Bearer valid-token');
    assert.equal(pendingRes.ok, false);

    // 2. Missing admins/{uid} doc is denied
    currentAdminDocStatus = 404;
    const missingDocRes = await verifyAdminBearerToken('Bearer valid-token');
    assert.equal(missingDocRes.ok, false);

    // 3. Previously hardcoded email is NOT trusted without admins/{uid} or env var
    currentLookupUser = {
      localId: 'uid-legacy',
      email: 'legacy-owner@example.com',
      emailVerified: true,
    };
    const noHardcodeRes = await verifyAdminBearerToken('Bearer valid-token');
    assert.equal(noHardcodeRes.ok, false);

    // 4. Firestore admins/{uid} with role == 'admin' succeeds
    currentAdminDocStatus = 200;
    currentAdminRole = 'admin';
    const firestoreAdminRes = await verifyAdminBearerToken('Bearer valid-token');
    assert.equal(firestoreAdminRes.ok, true);
    assert.equal(firestoreAdminRes.uid, 'uid-legacy');

    // 5. Env-based ADMIN_BOOTSTRAP_EMAILS succeeds only when emailVerified is true
    currentAdminDocStatus = 404;
    currentAdminRole = 'pending';
    process.env.ADMIN_BOOTSTRAP_EMAILS = 'env-admin@example.com';
    currentLookupUser = {
      localId: 'uid-env',
      email: 'env-admin@example.com',
      emailVerified: false,
    };
    assert.equal((await verifyAdminBearerToken('Bearer valid-token')).ok, false);

    currentLookupUser = {
      localId: 'uid-env',
      email: 'env-admin@example.com',
      emailVerified: true,
    };
    const envAdminRes = await verifyAdminBearerToken('Bearer valid-token');
    assert.equal(envAdminRes.ok, true);
    assert.equal(envAdminRes.uid, 'uid-env');
  } finally {
    globalThis.fetch = prevFetch;
    if (prevApiKey === undefined) delete process.env.FIREBASE_WEB_API_KEY;
    else process.env.FIREBASE_WEB_API_KEY = prevApiKey;
    if (prevBootstrap === undefined) delete process.env.ADMIN_BOOTSTRAP_EMAILS;
    else process.env.ADMIN_BOOTSTRAP_EMAILS = prevBootstrap;
  }
});


