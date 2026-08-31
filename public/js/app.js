import { initCatalogMenu } from './ui/menu.js';
import { initCarousel } from './ui/carousel.js';
import { initProducts } from './ui/products.js';
import { initCurrencySwitch } from './ui/currency.js';
import { initCheckout } from './checkout.js';
import { probeBackend, mountOfflineBanner } from './backend.js';

const $ = (sel) => document.querySelector(sel);

// Вёрстка и интерактив не зависят от бэкенда — поднимаем их сразу.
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

$('#searchForm').addEventListener('submit', (e) => e.preventDefault());

// А вот всё, что про заказы, требует сервера. Если его нет — витрина
// работает от статического снимка каталога и честно об этом говорит.
const { online, base } = await probeBackend();
if (!online) mountOfflineBanner({ base });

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
  promoInput: $('#checkoutPromo'),
  promoApply: $('#checkoutPromoApply'),
  promoMessage: $('#checkoutPromoMsg'),
  offline: !online,
});

const catalog = await initProducts({
  grid: $('#productGrid'),
  chipsHost: $('#typeChips'),
  empty: $('#productEmpty'),
  offline: !online,
});

// «Ввести промокод» из макета просто раскрывает поле; код уезжает в чекаут.
const promoToggle = $('#topupPromoToggle');
const promoField = $('#topupPromoInput');
promoToggle.addEventListener('click', () => {
  const open = promoToggle.getAttribute('aria-expanded') !== 'true';
  promoToggle.setAttribute('aria-expanded', String(open));
  promoField.hidden = !open;
  if (open) promoField.focus();
});

// Кнопка в блоке пополнения ведёт в тот же чекаут, что и карточки.
$('.topup__pay').addEventListener('click', (e) => {
  const product = catalog.findBySku(e.currentTarget.dataset.sku);
  if (product) {
    document.dispatchEvent(new CustomEvent('product:buy', {
      detail: { product, promo: promoField.value.trim() },
    }));
  }
});
