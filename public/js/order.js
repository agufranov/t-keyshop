import { api, formatMinor } from './api.js';
import { probeBackend, mountOfflineBanner } from './backend.js';

// Страница статуса заказа. Дизайн по заданию не нужен — достаточно рабочего
// вида, но состояние должно быть понятным, особенно восстановимое.

const STATES = {
  created:        { tone: 'wait', title: 'Заказ создан', text: 'Ждём подтверждение оплаты.' },
  paid:           { tone: 'wait', title: 'Оплата подтверждена', text: 'Ставим заказ в очередь на выдачу.' },
  delivering:     { tone: 'wait', title: 'Получаем код', text: 'Запрашиваем код у поставщика.' },
  delivered:      { tone: 'ok',   title: 'Готово', text: 'Код закреплён за заказом и больше никуда не уйдёт.' },
  payment_failed: { tone: 'bad',  title: 'Оплата не прошла', text: 'Деньги не списаны, заказ закрыт.' },
  expired:        { tone: 'bad',  title: 'Заказ просрочен', text: 'Оплата так и не пришла, заказ закрыт.' },
  out_of_stock:   { tone: 'warn', title: 'Оплачено, кода нет в наличии',
                    text: 'Остаток закончился в момент выдачи. Заказ не потерян: как только склад пополнят, код выдадут — ровно один раз.' },
  delivery_failed:{ tone: 'warn', title: 'Поставщик не ответил',
                    text: 'Оплата прошла, выдача не удалась. Заказ ждёт повторной попытки — задвоения не будет.' },
};

const FINAL = new Set(['delivered', 'payment_failed', 'expired']);
const POLL_MS = 700;

const host = document.getElementById('order');
const orderId = new URLSearchParams(location.search).get('id');

const escapeHtml = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

function render(order) {
  const state = STATES[order.status] ?? { tone: 'wait', title: order.status, text: '' };

  host.innerHTML = `
    <div class="order__head">
      <span class="status status--${state.tone}">${escapeHtml(state.title)}</span>
      <span class="order__id">${escapeHtml(order.order_id)}</span>
    </div>

    <p class="order__text">${escapeHtml(state.text)}</p>

    ${order.code ? `
      <div class="code">
        <span class="code__label">Ваш код</span>
        <div class="code__row">
          <code class="code__value" id="codeValue">${escapeHtml(order.code)}</code>
          <button class="btn btn--ghost" type="button" id="copyCode">Скопировать</button>
        </div>
        <span class="code__meta">Поставщик ${escapeHtml(order.supplier ?? '—')}</span>
      </div>` : ''}

    <dl class="totals">
      <div class="totals__row"><dt>Товар</dt><dd>${escapeHtml(order.product_name)}</dd></div>
      <div class="totals__row"><dt>Цена</dt><dd>${formatMinor(order.amount_base, order.currency)}</dd></div>
      ${order.discount ? `<div class="totals__row"><dt>Скидка${order.promo_code ? ` (${escapeHtml(order.promo_code)})` : ''}</dt><dd>−${formatMinor(order.discount, order.currency)}</dd></div>` : ''}
      <div class="totals__row totals__row--sum"><dt>Оплачено</dt><dd>${formatMinor(order.amount_total, order.currency)}</dd></div>
    </dl>

    ${order.flags.length ? `<p class="order__flags">Пометки для админа: ${order.flags.map(escapeHtml).join(', ')}</p>` : ''}

    ${order.delivery ? `
      <details class="order__debug">
        <summary>Техника выдачи</summary>
        <dl class="totals">
          <div class="totals__row"><dt>Задача</dt><dd>${escapeHtml(order.delivery.status)}</dd></div>
          <div class="totals__row"><dt>Попыток</dt><dd>${order.delivery.attempts}</dd></div>
          ${order.delivery.last_error ? `<div class="totals__row"><dt>Последняя ошибка</dt><dd>${escapeHtml(order.delivery.last_error)}</dd></div>` : ''}
        </dl>
      </details>` : ''}

    <a class="btn btn--ghost order__back" href="index.html">Вернуться на витрину</a>`;

  host.setAttribute('aria-busy', String(!FINAL.has(order.status)));

  document.getElementById('copyCode')?.addEventListener('click', async (e) => {
    try {
      await navigator.clipboard.writeText(order.code);
      e.target.textContent = 'Скопировано';
    } catch {
      // Буфер может быть недоступен — не страшно, код и так на экране.
      getSelection().selectAllChildren(document.getElementById('codeValue'));
    }
  });
}

async function poll() {
  try {
    const order = await api(`/api/orders/${encodeURIComponent(orderId)}`);
    render(order);
    // Восстановимые состояния тоже опрашиваем: админ может выдать код
    // прямо сейчас, и страница должна это подхватить сама.
    if (!FINAL.has(order.status)) setTimeout(poll, POLL_MS);
  } catch (err) {
    host.innerHTML = `<p class="order__error">Не удалось получить заказ: ${escapeHtml(err.message)}</p>
      <a class="btn btn--ghost order__back" href="index.html">Вернуться на витрину</a>`;
    host.setAttribute('aria-busy', 'false');
  }
}

const { online, base } = await probeBackend();

if (!online) {
  mountOfflineBanner({
    base,
    text: 'Статус заказа и выданный код хранятся на сервере, поэтому эта страница без бэкенда пустая.',
  });
  host.innerHTML = `
    <p class="order__error">Заказы живут на бэкенде — без него показывать нечего.</p>
    <a class="btn btn--ghost order__back" href="index.html">Вернуться на витрину</a>`;
  host.setAttribute('aria-busy', 'false');
} else if (!orderId) {
  host.innerHTML = '<p class="order__error">В ссылке нет номера заказа.</p>';
  host.setAttribute('aria-busy', 'false');
} else {
  poll();
}
