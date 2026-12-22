import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import {
  buildPaymentProofWaUrl,
  getOperationalScheduleNotice,
} from '../src/utils/operationalHours.js';
import { ALLOWED_ADMIN_ORDER_TRANSITIONS } from '../src/types/store.js';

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
