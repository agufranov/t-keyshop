import crypto from 'node:crypto';

export const newId = (prefix) => `${prefix}_${crypto.randomBytes(9).toString('base64url')}`;

// order_id приходит от клиента и работает как ключ идемпотентности,
// поэтому формат проверяем строго.
export const ORDER_ID_RE = /^ord_[A-Za-z0-9_-]{6,48}$/;
export const EVENT_ID_RE = /^[A-Za-z0-9_.:-]{4,80}$/;

/**
 * request_id для поставщика выводим детерминированно из заказа.
 * Это и есть защита от «таймаут ≠ отказ»: сколько бы раз мы ни повторили
 * запрос, поставщик по этому же request_id вернёт тот же самый код.
 */
export const supplierRequestId = (orderId) => `req_${orderId}`;
