import { initCatalogMenu } from './ui/menu.js';
import { initCarousel } from './ui/carousel.js';
import { initProducts } from './ui/products.js';
import { initCurrencySwitch } from './ui/currency.js';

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

initProducts({
  grid: $('#productGrid'),
  chipsHost: $('#typeChips'),
  empty: $('#productEmpty'),
});

$('#searchForm').addEventListener('submit', (e) => e.preventDefault());
