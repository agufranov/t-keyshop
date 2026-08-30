import { config } from '../config.js';
import { log } from '../lib/logger.js';
import { processDueJobs } from '../domain/delivery.js';

/**
 * Фоновый воркер выдачи. Живёт внутри процесса приложения: отдельная
 * инфраструктура для очередей в тестовом задании была бы лишней, а захват
 * задачи всё равно делается в БД, поэтому воркеров можно поднять сколько
 * угодно — хоть по одному на процесс.
 */
export function startDeliveryWorker() {
  let stopped = false;
  let timer = null;

  const loop = async () => {
    if (stopped) return;
    try {
      const handled = await processDueJobs();
      // Если работа была, идём на следующий круг сразу: очередь могла
      // накопиться, а ждать интервал впустую незачем.
      timer = setTimeout(loop, handled ? 0 : config.delivery.pollIntervalMs);
    } catch (err) {
      log.error('delivery worker tick failed', { message: err.message, stack: err.stack });
      timer = setTimeout(loop, config.delivery.pollIntervalMs);
    }
    timer?.unref?.();
  };

  loop();
  log.info('delivery worker started', { pollMs: config.delivery.pollIntervalMs });

  return () => {
    stopped = true;
    clearTimeout(timer);
  };
}
