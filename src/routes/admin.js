import { config } from '../config.js';
import { all, one } from '../db.js';
import { readJson, unauthorized, notFound, badRequest, fetchWithTimeout, HttpError } from '../lib/http.js';
import { serializeOrder, getOrder } from '../domain/orders.js';
import { requeueDelivery } from '../domain/delivery.js';
import { isSupplier } from '../domain/supplier.js';
import { log } from '../lib/logger.js';

function requireAdmin(req) {
  if (req.headers['x-admin-token'] !== config.adminToken) throw unauthorized();
}

/**
 * «Оплачен, но не выдан» считаем от фактов, а не от поля status: есть строка
 * в payments и нет строки в order_delivery. Статус — производная величина,
 * он мог отстать, а эти две таблицы врать не умеют.
 */
const STUCK_SQL = `
  SELECT o.id
    FROM orders o
    JOIN payments p ON p.order_id = o.id
    LEFT JOIN order_delivery d ON d.order_id = o.id
   WHERE d.order_id IS NULL
   ORDER BY o.updated_at DESC
   LIMIT ?`;

const RECENT_SQL = 'SELECT id FROM orders ORDER BY created_at DESC LIMIT ?';

async function supplierAdmin(path, { method = 'GET', body } = {}) {
  const res = await fetchWithTimeout(
    `${config.supplier.baseUrl}${path}`,
    {
      method,
      headers: { 'x-admin-token': config.adminToken, ...(body ? { 'content-type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    },
    4000,
  );
  const payload = await res.json().catch(() => null);
  if (!res.ok) throw new HttpError(502, 'supplier_unavailable', payload?.message || `Поставщик ответил ${res.status}`);
  return payload;
}

export function registerAdminRoutes(router) {
  router.get('/api/admin/stats', ({ req }) => {
    requireAdmin(req);
    return {
      orders: all('SELECT status, count(*) AS count FROM orders GROUP BY status ORDER BY status'),
      jobs: all('SELECT status, count(*) AS count FROM delivery_jobs GROUP BY status ORDER BY status'),
      stuck: one(
        `SELECT count(*) AS c FROM orders o
           JOIN payments p ON p.order_id = o.id
           LEFT JOIN order_delivery d ON d.order_id = o.id
          WHERE d.order_id IS NULL`,
      ).c,
      pending_events: one("SELECT count(*) AS c FROM webhook_events WHERE state = 'pending'").c,
      flagged: all("SELECT id, flags FROM orders WHERE flags <> '[]' ORDER BY updated_at DESC LIMIT 20"),
    };
  });

  router.get('/api/admin/orders', ({ req, url }) => {
    requireAdmin(req);
    const limit = Math.min(Number(url.searchParams.get('limit')) || 50, 200);
    const sql = url.searchParams.get('state') === 'all' ? RECENT_SQL : STUCK_SQL;
    return { orders: all(sql, limit).map((row) => serializeOrder(getOrder(row.id))) };
  });

  /**
   * Ручная повторная выдача. Идемпотентна: если код уже выдан, ничего не
   * произойдёт и вернётся тот же код. Двадцать нажатий подряд безопасны —
   * задачу всё равно захватит один воркер.
   */
  router.post('/api/admin/orders/:id/retry', ({ req, params }) => {
    requireAdmin(req);
    if (!getOrder(params.id)) throw notFound('order_not_found', 'Заказ не найден');

    const out = requeueDelivery(params.id);
    if (!out.ok) throw badRequest(out.reason, out.reason === 'not_paid' ? 'Заказ не оплачен' : 'Не удалось поставить в очередь');

    log.info('manual retry requested', { orderId: params.id, requeued: out.requeued });
    return { ...out, order: serializeOrder(getOrder(params.id)) };
  });

  router.post('/api/admin/orders/retry-all', ({ req }) => {
    requireAdmin(req);
    const stuck = all(STUCK_SQL, 200);
    const results = stuck.map((row) => ({ order_id: row.id, ...requeueDelivery(row.id) }));
    return { requested: results.length, results };
  });

  router.get('/api/admin/suppliers', async ({ req }) => {
    requireAdmin(req);
    return supplierAdmin('/_admin/stock');
  });

  router.post('/api/admin/suppliers/:id/restock', async ({ req, params }) => {
    requireAdmin(req);
    if (!isSupplier(params.id)) throw notFound('unknown_supplier', 'Нет такого поставщика');
    const body = await readJson(req);
    return supplierAdmin(`/_admin/${params.id}/restock`, {
      method: 'POST',
      body: { count: Math.min(Number(body.count) || 5, 100) },
    });
  });
}
