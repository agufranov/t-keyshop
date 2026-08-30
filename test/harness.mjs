import { spawn } from 'node:child_process';
import net from 'node:net';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export const ADMIN_TOKEN = 'test-admin-token';
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function freePort() {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.on('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });
}

function runOnce(script, env) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [script], { cwd: ROOT, env, stdio: 'ignore' });
    child.on('error', reject);
    child.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`${script} завершился с кодом ${code}`))));
  });
}

async function waitFor(url, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch { /* ещё не поднялся */ }
    await sleep(100);
  }
  throw new Error(`${url} не поднялся за ${timeoutMs} мс`);
}

/**
 * Поднимает изолированный стенд: свои порты, свои временные базы, свои
 * процессы. Тест не должен зависеть от того, что у разработчика запущено
 * локально, и не должен портить его данные.
 */
export async function boot({ workers = Number(process.env.WORKERS) || 1, entry = 'src/cluster.js' } = {}) {
  const [appPort, supplierPort] = [await freePort(), await freePort()];
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'keyshop-test-'));

  const env = {
    ...process.env,
    PORT: String(appPort),
    HOST: '127.0.0.1',
    SUPPLIER_PORT: String(supplierPort),
    SUPPLIER_URL: `http://127.0.0.1:${supplierPort}`,
    DB_FILE: path.join(dir, 'app.db'),
    SUPPLIER_DB_FILE: path.join(dir, 'supplier.db'),
    ADMIN_TOKEN,
    WORKERS: String(workers),
    QUIET: '1',
    // Быстрее, чем в проде: тесту незачем ждать реальные бэкоффы.
    SUPPLIER_TIMEOUT_MS: '700',
    DELIVERY_POLL_MS: '80',
    DELIVERY_BACKOFF_MS: '150',
    DELIVERY_BACKOFF_MAX_MS: '600',
    DELIVERY_MAX_ATTEMPTS: '10',
    SWEEP_INTERVAL_MS: '300',
  };

  await runOnce('src/seed.js', env);
  await runOnce('supplier/seed.js', env);

  const children = [
    spawn(process.execPath, ['supplier/server.js'], { cwd: ROOT, env, stdio: 'ignore' }),
    spawn(process.execPath, [entry], { cwd: ROOT, env, stdio: 'ignore' }),
  ];

  const app = `http://127.0.0.1:${appPort}`;
  const supplier = `http://127.0.0.1:${supplierPort}`;

  try {
    await waitFor(`${supplier}/suppliers/health`);
    await waitFor(`${app}/api/health`);
  } catch (err) {
    for (const child of children) child.kill();
    throw err;
  }

  // Тест читает базу напрямую: проверяются именно инварианты хранилища,
  // и подглядывать в них через API было бы кружным путём.
  const db = new DatabaseSync(env.DB_FILE, { readOnly: true });

  return {
    app,
    supplier,
    workers,
    dbFile: env.DB_FILE,

    json: async (url, { method = 'GET', body, headers } = {}) => {
      const res = await fetch(url, {
        method,
        headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...headers },
        body: body ? JSON.stringify(body) : undefined,
      });
      const text = await res.text();
      return { status: res.status, body: text ? JSON.parse(text) : null };
    },

    count: (sql, ...params) => Number(db.prepare(sql).get(...params).c),
    row: (sql, ...params) => db.prepare(sql).get(...params) ?? null,
    rows: (sql, ...params) => db.prepare(sql).all(...params),

    stock: async () => {
      const res = await fetch(`${supplier}/_admin/stock`, { headers: { 'x-admin-token': ADMIN_TOKEN } });
      const data = await res.json();
      return Object.fromEntries(data.suppliers.map((s) => [s.supplier, { free: s.free, used: s.used }]));
    },

    control: (id, settings) =>
      fetch(`${supplier}/_admin/${id}/settings`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-admin-token': ADMIN_TOKEN },
        body: JSON.stringify(settings),
      }).then((r) => r.json()),

    drain: (id) =>
      fetch(`${supplier}/_admin/${id}/drain`, { method: 'POST', headers: { 'x-admin-token': ADMIN_TOKEN } })
        .then((r) => r.json()),

    restock: (id, body) =>
      fetch(`${supplier}/_admin/${id}/restock`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-admin-token': ADMIN_TOKEN },
        body: JSON.stringify(body),
      }).then((r) => r.json()),

    stop: async () => {
      db.close();
      for (const child of children) child.kill();
      await sleep(300);
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

/** Ждём, пока заказ придёт в одно из ожидаемых состояний. */
export async function waitForStatus(env, orderId, statuses, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  let last = null;
  while (Date.now() < deadline) {
    const { body } = await env.json(`${env.app}/api/orders/${orderId}`);
    last = body;
    if (statuses.includes(body.status)) return body;
    await sleep(60);
  }
  throw new Error(`Заказ ${orderId} не дошёл до ${statuses.join('|')}, застрял в ${last?.status}`);
}
