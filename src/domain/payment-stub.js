import { config } from '../config.js';
import { fetchWithTimeout } from '../lib/http.js';
import { newId } from '../lib/ids.js';
import { toMajor } from '../lib/money.js';
import { log } from '../lib/logger.js';

/**
 * Заглушка платёжной системы.
 *
 * Реального эквайринга нет, но вебхук шлём по-настоящему: HTTP-запросом на
 * свой же публичный эндпоинт. Так контур получается такой же, как в бою —
 * с сетью, с возможным повтором доставки и, в многопроцессном режиме,
 * с попаданием в другой процесс, а не в тот, что создал заказ.
 */

export function buildPaymentEvent(order, { outcome = 'success', eventId } = {}) {
  return {
    event_id: eventId ?? newId('evt'),
    order_id: order.id,
    status: outcome === 'success' ? 'paid' : 'failed',
    amount: toMajor(order.amount_total),
    currency: order.currency,
    created_at: new Date().toISOString(),
  };
}

export async function deliverWebhook(payload) {
  try {
    const res = await fetchWithTimeout(
      `${config.selfUrl}/api/webhooks/payment`,
      { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload) },
      5000,
    );
    return { status: res.status, body: await res.json().catch(() => null) };
  } catch (err) {
    log.warn('webhook delivery failed', { eventId: payload.event_id, message: err.message });
    return { status: 0, error: err.message };
  }
}

/**
 * @param deliveries сколько раз доставить ОДНО И ТО ЖЕ событие.
 *        Платёжки так и делают при at-least-once, и обработка обязана это пережить.
 */
export async function simulatePayment(order, { outcome = 'success', eventId, deliveries = 1 } = {}) {
  const payload = buildPaymentEvent(order, { outcome, eventId });
  const attempts = await Promise.all(
    Array.from({ length: Math.max(1, Math.min(deliveries, 100)) }, () => deliverWebhook(payload)),
  );
  return { event: payload, attempts };
}
