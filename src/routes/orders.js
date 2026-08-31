import { readJson, badRequest, notFound, respond } from '../lib/http.js';
import { createOrder, getOrder, serializeOrder } from '../domain/orders.js';
import { applyPendingEventsFor } from '../domain/payments.js';
import { simulatePayment } from '../domain/payment-stub.js';
import { previewPromo } from '../domain/promo.js';

export function registerOrderRoutes(router) {
  router.post('/api/orders', async ({ req }) => {
    const body = await readJson(req);
    if (typeof body.sku !== 'string' || !body.sku) throw badRequest('sku_required', 'Нужен sku товара');
    if (body.order_id !== undefined && typeof body.order_id !== 'string') {
      throw badRequest('bad_order_id', 'order_id должен быть строкой');
    }

    // Скидку и сумму считает сервер. Всё, что клиент прислал про деньги
    // (price, discount, amount_total), игнорируем — берём только код.
    const { order, created } = createOrder({
      orderId: body.order_id,
      sku: body.sku,
      promoCode: body.promo_code || null,
    });

    // Вебхук мог прийти раньше заказа. Разбираем его залежавшиеся события
    // сразу, не дожидаясь фоновой метёлки.
    if (created) applyPendingEventsFor(order.id);

    return respond(created ? 201 : 200, serializeOrder(getOrder(order.id)));
  });

  router.get('/api/orders/:id', ({ params }) => serializeOrder(getOrder(params.id)));

  /** Превью скидки. Ничего не бронирует — только показывает, что посчитал сервер. */
  router.post('/api/promocodes/preview', async ({ req }) => {
    const body = await readJson(req);
    if (typeof body.code !== 'string' || !body.code) throw badRequest('code_required', 'Нужен промокод');
    if (typeof body.sku !== 'string' || !body.sku) throw badRequest('sku_required', 'Нужен sku товара');
    return previewPromo(body.code, body.sku);
  });

  /**
   * Заглушка кнопки «оплатить». Реальной оплаты нет: эндпоинт просто просит
   * фиктивную платёжку доставить вебхук по контракту.
   */
  router.post('/api/orders/:id/pay', async ({ req, params }) => {
    const order = getOrder(params.id);
    if (!order) throw notFound('order_not_found', 'Заказ не найден');

    const body = await readJson(req);
    const outcome = body.outcome === 'fail' ? 'fail' : 'success';
    const deliveries = Number(body.deliveries) || 1;

    const { event, attempts } = await simulatePayment(order, { outcome, deliveries, eventId: body.event_id });
    return {
      event_id: event.event_id,
      status: event.status,
      deliveries: attempts.length,
      order: serializeOrder(getOrder(order.id)),
    };
  });
}
