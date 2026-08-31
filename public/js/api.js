import { getApiBase } from './config.js';

export class ApiError extends Error {
  constructor(status, payload) {
    super(payload?.message || payload?.error || `HTTP ${status}`);
    this.status = status;
    this.code = payload?.error;
    this.payload = payload;
  }
}

export async function api(path, { method = 'GET', body, headers } = {}) {
  // Пути в вызовах всегда абсолютные от корня API; база подставляется тут,
  // чтобы страница на Pages могла смотреть на локально поднятый бэкенд.
  const res = await fetch(getApiBase() + path, {
    method,
    headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...headers },
    body: body ? JSON.stringify(body) : undefined,
  });

  const text = await res.text();
  let payload = null;
  if (text) {
    try { payload = JSON.parse(text); } catch { payload = { message: text }; }
  }

  if (!res.ok) throw new ApiError(res.status, payload);
  return payload;
}

const SYMBOLS = { RUB: '₽', USD: '$', KZT: '₸' };

/** Суммы приходят с сервера в копейках — форматируем их одинаково везде. */
export function formatMinor(minor, currency = 'RUB') {
  const value = Math.round(minor) / 100;
  const text = Number.isInteger(value) ? String(value) : value.toFixed(2);
  return `${text.replace(/\B(?=(\d{3})+(?!\d))/g, ' ')} ${SYMBOLS[currency] || currency}`;
}
