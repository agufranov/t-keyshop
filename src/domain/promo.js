import { one, run } from '../db.js';
import { HttpError, badRequest } from '../lib/http.js';
import { discountFor } from '../lib/money.js';
import { log } from '../lib/logger.js';

/**
 * Промокоды.
 *
 * Лимит держится одним условным UPDATE:
 *
 *   UPDATE promocodes SET used_count = used_count + 1
 *    WHERE code = ? AND used_count < max_uses
 *
 * changes = 1 означает, что слот наш. Проверка и инкремент происходят внутри
 * одной записи, поэтому сорок параллельных запросов честно поделят ровно N
 * слотов — хоть в одном процессе, хоть в четырёх. Никакого «сначала SELECT,
 * потом UPDATE» здесь быть не должно: между ними и живёт гонка.
 *
 * Сверху ещё CHECK (used_count <= max_uses) в схеме — как страховка от
 * будущего кода, который вздумает менять счётчик мимо этой функции.
 */

export const normalizeCode = (code) => String(code || '').trim().toUpperCase();

export function findPromo(code) {
  const normalized = normalizeCode(code);
  if (!normalized) return null;
  return one('SELECT * FROM promocodes WHERE code = ?', normalized);
}

/** Расчёт скидки без брони — для превью в интерфейсе. */
export function previewPromo(code, sku) {
  const promo = findPromo(code);
  if (!promo) throw badRequest('promo_not_found', 'Промокод не найден');

  const product = one('SELECT price, currency FROM products WHERE sku = ?', sku);
  if (!product) throw badRequest('unknown_sku', `Товар ${sku} не найден`);

  const remaining = promo.max_uses - promo.used_count;
  if (remaining <= 0) throw new HttpError(409, 'promo_exhausted', 'Лимит промокода исчерпан');

  const discount = discountFor(promo, product.price);
  return {
    code: promo.code,
    type: promo.type,
    value: promo.value,
    discount,
    amount_base: product.price,
    amount_total: product.price - discount,
    currency: product.currency,
    remaining,
  };
}

/**
 * Бронь слота под заказ. Вызывается ВНУТРИ транзакции создания заказа,
 * уже после вставки самого заказа — promo_uses ссылается на orders по FK.
 */
export function reservePromo(orderId, code, amountMinor) {
  const promo = findPromo(code);
  if (!promo) throw badRequest('promo_not_found', 'Промокод не найден');

  // Повторное создание того же заказа не должно съесть второй слот.
  const existing = one('SELECT discount FROM promo_uses WHERE order_id = ?', orderId);
  if (existing) return { code: promo.code, discount: existing.discount };

  const taken = run(
    'UPDATE promocodes SET used_count = used_count + 1 WHERE code = ? AND used_count < max_uses',
    promo.code,
  );
  if (!taken) throw new HttpError(409, 'promo_exhausted', 'Лимит промокода исчерпан');

  const discount = discountFor(promo, amountMinor);
  run(
    'INSERT INTO promo_uses (order_id, code, discount, reserved_at) VALUES (?, ?, ?, ?)',
    orderId, promo.code, discount, Date.now(),
  );
  return { code: promo.code, discount };
}

/** Возврат слота: заказ протух и оплачен уже не будет. */
export function releasePromo(orderId) {
  const use = one('SELECT code FROM promo_uses WHERE order_id = ? AND released_at IS NULL', orderId);
  if (!use) return false;

  const released = run(
    'UPDATE promo_uses SET released_at = ? WHERE order_id = ? AND released_at IS NULL',
    Date.now(), orderId,
  );
  if (!released) return false;

  run('UPDATE promocodes SET used_count = used_count - 1 WHERE code = ? AND used_count > 0', use.code);
  log.info('promo slot released', { orderId, code: use.code });
  return true;
}
