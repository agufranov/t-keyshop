import { initCatalogMenu } from './ui/menu.js';
import { initCarousel } from './ui/carousel.js';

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

$('#searchForm').addEventListener('submit', (e) => e.preventDefault());
