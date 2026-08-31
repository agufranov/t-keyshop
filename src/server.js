import './preflight.js';
import http from 'node:http';
import { pathToFileURL } from 'node:url';
import { config } from './config.js';
import { Router, HttpError, sendJson, serveStatic, notFound, isResponse } from './lib/http.js';
import { log } from './lib/logger.js';
import { getDb } from './db.js';
import { registerCatalogRoutes } from './routes/catalog.js';
import { registerOrderRoutes } from './routes/orders.js';
import { registerWebhookRoutes } from './routes/webhooks.js';
import { registerAdminRoutes } from './routes/admin.js';
import { startDeliveryWorker, startEventSweeper } from './worker/delivery-worker.js';

const router = new Router();

router.get('/api/health', async () => ({ ok: true, pid: process.pid }));
registerCatalogRoutes(router);
registerOrderRoutes(router);
registerWebhookRoutes(router);
registerAdminRoutes(router);

/**
 * CORS нужен ровно для одного сценария: статическая витрина на GitHub Pages
 * ходит в бэкенд, поднятый локально по README. По умолчанию выключен —
 * запускать безымянный API, открытый всему интернету, ни к чему.
 */
function applyCors(req, res) {
  const origin = req.headers.origin;
  if (!origin || !config.corsOrigins.length) return;

  const allowed = config.corsOrigins.includes('*') || config.corsOrigins.includes(origin);
  if (!allowed) return;

  res.setHeader('access-control-allow-origin', origin);
  res.setHeader('vary', 'Origin');
  res.setHeader('access-control-allow-methods', 'GET, POST, OPTIONS');
  res.setHeader('access-control-allow-headers', 'content-type, x-admin-token');
  res.setHeader('access-control-max-age', '600');
}

async function handle(req, res) {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);

  applyCors(req, res);
  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return;
  }

  const match = router.match(req.method, url.pathname);
  if (match?.methodNotAllowed) throw new HttpError(405, 'method_not_allowed', 'Метод не поддерживается');

  if (match) {
    const result = await match.handler({ req, res, params: match.params, url });
    if (res.writableEnded) return;
    if (isResponse(result)) sendJson(res, result.status, result.body);
    else sendJson(res, 200, result ?? { ok: true });
    return;
  }

  if (req.method === 'GET' || req.method === 'HEAD') {
    if (await serveStatic(res, config.publicDir, url.pathname)) return;
  }
  throw notFound();
}

export function createServer() {
  return http.createServer((req, res) => {
    const startedAt = Date.now();
    res.on('finish', () => {
      log.debug('request', { method: req.method, path: req.url, status: res.statusCode, ms: Date.now() - startedAt });
    });

    handle(req, res).catch((err) => {
      if (res.writableEnded) return;
      if (err instanceof HttpError) {
        sendJson(res, err.status, { error: err.code, message: err.message, details: err.details });
        return;
      }
      log.error('unhandled', { path: req.url, message: err.message, stack: err.stack });
      sendJson(res, 500, { error: 'internal_error', message: 'Внутренняя ошибка' });
    });
  });
}

export function start() {
  getDb();
  const stopWorker = startDeliveryWorker();
  const stopSweeper = startEventSweeper();
  const server = createServer();
  server.listen(config.port, config.host, () => {
    log.info('app listening', { url: `http://${config.host}:${config.port}` });
  });

  const shutdown = () => {
    stopWorker();
    stopSweeper();
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 5000).unref();
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
  return server;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) start();
