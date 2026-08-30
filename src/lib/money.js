/**
 * Деньги храним и считаем в копейках (целые). Никакой плавающей точки:
 * 10% от 1290.00 в double даёт 128.99999999999999, и на этом рано или
 * поздно разъезжается сумма заказа с суммой в вебхуке.
 */

export const toMinor = (major) => Math.round(Number(major) * 100);
export const toMajor = (minor) => minor / 100;

const SYMBOLS = { RUB: '₽', USD: '$', KZT: '₸' };

export function formatMinor(minor, currency = 'RUB') {
  const value = Math.round(minor) / 100;
  const text = Number.isInteger(value)
    ? String(value)
    : value.toFixed(2);
  return `${text.replace(/\B(?=(\d{3})+(?!\d))/g, ' ')} ${SYMBOLS[currency] || currency}`;
}

/** Скидка по промокоду. Считает только сервер, клиенту тут доверия нет. */
export function discountFor(promo, amountMinor) {
  const raw = promo.type === 'percent'
    ? Math.floor((amountMinor * promo.value) / 100)
    : promo.value;
  // Скидка не может увести сумму ниже нуля.
  return Math.max(0, Math.min(raw, amountMinor));
}
