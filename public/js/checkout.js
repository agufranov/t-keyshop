import { api, formatMinor } from './api.js';

/**
 * Оформление заказа.
 *
 * order_id генерируется ОДИН раз при открытии модалки и переиспользуется
 * при каждом нажатии. Это ключ идемпотентности: сколько бы раз пользователь
 * ни ткнул «Оплатить», заказ создастся один. Кнопку мы, конечно, тоже
 * блокируем, но полагаться на это нельзя — гарантия должна быть на сервере.
 */

const randomId = () => {
  const bytes = crypto.getRandomValues(new Uint8Array(9));
  return 'ord_' + btoa(String.fromCharCode(...bytes)).replace(/[+/]/g, '').replace(/=+$/, '');
};

export function initCheckout({ dialog, form, image, name, sku, totals, error, payButton, failButton, closeButton }) {
  let product = null;
  let orderId = null;
  let busy = false;

  function open(nextProduct) {
    product = nextProduct;
    orderId = randomId();
    busy = false;

    image.src = product.image;
    image.alt = '';
    name.textContent = product.name;
    sku.textContent = product.sku;
    error.hidden = true;
    setBusy(false);

    totals.innerHTML = `
      <div class="totals__row">
        <dt>Товар</dt>
        <dd>${formatMinor(product.price, product.currency)}</dd>
      </div>
      <div class="totals__row totals__row--sum">
        <dt>К оплате</dt>
        <dd>${formatMinor(product.price, product.currency)}</dd>
      </div>`;

    dialog.showModal();
  }

  function setBusy(value) {
    busy = value;
    payButton.disabled = value;
    failButton.disabled = value;
    payButton.textContent = value ? 'Отправляем…' : 'Оплатить';
  }

  async function submit(outcome) {
    if (busy) return;
    setBusy(true);
    error.hidden = true;

    try {
      // Один и тот же order_id на все попытки — повтор просто вернёт
      // уже созданный заказ.
      await api('/api/orders', { method: 'POST', body: { sku: product.sku, order_id: orderId } });
      await api(`/api/orders/${orderId}/pay`, { method: 'POST', body: { outcome } });
      location.href = `order.html?id=${encodeURIComponent(orderId)}`;
    } catch (err) {
      error.textContent = err.message;
      error.hidden = false;
      setBusy(false);
    }
  }

  payButton.addEventListener('click', () => submit('success'));
  failButton.addEventListener('click', () => submit('fail'));
  closeButton.addEventListener('click', () => dialog.close());
  form.addEventListener('submit', (e) => e.preventDefault());

  // Клик по подложке закрывает модалку.
  dialog.addEventListener('click', (e) => {
    if (e.target === dialog) dialog.close();
  });

  document.addEventListener('product:buy', (e) => open(e.detail.product));

  return { open };
}
