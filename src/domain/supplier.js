import { config, SUPPLIER_IDS } from '../config.js';
import { fetchWithTimeout } from '../lib/http.js';
import { log } from '../lib/logger.js';

/**
 * Классификация ответа поставщика. Разделение на определённый и
 * неопределённый исход — самое важное решение во всей выдаче.
 *
 *   OK            — код получен.
 *   OUT_OF_STOCK  — определённый отказ: на складе пусто, ничего не списано.
 *   FAILED        — определённая ошибка: повторять бессмысленно (наш баг).
 *   UNKNOWN       — таймаут, обрыв, 5xx. Поставщик МОГ успеть выдать код,
 *                   но ответ до нас не дошёл.
 */
export const OUTCOME = {
  OK: 'ok',
  OUT_OF_STOCK: 'out_of_stock',
  FAILED: 'failed',
  UNKNOWN: 'unknown',
};

export const otherSupplier = (id) => (id === 'A' ? 'B' : 'A');
export const isSupplier = (id) => SUPPLIER_IDS.includes(id);

export async function requestCode(supplier, { requestId, sku, orderId }) {
  const url = `${config.supplier.baseUrl}/suppliers/${supplier}/issue`;

  let res;
  try {
    res = await fetchWithTimeout(
      url,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ request_id: requestId, sku, order_id: orderId }),
      },
      config.supplier.timeoutMs,
    );
  } catch (err) {
    // Таймаут и обрыв соединения — это НЕ отказ. Код мог уйти со склада.
    const reason = err.name === 'AbortError' || err.cause?.message === 'timeout' ? 'timeout' : 'network';
    log.warn('supplier unreachable', { supplier, requestId, reason, message: err.message });
    return { outcome: OUTCOME.UNKNOWN, reason };
  }

  let body = null;
  try { body = await res.json(); } catch { /* тело может быть пустым */ }

  if (res.status === 200 && body?.status === 'ok' && typeof body.code === 'string' && body.code) {
    return { outcome: OUTCOME.OK, code: body.code, supplier };
  }

  if (res.status === 409 && body?.reason === 'out_of_stock') {
    return { outcome: OUTCOME.OUT_OF_STOCK, reason: 'out_of_stock' };
  }

  // 5xx — поставщик мог выдать код и упасть на ответе. Считаем неизвестным.
  if (res.status >= 500) {
    return { outcome: OUTCOME.UNKNOWN, reason: `http_${res.status}` };
  }

  if (res.status >= 400) {
    return { outcome: OUTCOME.FAILED, reason: body?.reason || `http_${res.status}` };
  }

  // 200, но тело не по контракту: непонятно, выдан код или нет.
  return { outcome: OUTCOME.UNKNOWN, reason: 'bad_response' };
}
