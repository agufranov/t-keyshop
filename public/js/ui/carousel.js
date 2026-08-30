// Баннер-карусель: автопрокрутка + стрелки + точки-индикаторы.

const SLIDES = [
  {
    kicker: 'Пополнение Steam',
    title: 'Кошелёк пополняется за пару минут',
    text: 'Комиссия 5%, зачисление автоматическое, чек приходит на почту.',
    bg: 'linear-gradient(115deg, #10151f 0%, #1b2838 55%, #2a475e 100%)',
  },
  {
    kicker: 'Ключи и активации',
    title: 'Больше 40 000 ключей в наличии',
    text: 'Код приходит сразу после оплаты — никакого ожидания продавца.',
    bg: 'linear-gradient(115deg, #1a1030 0%, #35205e 55%, #6d3bd1 100%)',
  },
  {
    kicker: 'Подписки',
    title: 'Discord Nitro, Spotify и YouTube Premium',
    text: 'Оформляем на ваш аккаунт, продлеваем по напоминанию.',
    bg: 'linear-gradient(115deg, #071a17 0%, #0f3b32 55%, #1f7a63 100%)',
  },
  {
    kicker: 'Гифт-карты',
    title: 'PlayStation, Xbox и Roblox',
    text: 'Номиналы от 500 ₽, регионы РФ, СНГ и Турция.',
    bg: 'linear-gradient(115deg, #26120c 0%, #56220f 55%, #c1521d 100%)',
  },
  {
    kicker: 'Гарантия',
    title: 'Не сработал код — вернём деньги',
    text: 'Поддержка отвечает в чате круглосуточно, без выходных.',
    bg: 'linear-gradient(115deg, #0d1420 0%, #1d2c46 55%, #3f5f96 100%)',
  },
];

const AUTOPLAY_MS = 5500;

export function initCarousel({ track, dots, nav }) {
  const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let index = 0;
  let timer = null;

  track.innerHTML = SLIDES
    .map((s) => `
      <li class="banner__slide" style="--slide-bg:${s.bg}">
        <span class="banner__kicker">${s.kicker}</span>
        <h2 class="banner__title">${s.title}</h2>
        <p class="banner__text">${s.text}</p>
      </li>`)
    .join('');

  dots.innerHTML = SLIDES
    .map((s, i) => `<button class="banner__dot" type="button" role="tab" data-index="${i}"
                      aria-selected="${i === 0}" aria-label="Слайд ${i + 1}: ${s.kicker}"></button>`)
    .join('');

  function render() {
    track.style.transform = `translateX(${-index * 100}%)`;
    for (const dot of dots.children) {
      dot.setAttribute('aria-selected', String(Number(dot.dataset.index) === index));
    }
  }

  function go(delta) {
    index = (index + delta + SLIDES.length) % SLIDES.length;
    render();
    restart();
  }

  function restart() {
    clearInterval(timer);
    if (!reduceMotion) timer = setInterval(() => go(1), AUTOPLAY_MS);
  }

  nav.addEventListener('click', (e) => {
    const button = e.target.closest('[data-dir]');
    if (button) go(Number(button.dataset.dir));
  });

  dots.addEventListener('click', (e) => {
    const dot = e.target.closest('[data-index]');
    if (!dot) return;
    index = Number(dot.dataset.index);
    render();
    restart();
  });

  // Не крутим, пока на баннере курсор или фокус, и пока вкладка неактивна.
  const host = track.closest('.banner');
  host.addEventListener('pointerenter', () => clearInterval(timer));
  host.addEventListener('pointerleave', restart);
  host.addEventListener('focusin', () => clearInterval(timer));
  host.addEventListener('focusout', restart);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) clearInterval(timer);
    else restart();
  });

  render();
  restart();
}
