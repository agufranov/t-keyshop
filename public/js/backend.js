import { getApiBase, setApiBase, pageOrigin } from './config.js';

/**
 * Проверка, есть ли рядом живой бэкенд.
 *
 * Локально ответ всегда да. На GitHub Pages — нет, и витрина переходит в
 * статический режим: каталог из JSON, вся вёрстка и интерактив на месте,
 * а всё, что про деньги и выдачу, честно говорит, что живёт на сервере.
 */
export async function probeBackend() {
  const base = getApiBase();
  try {
    const res = await fetch(`${base}/api/health`, {
      cache: 'no-store',
      signal: AbortSignal.timeout(4000),
    });
    if (!res.ok) return { online: false, base };

    // Одного 200 мало. На Pages без базы запрос уходит в корень домена, и
    // если там лежит чей-то сайт, вернётся бодрый HTML. Считаем бэкенд живым
    // только когда пришёл наш JSON.
    const body = await res.json();
    if (body?.ok === true) return { online: true, base };
  } catch { /* бэкенда нет — это ожидаемый случай, а не ошибка */ }
  return { online: false, base };
}

const DEFAULT_TEXT =
  'Каталог отрисован из статического JSON. Вёрстка и весь интерактив работают, ' +
  'а создание заказа, оплата, выдача ключей и админка живут на бэкенде.';

export function mountOfflineBanner({ base = '', text = DEFAULT_TEXT } = {}) {
  const banner = document.createElement('div');
  banner.className = 'demo-banner';
  banner.innerHTML = `
    <div class="demo-banner__inner">
      <div class="demo-banner__text">
        <b>Витрина в статическом режиме.</b> ${text}
        ${base ? `<br>По адресу <code>${base}</code> бэкенд не отвечает.` : ''}
      </div>
      <form class="demo-banner__form" id="backendForm">
        <label class="demo-banner__label" for="backendUrl">Адрес локального бэкенда</label>
        <div class="demo-banner__row">
          <input class="demo-banner__input" id="backendUrl" type="url" inputmode="url"
                 placeholder="http://127.0.0.1:3000" value="${base || ''}">
          <button class="btn btn--primary" type="submit">Подключить</button>
        </div>
        <p class="demo-banner__hint">
          Запустите его так, чтобы он пустил эту страницу по CORS:<br>
          <code>CORS_ORIGINS=${pageOrigin} npm start</code>
        </p>
        <p class="demo-banner__error" id="backendError" hidden></p>
      </form>
    </div>`;

  document.body.prepend(banner);

  const form = banner.querySelector('#backendForm');
  const input = banner.querySelector('#backendUrl');
  const error = banner.querySelector('#backendError');
  const submit = form.querySelector('button');

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const value = input.value.trim();
    if (!value) return;

    submit.disabled = true;
    submit.textContent = 'Проверяем…';
    error.hidden = true;

    setApiBase(value);
    const { online } = await probeBackend();

    if (online) {
      // Проще перезагрузить страницу, чем пересобирать состояние руками.
      location.reload();
      return;
    }

    error.hidden = false;
    error.textContent =
      'Не отвечает. Проверьте, что бэкенд запущен и что в CORS_ORIGINS указан ' +
      `именно ${pageOrigin}. Safari, в отличие от Chrome и Firefox, может резать ` +
      'запросы с https-страницы на http://127.0.0.1.';
    submit.disabled = false;
    submit.textContent = 'Подключить';
  });

  return banner;
}
