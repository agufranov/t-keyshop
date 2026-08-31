// Адрес бэкенда.
//
// Локально фронт и API живут на одном origin, и база пустая. На GitHub Pages
// бэкенда рядом нет — витрина уходит в статический режим, но ревьюер может
// поднять API у себя и указать его адрес прямо на странице.
//
// Приоритет: ?api=... в ссылке > сохранённый выбор > тот же origin.

const STORAGE_KEY = 'keyshop.apiBase';

const normalize = (url) => String(url || '').trim().replace(/\/+$/, '');

const read = (key) => {
  try { return localStorage.getItem(key); } catch { return null; }
};

const write = (key, value) => {
  try {
    if (value) localStorage.setItem(key, value);
    else localStorage.removeItem(key);
  } catch { /* приватный режим — переживём, просто не запомним */ }
};

export function getApiBase() {
  const fromQuery = new URLSearchParams(location.search).get('api');
  if (fromQuery !== null) {
    const normalized = normalize(fromQuery);
    write(STORAGE_KEY, normalized);
    return normalized;
  }
  return normalize(read(STORAGE_KEY));
}

export function setApiBase(url) {
  write(STORAGE_KEY, normalize(url));
}

/** Куда бэкенд должен пускать по CORS, чтобы эта страница с ним заговорила. */
export const pageOrigin = location.origin;
