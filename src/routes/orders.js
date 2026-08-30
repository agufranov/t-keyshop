import { readJson, badRequest } from '../lib/http.js';
import { createOrder, getOrder, serializeOrder } from '../domain/orders.js';

export function registerOrderRoutes(router) {
  router.post('/api/orders', async ({ req }) => {
    const body = await readJson(req);
    if (typeof body.sku !== 'string' || !body.sku) throw badRequest('sku_required', 'Нужен sku товара');
    if (body.order_id !== undefined && typeof body.order_id !== 'string') {
      throw badRequest('bad_order_id', 'order_id должен быть строкой');
    }

    const { order, created } = createOrder({ orderId: body.order_id, sku: body.sku });
    return { status: created ? 201 : 200, body: serializeOrder(order) };
  });

  router.get('/api/orders/:id', ({ params }) => serializeOrder(getOrder(params.id)));
}
