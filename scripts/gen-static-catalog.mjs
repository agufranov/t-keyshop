/**
 * Снимок каталога для статического режима витрины.
 *
 * На GitHub Pages бэкенда нет, а /api/catalog отдаёт цены в копейках. Чтобы
 * фронту не пришлось знать про два разных формата, кладём рядом со статикой
 * файл ровно той же формы, что и ответ API.
 *
 *   node scripts/gen-static-catalog.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const toMinor = (major) => Math.round(Number(major) * 100);

const { products } = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'catalog.json'), 'utf8'));

const snapshot = {
  _note: 'Сгенерировано scripts/gen-static-catalog.mjs. Форма совпадает с ответом GET /api/catalog.',
  products: products.map((p) => ({
    sku: p.sku,
    name: p.name,
    type: p.type,
    price: toMinor(p.price),
    old_price: p.old_price ? toMinor(p.old_price) : null,
    currency: p.currency,
    image: p.image,
  })),
};

const outDir = path.join(ROOT, 'public', 'data');
fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(path.join(outDir, 'catalog.json'), `${JSON.stringify(snapshot, null, 2)}\n`);

console.log(`[static] каталог: ${snapshot.products.length} товаров -> public/data/catalog.json`);
