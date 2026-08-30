// Выпадающее меню "Каталог".
// Содержимое колонок по заданию не оценивается, поэтому держим его
// компактной структурой и рендерим — верстать 6 колонок руками смысла нет.

const GROUPS = [
  {
    id: 'games',
    title: 'Игры и игровые сервисы',
    columns: [
      { title: 'Steam', items: ['Игры и DLC', 'Пополнение баланса', 'Подарочные карты', 'Коллекционные карточки', 'Смена региона'] },
      { title: 'PlayStation', items: ['Игры и DLC', 'Пополнение баланса', 'Новые аккаунты', 'PS Plus', 'EA Play'] },
      { title: 'Xbox', items: ['Игры и DLC', 'Пополнение баланса', 'Новые аккаунты', 'Xbox Game Pass', 'Услуги'] },
      { title: 'Nintendo', items: ['Игры и DLC', 'Подарочные карты', 'Новые аккаунты', 'NS Online'] },
      { title: 'Battle.net', items: ['World of Warcraft', 'Подарочные карты', 'Прямое пополнение', 'Новые аккаунты', 'Смена региона'] },
      { title: 'Подборки', items: ['Скидки 90%', 'Популярные издатели', 'Лучшие серии игр', 'Steam Deck', 'Bundle-наборы'] },
    ],
  },
  {
    id: 'values',
    title: 'Игровые ценности',
    columns: [
      { title: 'CS2', items: ['Скины', 'Ключи и кейсы', 'Наклейки', 'Прайм-статус'] },
      { title: 'Dota 2', items: ['Наборы', 'Аркана', 'Battle Pass', 'Сокровища'] },
      { title: 'Rust', items: ['Скины', 'Аккаунты', 'Игровая валюта'] },
      { title: 'Escape from Tarkov', items: ['Издания', 'Рубли', 'Услуги'] },
    ],
  },
  {
    id: 'mobile',
    title: 'Мобильные игры',
    columns: [
      { title: 'PUBG Mobile', items: ['UC', 'Royale Pass', 'Аккаунты'] },
      { title: 'Mobile Legends', items: ['Алмазы', 'Пропуск', 'Скины'] },
      { title: 'Brawl Stars', items: ['Гемы', 'Brawl Pass', 'Аккаунты'] },
      { title: 'Roblox', items: ['Robux', 'Premium', 'Подарочные карты'] },
      { title: 'Genshin Impact', items: ['Кристаллы', 'Благословение', 'Аккаунты'] },
    ],
  },
  {
    id: 'services',
    title: 'Сервисы и соцсети',
    columns: [
      { title: 'Telegram', items: ['Premium', 'Звёзды', 'Реклама'] },
      { title: 'Discord', items: ['Nitro', 'Бустеры сервера', 'Подарочные ссылки'] },
      { title: 'Музыка и видео', items: ['Spotify Premium', 'YouTube Premium', 'Apple Music'] },
      { title: 'Маркеты', items: ['App Store', 'Google Play', 'PlayStation Store'] },
    ],
  },
  {
    id: 'software',
    title: 'Программы',
    columns: [
      { title: 'Нейросети', items: ['ChatGPT Plus', 'Claude Pro', 'Midjourney'] },
      { title: 'Работа', items: ['Microsoft 365', 'Adobe Creative Cloud', 'Figma'] },
      { title: 'Безопасность', items: ['VPN', 'Антивирусы', 'Менеджеры паролей'] },
    ],
  },
];

const CHEVRON = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="m6 3 5 5-5 5"/></svg>';

export function initCatalogMenu({ button, menu, groupsHost, columnsHost }) {
  let activeGroup = GROUPS[0].id;

  const renderColumns = () => {
    const group = GROUPS.find((g) => g.id === activeGroup);
    columnsHost.innerHTML = group.columns
      .map((col) => `
        <div class="catalog-col">
          <h3 class="catalog-col__title">${col.title}${CHEVRON}</h3>
          <ul>${col.items.map((item) => `<li><a href="#">${item}</a></li>`).join('')}</ul>
        </div>`)
      .join('');
  };

  groupsHost.innerHTML = GROUPS
    .map((g) => `<button class="catalog-group" type="button" role="tab" data-group="${g.id}"
                   aria-selected="${g.id === activeGroup}">${g.title}${CHEVRON}</button>`)
    .join('');

  groupsHost.addEventListener('pointerover', (e) => {
    const target = e.target.closest('[data-group]');
    if (target) select(target.dataset.group);
  });
  groupsHost.addEventListener('click', (e) => {
    const target = e.target.closest('[data-group]');
    if (target) select(target.dataset.group);
  });

  function select(id) {
    if (id === activeGroup) return;
    activeGroup = id;
    for (const el of groupsHost.children) {
      el.setAttribute('aria-selected', String(el.dataset.group === id));
    }
    renderColumns();
  }

  const isOpen = () => !menu.hidden;

  function setOpen(open) {
    menu.hidden = !open;
    button.setAttribute('aria-expanded', String(open));
  }

  button.addEventListener('click', (e) => {
    e.stopPropagation();
    setOpen(!isOpen());
  });

  // Клик вне меню и Escape — закрывают.
  document.addEventListener('click', (e) => {
    if (isOpen() && !menu.contains(e.target)) setOpen(false);
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && isOpen()) {
      setOpen(false);
      button.focus();
    }
  });

  renderColumns();
  setOpen(false);
}
