import { config } from '../config.js';
import { tx, one, all, run } from '../db.js';
import { HttpError, badRequest, notFound } from '../lib/http.js';
import { newId, ORDER_ID_RE } from '../lib/ids.js';
import { releasePromo, reservePromo } from './promo.js';

export const RECOVERABLE = ['out_of_stock', 'delivery_failed'];
export const FINAL = ['delivered', 'payment_failed', 'expired'];

export const getOrder = (id) => one('SELECT * FROM orders WHERE id = ?', id);
export const getProduct = (sku) => one('SELECT * FROM products WHERE sku = ?', sku);

/**
 * Создание заказа идемпотентно по order_id.
 *
 * order_id генерирует клиент и присылает вместе с запросом — это ключ
 * идемпотентности. Двойной клик по «Купить» шлёт один и тот же id, и второй
 * запрос просто возвращает уже созданный заказ вместо второго заказа с
 * отдельной оплатой и отдельным ключом.
 *
 * Побочная польза: id заказа известен до его создания, поэтому сценарий
 * «вебхук пришёл раньше заказа» становится воспроизводимым.
 */
export function createOrder({ orderId, sku, promoCode }) {
  const product = getProduct(sku);
  if (!product) throw badRequest('unknown_sku', `Товар ${sku} не найден`);

  const id = orderId ?? newId('ord');
  if (!ORDER_ID_RE.test(id)) {
    throw badRequest('bad_order_id', 'order_id должен подходить под ^ord_[A-Za-z0-9_-]{6,48}$');
  }

  return tx(() => {
    const existing = getOrder(id);
    if (existing) {
      // Тот же ключ с другим товаром — это не повтор, а ошибка на клиенте.
      if (existing.sku !== sku) {
        throw new HttpError(409, 'order_id_reuse', 'Этот order_id уже занят другим товаром');
      }
      return { order: existing, created: false };
    }

    const now = Date.now();
    // Цену берём из БД. Всё, что про деньги, приходит не от клиента.
    run(
      `INSERT INTO orders (id, sku, status, amount_base, discount, amount_total, currency, created_at, updated_at)
       VALUES (?, ?, 'created', ?, 0, ?, ?, ?, ?)`,
      id, sku, product.price, product.price, product.currency, now, now,
    );

    // Бронь промокода — только после вставки заказа: promo_uses ссылается
    // на orders по внешнему ключу. Если лимит исчерпан, reservePromo кинет
    // 409 и вся транзакция откатится вместе с заказом.
    if (promoCode) {
      const { code, discount } = reservePromo(id, promoCode, product.price);
      run(
        'UPDATE orders SET promo_code = ?, discount = ?, amount_total = ? WHERE id = ?',
        code, discount, product.price - discount, id,
      );
    }

    return { order: getOrder(id), created: true };
  });
}

/**
 * Брошенные заказы. Неоплаченный заказ не должен висеть в created вечно:
 * он занимает место в списках, а с этапа 4 ещё и держит бронь промокода.
 *
 * Забираем только те, по которым нет ни одной подтверждённой оплаты, —
 * запоздавший вебхук поднимет заказ обратно из expired.
 */
export function expireStaleOrders(now = Date.now()) {
  const stale = all(
    `SELECT id FROM orders
      WHERE status = 'created'
        AND created_at < ?
        AND id NOT IN (SELECT order_id FROM payments)
      LIMIT 200`,
    now - config.orderTtlMs,
  );
  if (!stale.length) return 0;

  return tx(() => {
    let expired = 0;
    for (const { id } of stale) {
      // Условие по статусу оставляем: между выборкой и апдейтом заказ мог
      // успеть оплатиться.
      if (!run("UPDATE orders SET status = 'expired', updated_at = ? WHERE id = ? AND status = 'created'", now, id)) continue;
      releasePromo(id);
      expired += 1;
    }
    return expired;
  });
}

export function addFlag(orderId, flag) {
  const order = getOrder(orderId);
  if (!order) return;
  const flags = JSON.parse(order.flags || '[]');
  if (flags.includes(flag)) return;
  flags.push(flag);
  run('UPDATE orders SET flags = ?, updated_at = ? WHERE id = ?', JSON.stringify(flags), Date.now(), orderId);
}

/** Публичное представление заказа: код показываем только когда он реально выдан. */
export function serializeOrder(order) {
  if (!order) throw notFound('order_not_found', 'Заказ не найден');

  const product = getProduct(order.sku);
  const delivery = one('SELECT code, supplier, delivered_at FROM order_delivery WHERE order_id = ?', order.id);
  const job = one('SELECT status, attempts, last_error FROM delivery_jobs WHERE order_id = ?', order.id);

  return {
    order_id: order.id,
    status: order.status,
    sku: order.sku,
    product_name: product?.name ?? order.sku,
    amount_base: order.amount_base,
    discount: order.discount,
    amount_total: order.amount_total,
    currency: order.currency,
    promo_code: order.promo_code,
    flags: JSON.parse(order.flags || '[]'),
    created_at: order.created_at,
    updated_at: order.updated_at,
    code: delivery?.code ?? null,
    supplier: delivery?.supplier ?? null,
    delivered_at: delivery?.delivered_at ?? null,
    delivery: job ? { status: job.status, attempts: job.attempts, last_error: job.last_error } : null,
  };
}
