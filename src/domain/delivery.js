import { config } from '../config.js';
import { tx, one, all, run } from '../db.js';
import { log } from '../lib/logger.js';
import { supplierRequestId } from '../lib/ids.js';
import { addFlag, getOrder } from './orders.js';
import { OUTCOME, otherSupplier, requestCode } from './supplier.js';

/**
 * Выдача кода.
 *
 * Однократность здесь держится на трёх вещах, каждая из которых работает
 * и между процессами:
 *
 *  1. Захват задачи условным UPDATE — обрабатывает ровно один воркер.
 *  2. order_delivery.order_id PRIMARY KEY — второй код в заказ не влезет.
 *  3. request_id, выведенный из order_id — сколько бы раз мы ни повторили
 *     запрос, поставщик отдаст тот же самый код со своего склада.
 *
 * Статус заказа при этом — проекция для интерфейса, а не источник истины.
 */

const DELIVERABLE_FROM = ['paid', 'delivering', 'out_of_stock', 'delivery_failed'];

export function enqueueDelivery(orderId, { runAt = Date.now() } = {}) {
  return run(
    `INSERT INTO delivery_jobs (order_id, status, attempts, next_run_at, updated_at)
     VALUES (?, 'pending', 0, ?, ?)
     ON CONFLICT (order_id) DO NOTHING`,
    orderId, runAt, Date.now(),
  );
}

const backoffFor = (attempts) =>
  Math.min(config.delivery.backoffMs * 2 ** Math.max(0, attempts - 1), config.delivery.backoffMaxMs);

/** Возвращает задачи, у которых истекла аренда: их владелец, похоже, умер. */
export function reclaimExpiredJobs(now = Date.now()) {
  return run(
    `UPDATE delivery_jobs
        SET status = 'pending', lease_until = NULL, updated_at = ?
      WHERE status = 'running' AND lease_until IS NOT NULL AND lease_until < ?`,
    now, now,
  );
}

/**
 * Захват задачи. changes = 1 означает, что задача наша: условие в WHERE
 * проверяется и применяется атомарно внутри одной записи SQLite,
 * поэтому второй процесс получит 0 и просто пройдёт мимо.
 */
function claimJob(orderId, now = Date.now()) {
  return run(
    `UPDATE delivery_jobs
        SET status = 'running', lease_until = ?, attempts = attempts + 1, updated_at = ?
      WHERE order_id = ? AND status = 'pending' AND next_run_at <= ?`,
    now + config.delivery.leaseMs, now, orderId, now,
  ) === 1;
}

function rescheduleJob(orderId, { delayMs, error = null }) {
  const now = Date.now();
  run(
    `UPDATE delivery_jobs
        SET status = 'pending', lease_until = NULL, next_run_at = ?, last_error = ?, updated_at = ?
      WHERE order_id = ?`,
    now + delayMs, error, now, orderId,
  );
}

function failJob(orderId, orderStatus, error) {
  const now = Date.now();
  tx(() => {
    run(
      `UPDATE orders SET status = ?, updated_at = ?
        WHERE id = ? AND status NOT IN ('delivered', 'payment_failed')`,
      orderStatus, now, orderId,
    );
    run(
      `UPDATE delivery_jobs SET status = 'failed', lease_until = NULL, last_error = ?, updated_at = ?
        WHERE order_id = ?`,
      error, now, orderId,
    );
  });
  log.warn('delivery halted', { orderId, orderStatus, error });
}

/**
 * Привязка кода к заказу. Единственное место, где код становится выданным.
 * Оба ограничения таблицы здесь несут смысл, а не просто «на всякий случай».
 */
function bindCode(orderId, code, supplier, requestId) {
  return tx(() => {
    const now = Date.now();

    let inserted = 0;
    try {
      inserted = run(
        `INSERT INTO order_delivery (order_id, code, supplier, request_id, delivered_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT (order_id) DO NOTHING`,
        orderId, code, supplier, requestId, now,
      );
    } catch (err) {
      // Сработал UNIQUE(code): этот код уже привязан к ДРУГОМУ заказу.
      // Так не должно быть никогда — значит, поставщик выдал один код дважды.
      // Молча продолжать нельзя: помечаем заказ и отдаём его в админку.
      if (!String(err.message).includes('UNIQUE')) throw err;
      const owner = one('SELECT order_id FROM order_delivery WHERE code = ?', code);
      log.error('supplier issued a duplicate code', { orderId, code, supplier, owner: owner?.order_id });
      return { result: 'code_conflict', owner: owner?.order_id ?? null };
    }

    run(
      `UPDATE orders SET status = 'delivered', supplier = ?, updated_at = ?
        WHERE id = ? AND status <> 'delivered'`,
      supplier, now, orderId,
    );
    run(
      `UPDATE delivery_jobs SET status = 'done', lease_until = NULL, last_error = NULL, updated_at = ?
        WHERE order_id = ?`,
      now, orderId,
    );

    return { result: inserted ? 'bound' : 'already_bound' };
  });
}

async function deliver(orderId) {
  const order = getOrder(orderId);
  if (!order) {
    run("UPDATE delivery_jobs SET status = 'failed', last_error = 'order_missing', updated_at = ? WHERE order_id = ?", Date.now(), orderId);
    return 'order_missing';
  }

  // Код уже привязан — просто закрываем задачу. Идемпотентность повтора.
  const existing = one('SELECT code, supplier, request_id FROM order_delivery WHERE order_id = ?', orderId);
  if (existing) {
    bindCode(orderId, existing.code, existing.supplier, existing.request_id);
    return 'already_delivered';
  }

  // Без подтверждённой оплаты не выдаём ничего.
  if (!one('SELECT 1 FROM payments WHERE order_id = ?', orderId)) {
    rescheduleJob(orderId, { delayMs: 1000, error: 'awaiting_payment' });
    return 'awaiting_payment';
  }

  if (!DELIVERABLE_FROM.includes(order.status)) {
    run("UPDATE delivery_jobs SET status = 'done', lease_until = NULL, updated_at = ? WHERE order_id = ?", Date.now(), orderId);
    return `not_deliverable:${order.status}`;
  }

  const supplier = order.supplier || 'A';
  const now = Date.now();
  run(
    `UPDATE orders SET status = 'delivering', supplier = ?, updated_at = ?
      WHERE id = ? AND status IN ('paid', 'delivering', 'out_of_stock', 'delivery_failed')`,
    supplier, now, orderId,
  );

  const requestId = supplierRequestId(orderId);
  const res = await requestCode(supplier, { requestId, sku: order.sku, orderId });

  if (res.outcome === OUTCOME.OK) {
    const bound = bindCode(orderId, res.code, supplier, requestId);
    if (bound.result === 'code_conflict') {
      addFlag(orderId, 'supplier_duplicate_code');
      failJob(orderId, 'delivery_failed', `duplicate_code:${res.code}`);
      return 'code_conflict';
    }
    log.info('order delivered', { orderId, supplier, attempt: requestId });
    return 'delivered';
  }

  const job = one('SELECT attempts FROM delivery_jobs WHERE order_id = ?', orderId);

  if (res.outcome === OUTCOME.OUT_OF_STOCK) {
    // Определённый отказ: со склада ничего не списано, значит переключиться
    // на резервного поставщика безопасно.
    const fallback = otherSupplier(supplier);
    if (supplier === 'A') {
      run('UPDATE orders SET supplier = ?, updated_at = ? WHERE id = ?', fallback, Date.now(), orderId);
      rescheduleJob(orderId, { delayMs: 0, error: `out_of_stock:${supplier}` });
      log.info('falling back to reserve supplier', { orderId, from: supplier, to: fallback });
      return 'fallback';
    }
    // Пусто у обоих. Заказ оплачен, кода нет — состояние восстановимое.
    failJob(orderId, 'out_of_stock', 'out_of_stock:A,B');
    return 'out_of_stock';
  }

  if (res.outcome === OUTCOME.FAILED) {
    failJob(orderId, 'delivery_failed', `supplier_error:${res.reason}`);
    return 'failed';
  }

  // OUTCOME.UNKNOWN. Поставщик мог успеть выдать код, поэтому НЕ уходим к
  // резервному: там спишется второй код, и мы получим двойную выдачу.
  // Повторяем к тому же поставщику с тем же request_id, пока не получим
  // определённый ответ.
  if (job.attempts >= config.delivery.maxAttempts) {
    failJob(orderId, 'delivery_failed', `no_answer:${res.reason}`);
    return 'exhausted';
  }
  rescheduleJob(orderId, { delayMs: backoffFor(job.attempts), error: `retry:${res.reason}` });
  return 'retry';
}

/** Один проход воркера. Возвращает, сколько задач реально обработали. */
export async function processDueJobs({ limit = 20 } = {}) {
  reclaimExpiredJobs();

  const now = Date.now();
  const due = all(
    `SELECT order_id FROM delivery_jobs
      WHERE status = 'pending' AND next_run_at <= ?
      ORDER BY next_run_at LIMIT ?`,
    now, limit,
  );

  let handled = 0;
  for (const { order_id: orderId } of due) {
    if (!claimJob(orderId)) continue;
    handled += 1;
    try {
      await deliver(orderId);
    } catch (err) {
      log.error('delivery crashed', { orderId, message: err.message, stack: err.stack });
      rescheduleJob(orderId, { delayMs: backoffFor(1), error: `crash:${err.message}` });
    }
  }
  return handled;
}

/**
 * Повторная выдача из админки. Идемпотентна: если код уже выдан, ничего
 * не делает и возвращает его же.
 */
export function requeueDelivery(orderId) {
  const order = getOrder(orderId);
  if (!order) return { ok: false, reason: 'order_not_found' };

  const delivered = one('SELECT code FROM order_delivery WHERE order_id = ?', orderId);
  if (delivered) return { ok: true, status: 'delivered', code: delivered.code, requeued: false };

  if (!one('SELECT 1 FROM payments WHERE order_id = ?', orderId)) {
    return { ok: false, reason: 'not_paid' };
  }

  return tx(() => {
    const now = Date.now();

    // Из out_of_stock оба поставщика ответили определённо: ничего не списано,
    // поэтому после пополнения можно снова начинать с основного.
    // Из delivery_failed исход был неопределённым — привязку к поставщику
    // не трогаем, иначе рискуем списать второй код у другого.
    if (order.status === 'out_of_stock') {
      run('UPDATE orders SET supplier = NULL, updated_at = ? WHERE id = ?', now, orderId);
    }

    enqueueDelivery(orderId);
    const rearmed = run(
      `UPDATE delivery_jobs
          SET status = 'pending', next_run_at = ?, lease_until = NULL, attempts = 0, updated_at = ?
        WHERE order_id = ? AND status IN ('failed', 'pending')`,
      now, now, orderId,
    );
    return { ok: true, status: order.status, requeued: rearmed === 1 };
  });
}
