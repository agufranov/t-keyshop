import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';

/**
 * Минимальный роутер поверх node:http. Фреймворк тут не нужен:
 * эндпоинтов немного, а нулевые зависимости упрощают запуск проекта.
 */
export class Router {
  #routes = [];

  add(method, pattern, handler) {
    // '/api/orders/:id/pay' -> регэксп с именованными группами
    const names = [];
    const source = pattern
      .split('/')
      .map((seg) => {
        if (!seg.startsWith(':')) return seg.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        names.push(seg.slice(1));
        return '([^/]+)';
      })
      .join('/');
    this.#routes.push({ method, re: new RegExp(`^${source}/?$`), names, handler });
    return this;
  }

  get(p, h) { return this.add('GET', p, h); }
  post(p, h) { return this.add('POST', p, h); }

  match(method, pathname) {
    let pathMatched = false;
    for (const route of this.#routes) {
      const m = route.re.exec(pathname);
      if (!m) continue;
      pathMatched = true;
      if (route.method !== method) continue;
      const params = {};
      route.names.forEach((name, i) => { params[name] = decodeURIComponent(m[i + 1]); });
      return { handler: route.handler, params };
    }
    return pathMatched ? { methodNotAllowed: true } : null;
  }
}

/**
 * Явный конверт для ответа с нестандартным кодом.
 *
 * Раньше обработчик мог вернуть просто { status, body }, и это ломалось на
 * первом же домене, у которого в payload есть своё поле status: сервер
 * принимал 'paid' за HTTP-код. Символ снимает эту неоднозначность.
 */
const RESPONSE = Symbol('http.response');

export const respond = (status, body) => ({ [RESPONSE]: true, status, body });
export const isResponse = (value) => Boolean(value && value[RESPONSE]);

export class HttpError extends Error {
  constructor(status, code, message, details) {
    super(message || code);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export const badRequest = (code, message, details) => new HttpError(400, code, message, details);
export const notFound = (code = 'not_found', message = 'Не найдено') => new HttpError(404, code, message);
export const unauthorized = (message = 'Нужен админский токен') => new HttpError(401, 'unauthorized', message);

const MAX_BODY = 256 * 1024;

export async function readJson(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY) throw badRequest('payload_too_large', 'Тело запроса слишком большое');
    chunks.push(chunk);
  }
  if (!size) return {};
  const raw = Buffer.concat(chunks).toString('utf8');
  try {
    const parsed = JSON.parse(raw);
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw badRequest('invalid_json', 'Ожидается JSON-объект');
    }
    return parsed;
  } catch (err) {
    if (err instanceof HttpError) throw err;
    throw badRequest('invalid_json', 'Не удалось разобрать JSON');
  }
}

export function sendJson(res, status, payload) {
  const body = Buffer.from(JSON.stringify(payload ?? null));
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': body.length,
    'cache-control': 'no-store',
  });
  res.end(body);
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};

export async function serveStatic(res, rootDir, urlPath) {
  let rel = decodeURIComponent(urlPath);
  if (rel.endsWith('/')) rel += 'index.html';
  const target = path.resolve(rootDir, '.' + rel);
  // защита от выхода за пределы public/
  if (target !== rootDir && !target.startsWith(rootDir + path.sep)) return false;

  let stat;
  try {
    stat = await fsp.stat(target);
  } catch {
    return false;
  }
  if (stat.isDirectory()) return serveStatic(res, rootDir, rel.replace(/\/?$/, '/'));

  res.writeHead(200, {
    'content-type': MIME[path.extname(target).toLowerCase()] || 'application/octet-stream',
    'content-length': stat.size,
    'cache-control': 'no-cache',
  });
  await new Promise((resolve, reject) => {
    fs.createReadStream(target).on('error', reject).on('end', resolve).pipe(res);
  });
  return true;
}

/** fetch с жёстким таймаутом: нам важно отличать "нет ответа" от "отказ". */
export async function fetchWithTimeout(url, options = {}, timeoutMs = 2000) {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(new Error('timeout')), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: ac.signal });
  } finally {
    clearTimeout(timer);
  }
}
