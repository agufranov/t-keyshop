import { api, formatMinor } from './api.js';
import { probeBackend, mountOfflineBanner } from './backend.js';

// Админка. По заданию дизайн тут не нужен — важно, чтобы список проблемных
// заказов был честным и чтобы повторную выдачу можно было жать без страха.

const $ = (sel) => document.querySelector(sel);
const escapeHtml = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

const TOKEN_KEY = 'keyshop.adminToken';
let token = localStorage.getItem(TOKEN_KEY) || '';
let view = 'stuck';

const call = (path, options = {}) =>
  api(path, { ...options, headers: { 'x-admin-token': token, ...options.headers } });

function showError(message) {
  const box = $('#adminError');
  box.textContent = message;
  box.hidden = !message;
}

function renderStats(stats) {
  const byStatus = stats.orders.map((r) => `<span class="tag">${escapeHtml(r.status)}: <b>${r.count}</b></span>`).join('');
  const byJob = stats.jobs.map((r) => `<span class="tag">задачи ${escapeHtml(r.status)}: <b>${r.count}</b></span>`).join('');

  $('#stats').innerHTML = `
    <div class="tags">
      <span class="tag ${stats.stuck ? 'tag--warn' : ''}">оплачено, но не выдано: <b>${stats.stuck}</b></span>
      <span class="tag ${stats.pending_events ? 'tag--warn' : ''}">событий в ожидании: <b>${stats.pending_events}</b></span>
      ${byStatus}${byJob}
    </div>
    ${stats.flagged.length ? `<p class="admin__note">Заказы с пометками: ${
      stats.flagged.map((f) => `${escapeHtml(f.id)} ${escapeHtml(f.flags)}`).join(', ')
    }</p>` : ''}`;
}

function renderSuppliers(data) {
  $('#suppliers').innerHTML = data.suppliers.map((s) => `
    <div class="supplier">
      <div>
        <b>Поставщик ${escapeHtml(s.supplier)}</b>
        <span class="tag ${s.free ? '' : 'tag--warn'}">свободно ${s.free ?? 0} из ${s.total ?? 0}</span>
        ${s.settings.force_mode ? `<span class="tag tag--warn">режим: ${escapeHtml(s.settings.force_mode)}</span>` : ''}
      </div>
      <button class="btn btn--ghost" type="button" data-restock="${escapeHtml(s.supplier)}">Пополнить на 5</button>
    </div>`).join('');
}

function renderOrders(orders) {
  if (!orders.length) {
    $('#orders').innerHTML = '<p class="empty">Проблемных заказов нет.</p>';
    return;
  }

  $('#orders').innerHTML = orders.map((o) => `
    <div class="admin-order">
      <div class="admin-order__main">
        <a class="admin-order__id" href="order.html?id=${encodeURIComponent(o.order_id)}">${escapeHtml(o.order_id)}</a>
        <span class="tag">${escapeHtml(o.status)}</span>
        <span class="admin-order__name">${escapeHtml(o.product_name)}</span>
        <span class="admin-order__sum">${formatMinor(o.amount_total, o.currency)}</span>
      </div>
      <div class="admin-order__meta">
        ${o.code ? `код <code>${escapeHtml(o.code)}</code> (${escapeHtml(o.supplier ?? '—')})` : 'кода нет'}
        ${o.delivery ? ` · задача ${escapeHtml(o.delivery.status)}, попыток ${o.delivery.attempts}${
          o.delivery.last_error ? `, ${escapeHtml(o.delivery.last_error)}` : ''}` : ''}
        ${o.flags.length ? ` · <span class="tag tag--warn">${o.flags.map(escapeHtml).join(', ')}</span>` : ''}
      </div>
      ${o.code ? '' : `<button class="btn btn--primary" type="button" data-retry="${escapeHtml(o.order_id)}">Выдать повторно</button>`}
    </div>`).join('');
}

async function refresh() {
  if (!token) { showError('Введите админский токен (по умолчанию dev-admin-token).'); return; }
  try {
    showError('');
    const [stats, suppliers, orders] = await Promise.all([
      call('/api/admin/stats'),
      call('/api/admin/suppliers'),
      call(`/api/admin/orders?state=${view}`),
    ]);
    renderStats(stats);
    renderSuppliers(suppliers);
    renderOrders(orders.orders);
  } catch (err) {
    showError(err.status === 401 ? 'Неверный админский токен.' : `Ошибка: ${err.message}`);
  }
}

$('#tokenForm').addEventListener('submit', (e) => {
  e.preventDefault();
  token = $('#tokenInput').value.trim();
  localStorage.setItem(TOKEN_KEY, token);
  refresh();
});

$('#refresh').addEventListener('click', refresh);

$('#retryAll').addEventListener('click', async () => {
  await call('/api/admin/orders/retry-all', { method: 'POST' }).catch((err) => showError(err.message));
  setTimeout(refresh, 600);
});

for (const [id, next] of [['#viewStuck', 'stuck'], ['#viewAll', 'all']]) {
  $(id).addEventListener('click', () => {
    view = next;
    $('#viewStuck').setAttribute('aria-selected', String(view === 'stuck'));
    $('#viewAll').setAttribute('aria-selected', String(view === 'all'));
    refresh();
  });
}

document.addEventListener('click', async (e) => {
  const retry = e.target.closest('[data-retry]');
  if (retry) {
    retry.disabled = true;
    retry.textContent = 'Выдаём…';
    try {
      await call(`/api/admin/orders/${encodeURIComponent(retry.dataset.retry)}/retry`, { method: 'POST' });
    } catch (err) {
      showError(err.message);
    }
    setTimeout(refresh, 700);
    return;
  }

  const restock = e.target.closest('[data-restock]');
  if (restock) {
    restock.disabled = true;
    try {
      await call(`/api/admin/suppliers/${restock.dataset.restock}/restock`, { method: 'POST', body: { count: 5 } });
    } catch (err) {
      showError(err.message);
    }
    refresh();
  }
});

$('#tokenInput').value = token;

const { online, base } = await probeBackend();

if (!online) {
  mountOfflineBanner({
    base,
    text: 'Админка целиком про серверные данные: заказы, задачи выдачи и склады поставщиков.',
  });
  $('#tokenForm').hidden = true;
  showError('Бэкенд не подключён — показывать нечего. Поднимите его по README.');
} else if (token) {
  refresh();
} else {
  showError('Введите админский токен (по умолчанию dev-admin-token).');
}
