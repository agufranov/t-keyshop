import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const num = (v, fallback) => (v === undefined || v === '' ? fallback : Number(v));
const bool = (v, fallback) => (v === undefined || v === '' ? fallback : v !== '0' && v !== 'false');

export const config = {
  port: num(process.env.PORT, 3000),
  host: process.env.HOST || '127.0.0.1',
  // Куда заглушка платёжки шлёт вебхук. Именно по сети, а не внутренним
  // вызовом: контур должен быть таким же, как с настоящим эквайрингом.
  selfUrl: process.env.SELF_URL || `http://${process.env.HOST || '127.0.0.1'}:${num(process.env.PORT, 3000)}`,

  // Сколько процессов поднимать. >1 нужен, чтобы показать, что однократность
  // держится на БД, а не на однопоточности node.
  workers: num(process.env.WORKERS, 1),

  dbFile: process.env.DB_FILE || path.join(ROOT, 'var', 'keyshop.db'),
  publicDir: path.join(ROOT, 'public'),
  dataDir: path.join(ROOT, 'data'),

  adminToken: process.env.ADMIN_TOKEN || 'dev-admin-token',

  // Кому разрешено ходить в API с другого origin. По умолчанию — никому:
  // нужно это только чтобы статическая витрина с GitHub Pages могла
  // заговорить с локально поднятым бэкендом. Список точных origin через
  // запятую; '*' пускает любой — удобно, но только для локальной демки.
  corsOrigins: (process.env.CORS_ORIGINS || '')
    .split(',')
    .map((s) => s.trim().replace(/\/+$/, ''))
    .filter(Boolean),

  supplier: {
    baseUrl: process.env.SUPPLIER_URL || 'http://127.0.0.1:3010',
    // Клиентский таймаут. Специально небольшой: заглушка умеет "зависать",
    // и мы должны уметь это пережить, не выдав ключ дважды.
    timeoutMs: num(process.env.SUPPLIER_TIMEOUT_MS, 2000),
  },

  delivery: {
    pollIntervalMs: num(process.env.DELIVERY_POLL_MS, 200),
    // Аренда задачи. Если процесс упал — задачу подберёт другой после истечения.
    leaseMs: num(process.env.DELIVERY_LEASE_MS, 15000),
    maxAttempts: num(process.env.DELIVERY_MAX_ATTEMPTS, 6),
    backoffMs: num(process.env.DELIVERY_BACKOFF_MS, 400),
    backoffMaxMs: num(process.env.DELIVERY_BACKOFF_MAX_MS, 10000),
  },

  // Неоплаченный заказ живёт столько, потом освобождает бронь промокода.
  orderTtlMs: num(process.env.ORDER_TTL_MS, 15 * 60 * 1000),

  sweepIntervalMs: num(process.env.SWEEP_INTERVAL_MS, 1000),

  logLevel: process.env.LOG_LEVEL || 'info',
  quiet: bool(process.env.QUIET, false),
};

export const SUPPLIER_IDS = ['A', 'B'];
