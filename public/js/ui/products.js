import { api, formatMinor } from '../api.js';

// Чипсы из макета. Категории без товаров оставляем — они есть в дизайне,
// просто показываем пустое состояние вместо пустой сетки.
const CHIPS = [
  { id: 'all', label: 'Все' },
  { id: 'topup', label: 'Донат' },
  { id: 'subscription', label: 'Подписки' },
  { id: 'item', label: 'Предметы' },
  { id: 'account', label: 'Аккаунты' },
  { id: 'key', label: 'Ключи' },
  { id: 'gamecurrency', label: 'Игровая валюта' },
  { id: 'giftcard', label: 'Другое' },
];

const escapeHtml = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

export async function initProducts({ grid, chipsHost, empty, offline = false }) {
  chipsHost.innerHTML = CHIPS
    .map((c, i) => `<button class="chip" type="button" role="tab" data-type="${c.id}"
                      aria-selected="${i === 0}">${c.label}</button>`)
    .join('');

  let products = [];
  let active = 'all';

  const cardHtml = (p) => `
    <article class="card" data-sku="${escapeHtml(p.sku)}">
      <span class="card__media"><img src="${escapeHtml(p.image)}" alt="" loading="lazy" width="320" height="240"></span>
      <h3 class="card__title">${escapeHtml(p.name)}</h3>
      <div class="card__prices">
        <span class="card__price">${formatMinor(p.price, p.currency)}</span>
        ${p.old_price ? `<s class="card__old">${formatMinor(p.old_price, p.currency)}</s>` : ''}
      </div>
      <button class="btn btn--primary card__buy" type="button" data-sku="${escapeHtml(p.sku)}">Купить</button>
    </article>`;

  function render() {
    const visible = active === 'all' ? products : products.filter((p) => p.type === active);
    grid.innerHTML = visible.map(cardHtml).join('');
    grid.hidden = visible.length === 0;
    empty.hidden = visible.length !== 0;
  }

  chipsHost.addEventListener('click', (e) => {
    const chip = e.target.closest('[data-type]');
    if (!chip || chip.dataset.type === active) return;
    active = chip.dataset.type;
    for (const el of chipsHost.children) el.setAttribute('aria-selected', String(el.dataset.type === active));
    render();
  });

  // Клик по "Купить" наверх, чекаут подписывается на это событие сам.
  grid.addEventListener('click', (e) => {
    const button = e.target.closest('.card__buy');
    if (!button) return;
    const product = products.find((p) => p.sku === button.dataset.sku);
    if (product) document.dispatchEvent(new CustomEvent('product:buy', { detail: { product, button } }));
  });

  try {
    // Без бэкенда берём снимок каталога, лежащий рядом со статикой.
    // Путь относительный: на Pages сайт живёт в подпапке репозитория.
    ({ products } = offline
      ? await fetch('data/catalog.json').then((r) => r.json())
      : await api('/api/catalog'));
    render();
  } catch (err) {
    grid.innerHTML = '';
    empty.hidden = false;
    empty.textContent = `Не удалось загрузить каталог: ${err.message}`;
  } finally {
    grid.removeAttribute('aria-busy');
  }

  return { findBySku: (needle) => products.find((p) => p.sku === needle) ?? null };
}
