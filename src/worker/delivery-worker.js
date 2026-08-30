import { config } from '../config.js';
import { log } from '../lib/logger.js';
import { processDueJobs } from '../domain/delivery.js';
import { sweepPendingEvents } from '../domain/payments.js';
import { expireStaleOrders } from '../domain/orders.js';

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

/**
 * Метёлка для событий, которые пришли раньше своего заказа, и для брошенных
 * заказов. Создание заказа разбирает свои события само, но если клиент так и
 * не дошёл до создания, событие обязано дождаться здесь, а не потеряться.
 */
export function startEventSweeper() {
  const timer = setInterval(() => {
    try {
      const applied = sweepPendingEvents();
      if (applied) log.info('pending webhook events applied', { applied });
      expireStaleOrders();
    } catch (err) {
      log.error('sweeper failed', { message: err.message, stack: err.stack });
    }
  }, config.sweepIntervalMs);
  timer.unref();

  return () => clearInterval(timer);
}
