import http from 'node:http';
import { Router, readJson, sendJson, HttpError } from '../src/lib/http.js';
import { getDb, tx, one, all, run, SUPPLIERS } from './db.js';

/**
 * Заглушка поставщика выдачи (два поставщика: A основной, B резервный).
 *
 * Отдельный процесс и отдельная база — это имитация внешней системы,
 * и граница должна быть настоящей: таймауты по сети, а не «await, который
 * не резолвится».
 *
 * Главное в контракте: на повтор с тем же request_id вернуть ТОТ ЖЕ код.
 * Поэтому сбои умеют случаться и ДО списания кода со склада, и ПОСЛЕ —
 * второй вариант и есть ловушка «таймаут ≠ отказ».
 */

const PORT = Number(process.env.SUPPLIER_PORT || 3010);
const HOST = process.env.SUPPLIER_HOST || '127.0.0.1';
const ADMIN_TOKEN = process.env.ADMIN_TOKEN || 'dev-admin-token';
const HANG_MS = Number(process.env.SUPPLIER_HANG_MS || 60000);

const MODES = ['ok', 'out_of_stock', 'error_before', 'error_after', 'timeout_before', 'timeout_after'];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function requireSupplier(id) {
  if (!SUPPLIERS.includes(id)) throw new HttpError(404, 'unknown_supplier', `Поставщик ${id} не существует`);
  return id;
}

function requireAdmin(req) {
  if (req.headers['x-admin-token'] !== ADMIN_TOKEN) {
    throw new HttpError(401, 'unauthorized', 'Нужен заголовок X-Admin-Token');
  }
}

const settingsFor = (supplier) =>
  one('SELECT * FROM settings WHERE supplier = ?', supplier)
  ?? { supplier, fail_rate: 0, timeout_rate: 0, delay_ms: 0, force_mode: null };

function rollMode(cfg) {
  if (cfg.force_mode) return cfg.force_mode;
  const r = Math.random();
  // Половина сбоев случается после списания кода — иначе ловушка таймаута
  // никогда бы не воспроизвелась.
  if (r < cfg.timeout_rate) return Math.random() < 0.5 ? 'timeout_before' : 'timeout_after';
  if (r < cfg.timeout_rate + cfg.fail_rate) return Math.random() < 0.5 ? 'error_before' : 'error_after';
  return 'ok';
}

/** Списание кода со склада и запись в реестр — одной транзакцией. */
function takeCode(supplier, { request_id, sku, order_id }) {
  return tx(() => {
    const seen = one('SELECT code FROM issued WHERE supplier = ? AND request_id = ?', supplier, request_id);
    if (seen) return { code: seen.code, replay: true };

    const free = one(
      "SELECT id, code FROM stock WHERE supplier = ? AND status = 'free' ORDER BY id LIMIT 1",
      supplier,
    );
    if (!free) return { reason: 'out_of_stock' };

    // Условный UPDATE: если строку кто-то успел забрать, changes = 0.
    const taken = run(
      "UPDATE stock SET status = 'used', issued_to = ? WHERE id = ? AND status = 'free'",
      request_id, free.id,
    );
    if (!taken) return { reason: 'race_retry' };

    run(
      'INSERT INTO issued (supplier, request_id, code, sku, order_id, issued_at) VALUES (?, ?, ?, ?, ?, ?)',
      supplier, request_id, free.code, sku ?? null, order_id ?? null, Date.now(),
    );
    return { code: free.code, replay: false };
  });
}

const router = new Router();

// --- контракт поставщика ---------------------------------------------------

router.post('/suppliers/:id/issue', async ({ req, res, params }) => {
  const supplier = requireSupplier(params.id);
  const body = await readJson(req);

  if (typeof body.request_id !== 'string' || !body.request_id) {
    throw new HttpError(400, 'bad_request', 'request_id обязателен');
  }

  const cfg = settingsFor(supplier);
  const mode = rollMode(cfg);
  if (cfg.delay_ms) await sleep(cfg.delay_ms);

  // Сбой до обращения к складу: код не потрачен.
  if (mode === 'error_before') {
    sendJson(res, 503, { status: 'error', reason: 'upstream_unavailable' });
    return;
  }
  if (mode === 'timeout_before') return hang(res, supplier, body.request_id, mode);
  if (mode === 'out_of_stock') {
    sendJson(res, 409, { status: 'error', reason: 'out_of_stock' });
    return;
  }

  let result;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    result = takeCode(supplier, body);
    if (result.reason !== 'race_retry') break;
  }

  if (!result.code) {
    sendJson(res, 409, { status: 'error', reason: result.reason ?? 'out_of_stock' });
    return;
  }

  // Сбой ПОСЛЕ списания: код ушёл со склада, а ответ клиент не увидит.
  // Ровно этот случай и обязан пережить магазин, не выдав второй код.
  if (mode === 'error_after') {
    console.warn(`[supplier ${supplier}] код ${result.code} выдан, но ответ подменён на 503 (${body.request_id})`);
    sendJson(res, 503, { status: 'error', reason: 'upstream_unavailable' });
    return;
  }
  if (mode === 'timeout_after') {
    console.warn(`[supplier ${supplier}] код ${result.code} выдан, но ответ подвешен (${body.request_id})`);
    return hang(res, supplier, body.request_id, mode);
  }

  sendJson(res, 200, { status: 'ok', request_id: body.request_id, code: result.code });
});

function hang(res, supplier, requestId, mode) {
  console.warn(`[supplier ${supplier}] ${mode} для ${requestId}: ответа не будет`);
  // Держим соединение открытым — пусть клиент упрётся в свой таймаут.
  const timer = setTimeout(() => res.destroy(), HANG_MS);
  timer.unref();
  res.on('close', () => clearTimeout(timer));
}

// --- служебные ручки для тестов и админки ----------------------------------

router.get('/suppliers/health', () => ({
  ok: true,
  suppliers: SUPPLIERS.map((s) => ({ ...settingsFor(s), ...stockOf(s) })),
}));

const stockOf = (supplier) =>
  one(
    `SELECT count(*) AS total, sum(status = 'free') AS free, sum(status = 'used') AS used
       FROM stock WHERE supplier = ?`,
    supplier,
  );

router.get('/_admin/stock', ({ req }) => {
  requireAdmin(req);
  return {
    suppliers: SUPPLIERS.map((s) => ({ supplier: s, ...stockOf(s), settings: settingsFor(s) })),
    issued: one('SELECT count(*) c FROM issued').c,
  };
});

router.post('/_admin/:id/settings', async ({ req, params }) => {
  requireAdmin(req);
  const supplier = requireSupplier(params.id);
  const body = await readJson(req);

  if (body.force_mode !== undefined && body.force_mode !== null && !MODES.includes(body.force_mode)) {
    throw new HttpError(400, 'bad_mode', `force_mode должен быть одним из: ${MODES.join(', ')}`);
  }

  const current = settingsFor(supplier);
  const next = {
    fail_rate: body.fail_rate ?? current.fail_rate,
    timeout_rate: body.timeout_rate ?? current.timeout_rate,
    delay_ms: body.delay_ms ?? current.delay_ms,
    force_mode: body.force_mode === undefined ? current.force_mode : body.force_mode,
  };

  run(
    `INSERT INTO settings (supplier, fail_rate, timeout_rate, delay_ms, force_mode)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT (supplier) DO UPDATE SET
       fail_rate = excluded.fail_rate, timeout_rate = excluded.timeout_rate,
       delay_ms = excluded.delay_ms, force_mode = excluded.force_mode`,
    supplier, next.fail_rate, next.timeout_rate, next.delay_ms, next.force_mode,
  );
  return { supplier, settings: settingsFor(supplier) };
});

/** Опустошить склад — чтобы воспроизвести «остаток закончился». */
router.post('/_admin/:id/drain', ({ req, params }) => {
  requireAdmin(req);
  const supplier = requireSupplier(params.id);
  const drained = run("UPDATE stock SET status = 'used', issued_to = '_drained' WHERE supplier = ? AND status = 'free'", supplier);
  return { supplier, drained, ...stockOf(supplier) };
});

/** Пополнение остатка. Из него же работает кнопка в админке магазина. */
router.post('/_admin/:id/restock', async ({ req, params }) => {
  requireAdmin(req);
  const supplier = requireSupplier(params.id);
  const body = await readJson(req);

  const codes = Array.isArray(body.codes) && body.codes.length
    ? body.codes
    : Array.from({ length: Number(body.count) || 5 }, () => randomCode());

  let added = 0;
  tx(() => {
    for (const code of codes) {
      added += run('INSERT INTO stock (supplier, code) VALUES (?, ?) ON CONFLICT (supplier, code) DO NOTHING', supplier, code);
    }
  });
  return { supplier, added, ...stockOf(supplier) };
});

router.get('/_admin/issued', ({ req }) => {
  requireAdmin(req);
  return { issued: all('SELECT * FROM issued ORDER BY issued_at DESC LIMIT 100') };
});

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
const randomCode = () =>
  Array.from({ length: 3 }, () =>
    Array.from({ length: 4 }, () => ALPHABET[Math.floor(Math.random() * ALPHABET.length)]).join(''),
  ).join('-');

// --- запуск ----------------------------------------------------------------

const server = http.createServer((req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const match = router.match(req.method, url.pathname);

  Promise.resolve()
    .then(async () => {
      if (!match) throw new HttpError(404, 'not_found', 'Нет такой ручки');
      if (match.methodNotAllowed) throw new HttpError(405, 'method_not_allowed', 'Метод не поддерживается');
      const out = await match.handler({ req, res, params: match.params, url });
      if (!res.writableEnded && out !== undefined) sendJson(res, 200, out);
    })
    .catch((err) => {
      if (res.writableEnded) return;
      const status = err instanceof HttpError ? err.status : 500;
      if (status === 500) console.error('[supplier] unhandled', err);
      sendJson(res, status, { status: 'error', reason: err.code || 'internal_error', message: err.message });
    });
});

getDb();
server.listen(PORT, HOST, () => {
  console.log(`[supplier] слушает http://${HOST}:${PORT} (поставщики: ${SUPPLIERS.join(', ')})`);
});

const shutdown = () => { server.close(() => process.exit(0)); setTimeout(() => process.exit(0), 3000).unref(); };
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
