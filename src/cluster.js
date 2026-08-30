import cluster from 'node:cluster';
import { config } from './config.js';
import { log } from './lib/logger.js';
import { start } from './server.js';

/**
 * Многопроцессный режим.
 *
 * Он здесь не ради производительности. Однопоточный node сам по себе
 * сериализует обработку, и на одном процессе «ровно один ключ» можно было
 * бы получить случайно — просто потому, что параллелизма нет.
 *
 * Поэтому:  WORKERS=4 npm run test:races
 * Все сценарии обязаны проходить так же. Это и есть проверка того, что
 * однократность держится на ограничениях и условных UPDATE в SQLite,
 * а не на устройстве рантайма.
 */

if (config.workers > 1 && cluster.isPrimary) {
  log.info('starting cluster', { workers: config.workers, port: config.port });

  let shuttingDown = false;

  for (let i = 0; i < config.workers; i += 1) cluster.fork();

  cluster.on('exit', (worker, code, signal) => {
    if (shuttingDown) return;
    log.warn('worker died, restarting', { pid: worker.process.pid, code, signal });
    cluster.fork();
  });

  const shutdown = () => {
    shuttingDown = true;
    for (const worker of Object.values(cluster.workers)) worker.kill();
    setTimeout(() => process.exit(0), 2000).unref();
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
} else {
  start();
}
