import './preflight.js';
import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';
import { getDb, tx, run, one } from './db.js';
import { toMinor } from './lib/money.js';

const readJson = (name) => JSON.parse(fs.readFileSync(path.join(config.dataDir, name), 'utf8'));

function seed({ reset = false } = {}) {
  getDb();

  if (reset) {
    tx(() => {
      // Порядок важен из-за внешних ключей.
      for (const table of ['promo_uses', 'delivery_jobs', 'order_delivery', 'payments', 'webhook_events', 'orders']) {
        run(`DELETE FROM ${table}`);
      }
      run('UPDATE promocodes SET used_count = 0');
    });
    console.log('[seed] заказы и брони промокодов очищены');
  }

  const { products } = readJson('catalog.json');
  const { promocodes } = readJson('promocodes.json');

  tx(() => {
    products.forEach((p, index) => {
      run(
        `INSERT INTO products (sku, name, type, price, old_price, currency, image, sort)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(sku) DO UPDATE SET
           name = excluded.name, type = excluded.type, price = excluded.price,
           old_price = excluded.old_price, currency = excluded.currency,
           image = excluded.image, sort = excluded.sort`,
        p.sku, p.name, p.type, toMinor(p.price),
        p.old_price ? toMinor(p.old_price) : null,
        p.currency, p.image, index,
      );
    });

    for (const promo of promocodes) {
      // used_count намеренно не трогаем: пересид каталога не должен
      // обнулять уже израсходованный лимит.
      run(
        `INSERT INTO promocodes (code, type, value, currency, max_uses)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(code) DO UPDATE SET
           type = excluded.type, value = excluded.value,
           currency = excluded.currency, max_uses = excluded.max_uses`,
        promo.code, promo.type,
        promo.type === 'amount' ? toMinor(promo.value) : promo.value,
        promo.currency ?? null, promo.max_uses,
      );
    }
  });

  console.log(`[seed] товаров: ${one('SELECT count(*) c FROM products').c}, промокодов: ${one('SELECT count(*) c FROM promocodes').c}`);
  console.log(`[seed] база: ${config.dbFile}`);
}

seed({ reset: process.argv.includes('--reset') });
