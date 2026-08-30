import { tx, one, all, run } from '../db.js';
import { log } from '../lib/logger.js';
import { addFlag, getOrder } from './orders.js';
import { enqueueDelivery } from './delivery.js';

/**
 * Обработка платёжных вебхуков.
 *
 * Гарантии доставки из контракта: at-least-once и без порядка. Отсюда две
 * идеи, на которых всё держится.
 *
 * 1. Событие пишем в журнал ДО всякой бизнес-логики. PRIMARY KEY по
 *    event_id делает повторную доставку бесплатной no-op операцией, а
 *    событие по ещё не созданному заказу не теряется: оно остаётся
 *    pending и применится, как только заказ появится.
 *
 * 2. Факт оплаты — строка в payments с PRIMARY KEY по order_id. Сколько бы
 *    разных event_id ни пришло по одному заказу, вставка удастся ровно
 *    одному из них, и ровно он поставит заказ в очередь на выдачу.
 *
 * Итоговое состояние заказа зависит от МНОЖЕСТВА пришедших событий, а не от
 * их порядка: paid всегда побеждает failed, в какой бы последовательности
 * они ни пришли.
 */

const PAID_FROM = ['created', 'payment_failed', 'expired'];

function markApplied(eventId, result) {
  run(
    "UPDATE webhook_events SET state = 'applied', result = ?, processed_at = ? WHERE event_id = ?",
    result, Date.now(), eventId,
  );
}

/** Применение одного события. Безопасно вызывать сколько угодно раз. */
export function applyEvent(eventId) {
  return tx(() => {
    const event = one("SELECT * FROM webhook_events WHERE event_id = ? AND state = 'pending'", eventId);
    if (!event) return { result: 'already_applied' };

    const order = getOrder(event.order_id);
    if (!order) {
      // Вебхук обогнал создание заказа. Ничего не теряем: событие остаётся
      // pending, его подберёт создание заказа или фоновая метёлка.
      return { result: 'order_not_found', orderId: event.order_id };
    }

    if (event.status === 'paid') {
      const recorded = run(
        `INSERT INTO payments (order_id, event_id, amount, currency, paid_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT (order_id) DO NOTHING`,
        order.id, event.event_id, event.amount ?? order.amount_total, event.currency ?? order.currency, Date.now(),
      );

      if (recorded) {
        // Сумму из вебхука сверяем со своей. Расхождение не роняет выдачу,
        // но заказ уезжает в админку с пометкой.
        if (event.amount != null && event.amount !== order.amount_total) {
          addFlag(order.id, 'amount_mismatch');
          log.warn('webhook amount mismatch', {
            orderId: order.id, expected: order.amount_total, got: event.amount,
          });
        }
        run(
          `UPDATE orders SET status = 'paid', updated_at = ? WHERE id = ? AND status IN (${PAID_FROM.map(() => '?').join(',')})`,
          Date.now(), order.id, ...PAID_FROM,
        );
      }

      // enqueueDelivery идемпотентен: у заказа не может быть двух задач.
      enqueueDelivery(order.id);
      const result = recorded ? 'payment_recorded' : 'payment_already_recorded';
      markApplied(eventId, result);
      return { result, orderId: order.id };
    }

    if (event.status === 'failed') {
      // Если оплата уже зафиксирована, отказ пришёл не по порядку и ничего
      // не отменяет: деньги списаны, заказ должен быть выдан.
      if (one('SELECT 1 FROM payments WHERE order_id = ?', order.id)) {
        markApplied(eventId, 'ignored_after_paid');
        return { result: 'ignored_after_paid', orderId: order.id };
      }
      run("UPDATE orders SET status = 'payment_failed', updated_at = ? WHERE id = ? AND status = 'created'", Date.now(), order.id);
      markApplied(eventId, 'payment_failed');
      return { result: 'payment_failed', orderId: order.id };
    }

    markApplied(eventId, `ignored_status:${event.status}`);
    return { result: 'ignored_status', orderId: order.id };
  });
}

/**
 * Приём вебхука. Отвечать надо быстро, поэтому здесь только запись в журнал
 * и попытка применить; сама выдача уходит в фоновый воркер.
 */
export function ingestWebhook(payload) {
  const now = Date.now();

  const inserted = run(
    `INSERT INTO webhook_events (event_id, order_id, status, amount, currency, payload, received_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (event_id) DO NOTHING`,
    payload.event_id,
    payload.order_id,
    payload.status,
    payload.amount == null ? null : Math.round(Number(payload.amount) * 100),
    payload.currency ?? null,
    JSON.stringify(payload),
    now,
  );

  // Повторная доставка того же event_id: ничего не меняем.
  if (!inserted) return { duplicate: true, result: 'duplicate' };

  return { duplicate: false, ...applyEvent(payload.event_id) };
}

/** Быстрый путь: сразу после создания заказа разбираем его залежавшиеся события. */
export function applyPendingEventsFor(orderId) {
  const pending = all(
    "SELECT event_id FROM webhook_events WHERE order_id = ? AND state = 'pending' ORDER BY received_at, rowid",
    orderId,
  );
  for (const event of pending) applyEvent(event.event_id);
  return pending.length;
}

/** Метёлка для событий, чей заказ на момент прихода ещё не существовал. */
export function sweepPendingEvents({ limit = 100 } = {}) {
  const pending = all(
    "SELECT event_id FROM webhook_events WHERE state = 'pending' ORDER BY received_at, rowid LIMIT ?",
    limit,
  );

  let applied = 0;
  for (const event of pending) {
    const out = applyEvent(event.event_id);
    if (out.result !== 'order_not_found') applied += 1;
  }
  return applied;
}
