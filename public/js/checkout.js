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

export function initCheckout({
  dialog, form, image, name, sku, totals, error,
  payButton, failButton, closeButton,
  promoInput, promoApply, promoMessage,
  offline = false,
}) {
  let product = null;
  let orderId = null;
  let busy = false;
  // Что реально применил СЕРВЕР. Локально мы ничего не считаем.
  let applied = null;

  const promoRow = dialog.querySelector('.promo');
  const actions = dialog.querySelector('.modal__actions');
  const note = dialog.querySelector('.modal__note');

  if (offline) {
    // Показать модалку всё равно стоит — это часть вёрстки. Но делать вид,
    // что покупка проходит, нельзя: считать деньги и выдавать ключи имеет
    // право только сервер.
    promoRow.hidden = true;
    actions.hidden = true;
    note.innerHTML =
      'Оформление заказа работает только с бэкендом: заказ, промокод и выдача ключа ' +
      'считаются на сервере. Подключите локальный бэкенд в плашке наверху — ' +
      'и эта же модалка доведёт покупку до конца.';
  }

  function open(nextProduct, prefillPromo = '') {
    product = nextProduct;
    orderId = randomId();
    applied = null;
    busy = false;

    image.src = product.image;
    image.alt = '';
    name.textContent = product.name;
    sku.textContent = product.sku;
    error.hidden = true;
    promoMessage.hidden = true;
    promoInput.value = prefillPromo;
    setBusy(false);
    renderTotals();

    dialog.showModal();
    if (prefillPromo && !offline) applyPromo();
  }

  function renderTotals() {
    const total = applied ? applied.amount_total : product.price;
    totals.innerHTML = `
      <div class="totals__row">
        <dt>Товар</dt>
        <dd>${formatMinor(product.price, product.currency)}</dd>
      </div>
      ${applied ? `
      <div class="totals__row">
        <dt>Скидка (${applied.code})</dt>
        <dd>−${formatMinor(applied.discount, product.currency)}</dd>
      </div>` : ''}
      <div class="totals__row totals__row--sum">
        <dt>К оплате</dt>
        <dd>${formatMinor(total, product.currency)}</dd>
      </div>`;
  }

  /**
   * Превью скидки. Считает сервер — мы только показываем, что он ответил,
   * и всё равно перепроверим при создании заказа.
   */
  async function applyPromo() {
    const code = promoInput.value.trim();
    promoMessage.hidden = false;
    promoMessage.className = 'promo__msg';

    if (!code) {
      applied = null;
      promoMessage.hidden = true;
      renderTotals();
      return;
    }

    try {
      applied = await api('/api/promocodes/preview', { method: 'POST', body: { code, sku: product.sku } });
      promoMessage.textContent = `Промокод ${applied.code} применён, осталось использований: ${applied.remaining}.`;
    } catch (err) {
      applied = null;
      promoMessage.className = 'promo__msg promo__msg--bad';
      promoMessage.textContent = err.message;
    }
    renderTotals();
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
      await api('/api/orders', {
        method: 'POST',
        body: { sku: product.sku, order_id: orderId, promo_code: applied?.code ?? null },
      });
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
  promoApply.addEventListener('click', applyPromo);
  promoInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); applyPromo(); }
  });
  form.addEventListener('submit', (e) => e.preventDefault());

  // Клик по подложке закрывает модалку.
  dialog.addEventListener('click', (e) => {
    if (e.target === dialog) dialog.close();
  });

  document.addEventListener('product:buy', (e) => open(e.detail.product, e.detail.promo ?? ''));

  return { open };
}
