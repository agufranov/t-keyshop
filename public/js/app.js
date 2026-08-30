import { initCatalogMenu } from './ui/menu.js';
import { initCarousel } from './ui/carousel.js';
import { initProducts } from './ui/products.js';
import { initCurrencySwitch } from './ui/currency.js';
import { initCheckout } from './checkout.js';
import { api } from './api.js';

const $ = (sel) => document.querySelector(sel);

initCatalogMenu({
  button: $('#catalogBtn'),
  menu: $('#catalogMenu'),
  groupsHost: $('#catalogGroups'),
  columnsHost: $('#catalogColumns'),
});

initCarousel({
  track: $('#bannerTrack'),
  dots: $('#bannerDots'),
  nav: $('.banner__nav'),
});

initCurrencySwitch($('#currencySwitch'));

initCheckout({
  dialog: $('#checkout'),
  form: $('#checkoutForm'),
  image: $('#checkoutImage'),
  name: $('#checkoutName'),
  sku: $('#checkoutSku'),
  totals: $('#checkoutTotals'),
  error: $('#checkoutError'),
  payButton: $('#checkoutPay'),
  failButton: $('#checkoutFail'),
  closeButton: $('#checkoutClose'),
});

initProducts({
  grid: $('#productGrid'),
  chipsHost: $('#typeChips'),
  empty: $('#productEmpty'),
});

// Кнопка в блоке пополнения ведёт в тот же чекаут, что и карточки.
$('.topup__pay').addEventListener('click', async (e) => {
  const { sku } = e.currentTarget.dataset;
  const { products } = await api('/api/catalog');
  const product = products.find((p) => p.sku === sku);
  if (product) document.dispatchEvent(new CustomEvent('product:buy', { detail: { product } }));
});

$('#searchForm').addEventListener('submit', (e) => e.preventDefault());
