import { readJson, badRequest } from '../lib/http.js';
import { EVENT_ID_RE, ORDER_ID_RE } from '../lib/ids.js';
import { ingestWebhook } from '../domain/payments.js';

const STATUSES = ['paid', 'failed'];

export function registerWebhookRoutes(router) {
  router.post('/api/webhooks/payment', async ({ req }) => {
    const body = await readJson(req);

    // Кривой payload платёжке повторять незачем — отвечаем 400, а не 5xx.
    if (typeof body.event_id !== 'string' || !EVENT_ID_RE.test(body.event_id)) {
      throw badRequest('bad_event_id', 'event_id обязателен');
    }
    if (typeof body.order_id !== 'string' || !ORDER_ID_RE.test(body.order_id)) {
      throw badRequest('bad_order_id', 'order_id обязателен');
    }
    if (!STATUSES.includes(body.status)) {
      throw badRequest('bad_status', `status должен быть одним из: ${STATUSES.join(', ')}`);
    }
    if (body.amount !== undefined && !Number.isFinite(Number(body.amount))) {
      throw badRequest('bad_amount', 'amount должен быть числом');
    }

    // Принято. Дальше только запись в журнал и попытка применить —
    // сама выдача уходит в фоновый воркер, чтобы ответ был быстрым.
    return { ok: true, ...ingestWebhook(body) };
  });
}
