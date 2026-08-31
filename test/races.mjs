/**
 * Состязательные сценарии: то, ради чего всё и затевалось.
 *
 *   npm run test:races
 *   WORKERS=4 npm run test:races     — то же самое в четыре процесса
 *
 * Стенд поднимается сам: свои порты, свои временные базы, свои процессы.
 * Ничего локально запущенного не требуется и ничего локального не портится.
 */
import { boot, waitForStatus, sleep, ADMIN_TOKEN } from './harness.mjs';
import { runScenarios } from './runner.mjs';

const oid = (tag) => `ord_${tag}${Math.random().toString(36).slice(2, 8)}`;

const paidEvent = (orderId, index, amountMajor) => ({
  event_id: `evt_${orderId}_${index}`,
  order_id: orderId,
  status: 'paid',
  amount: amountMajor,
  currency: 'RUB',
  created_at: new Date().toISOString(),
});

const webhook = (env, payload) =>
  env.json(`${env.app}/api/webhooks/payment`, { method: 'POST', body: payload });

const createOrder = (env, orderId, sku) =>
  env.json(`${env.app}/api/orders`, { method: 'POST', body: { order_id: orderId, sku } });

/**
 * Сколько кодов списано со складов между двумя замерами.
 * Считаем по used, а не по free: пополнение склада не должно смазывать метрику.
 */
const spent = (before, after) =>
  (after.A.used - before.A.used) + (after.B.used - before.B.used);

const retry = (env, orderId) =>
  env.json(`${env.app}/api/admin/orders/${orderId}/retry`, {
    method: 'POST',
    headers: { 'x-admin-token': ADMIN_TOKEN },
  });

const SCENARIOS = [
  {
    name: '50 параллельных вебхуков «оплачено» по одному заказу',
    why: 'разные event_id, один order_id — оплата должна быть засчитана ровно один раз',
    async run(env, c) {
      const id = oid('race50');
      await createOrder(env, id, 'KEY-CS2-PRIME');
      const before = await env.stock();

      const responses = await Promise.all(
        Array.from({ length: 50 }, (_, i) => webhook(env, paidEvent(id, i, 1290))),
      );

      c.equal(responses.filter((r) => r.status === 200).length, 50, 'вебхуков принято с 200');
      c.equal(responses.filter((r) => r.body.result === 'payment_recorded').length, 1,
        'событий, зафиксировавших оплату');

      const order = await waitForStatus(env, id, ['delivered']);

      c.equal(env.count('SELECT count(*) c FROM webhook_events WHERE order_id = ?', id), 50, 'событий в журнале');
      c.equal(env.count('SELECT count(*) c FROM payments WHERE order_id = ?', id), 1, 'фактов оплаты');
      c.equal(env.count('SELECT count(*) c FROM order_delivery WHERE order_id = ?', id), 1, 'фактов выдачи');
      c.equal(spent(before, await env.stock()), 1, 'израсходовано кодов на складах');
      c.ok(Boolean(order.code), 'код выдан', order.code);
    },
  },

  {
    name: 'Повторная доставка одного и того же event_id',
    why: 'по контракту вебхук может прийти несколько раз — повтор не должен менять ничего',
    async run(env, c) {
      const id = oid('dupevt');
      await createOrder(env, id, 'KEY-GTA5');
      const before = await env.stock();

      const event = paidEvent(id, 'same', 1990);
      const responses = await Promise.all(Array.from({ length: 20 }, () => webhook(env, event)));

      c.equal(responses.filter((r) => r.status === 200).length, 20, 'ответов 200');
      c.equal(responses.filter((r) => r.body.duplicate).length, 19, 'распознано как дубликаты');
      c.equal(env.count('SELECT count(*) c FROM webhook_events WHERE event_id = ?', event.event_id), 1,
        'строк в журнале событий');

      await waitForStatus(env, id, ['delivered']);

      c.equal(env.count('SELECT count(*) c FROM payments WHERE order_id = ?', id), 1, 'фактов оплаты');
      c.equal(spent(before, await env.stock()), 1, 'израсходовано кодов на складах');
    },
  },

  {
    name: 'Вебхук пришёл раньше создания заказа',
    why: 'событие не должно потеряться и не должно продублировать выдачу',
    async run(env, c) {
      const id = oid('early');
      const before = await env.stock();

      const early = await webhook(env, paidEvent(id, 'early', 1290));
      c.equal(early.status, 200, 'вебхук по неизвестному заказу принят');
      c.equal(early.body.result, 'order_not_found', 'событие отложено, а не отброшено');
      c.equal(env.count("SELECT count(*) c FROM webhook_events WHERE order_id = ? AND state = 'pending'", id), 1,
        'событий в ожидании');

      await createOrder(env, id, 'KEY-CS2-PRIME');
      const order = await waitForStatus(env, id, ['delivered']);

      c.ok(Boolean(order.code), 'код выдан после появления заказа', order.code);
      c.equal(env.count('SELECT count(*) c FROM payments WHERE order_id = ?', id), 1, 'фактов оплаты');
      c.equal(spent(before, await env.stock()), 1, 'израсходовано кодов на складах');
    },
  },

  {
    name: 'Вебхуки пришли не по порядку: paid и failed вперемешку',
    why: 'итог не должен зависеть от порядка — оплата побеждает отказ',
    async run(env, c) {
      const id = oid('ooo');
      await createOrder(env, id, 'SUB-DISCORD-1M');
      const before = await env.stock();

      const failedEvent = (n) => ({ ...paidEvent(id, `f${n}`, 399), status: 'failed' });
      await Promise.all([
        webhook(env, failedEvent(1)),
        webhook(env, paidEvent(id, 'p1', 399)),
        webhook(env, failedEvent(2)),
        webhook(env, paidEvent(id, 'p2', 399)),
      ]);

      const order = await waitForStatus(env, id, ['delivered', 'payment_failed']);

      c.equal(order.status, 'delivered', 'итоговый статус заказа');
      c.equal(env.count('SELECT count(*) c FROM payments WHERE order_id = ?', id), 1, 'фактов оплаты');
      c.equal(spent(before, await env.stock()), 1, 'израсходовано кодов на складах');
    },
  },

  {
    name: 'Двойной клик по «Купить»: 30 одновременных созданий заказа',
    why: 'order_id работает ключом идемпотентности — заказ должен быть один',
    async run(env, c) {
      const id = oid('dblclk');
      const before = await env.stock();

      const responses = await Promise.all(
        Array.from({ length: 30 }, () => createOrder(env, id, 'KEY-EFT')),
      );

      c.equal(responses.filter((r) => r.status === 201).length, 1, 'ответов 201 (заказ создан)');
      c.equal(responses.filter((r) => r.status === 200).length, 29, 'ответов 200 (заказ уже был)');
      c.equal(env.count('SELECT count(*) c FROM orders WHERE id = ?', id), 1, 'заказов в базе');

      await webhook(env, paidEvent(id, 'pay', 3490));
      await waitForStatus(env, id, ['delivered']);

      c.equal(env.count('SELECT count(*) c FROM order_delivery WHERE order_id = ?', id), 1, 'фактов выдачи');
      c.equal(spent(before, await env.stock()), 1, 'израсходовано кодов на складах');
    },
  },

  {
    name: 'Ловушка таймаута: поставщик выдал код, но ответ не дошёл',
    why: 'повтор к тому же поставщику обязан вернуть тот же код, а не списать второй',
    async run(env, c) {
      const id = oid('tmout');
      const before = await env.stock();

      // Поставщик A списывает код со склада, а затем «подвешивает» ответ.
      await env.control('A', { force_mode: 'timeout_after' });

      await createOrder(env, id, 'GIFT-XBOX-1500');
      await webhook(env, paidEvent(id, 'pay', 1500));

      // Даём пережить пару неудачных попыток.
      await sleep(2000);

      const mid = await env.stock();
      c.equal(spent(before, mid), 1, 'код списан у A, хотя ответа мы не видели');
      c.equal(env.row('SELECT supplier FROM orders WHERE id = ?', id).supplier, 'A',
        'к резервному поставщику не переключились');
      c.equal(env.count('SELECT count(*) c FROM order_delivery WHERE order_id = ?', id), 0,
        'выдача пока не зафиксирована');

      // Поставщик «ожил» — повтор с тем же request_id отдаёт тот же код.
      await env.control('A', { force_mode: null });
      const order = await waitForStatus(env, id, ['delivered']);

      c.ok(Boolean(order.code), 'код в итоге выдан', order.code);
      c.equal(spent(before, await env.stock()), 1, 'всего израсходовано кодов');
      c.equal(order.supplier, 'A', 'код пришёл от того же поставщика');
    },
  },

  {
    name: 'У основного поставщика пусто — подхватывает резервный',
    why: 'out_of_stock это определённый отказ, ничего не списано, переключение безопасно',
    async run(env, c) {
      const id = oid('fallbk');
      await env.control('A', { force_mode: 'out_of_stock' });
      const before = await env.stock();

      await createOrder(env, id, 'GIFT-PSN-1000');
      await webhook(env, paidEvent(id, 'pay', 1000));

      const order = await waitForStatus(env, id, ['delivered']);
      const after = await env.stock();

      c.equal(order.supplier, 'B', 'выдал резервный поставщик');
      c.equal(after.A.used - before.A.used, 0, 'у основного ничего не списано');
      c.equal(spent(before, after), 1, 'всего израсходовано кодов');

      await env.control('A', { force_mode: null });
    },
  },

  {
    name: 'Склад пуст: заказ восстановим, повторная выдача идемпотентна',
    why: 'оплата прошла, кода нет — падать нельзя, а после пополнения выдать нужно ровно один',
    async run(env, c) {
      const id = oid('empty');
      await env.drain('A');
      await env.drain('B');

      await createOrder(env, id, 'KEY-CS2-PRIME');
      await webhook(env, paidEvent(id, 'pay', 1290));

      const stalled = await waitForStatus(env, id, ['out_of_stock'], 20000);
      c.equal(stalled.status, 'out_of_stock', 'статус заказа');
      c.equal(stalled.code, null, 'кода нет');
      c.equal(env.count('SELECT count(*) c FROM payments WHERE order_id = ?', id), 1, 'оплата зафиксирована');
      c.equal((await env.json(`${env.app}/api/health`)).status, 200, 'приложение живо, а не упало');

      // Пополняем склад и жмём «выдать повторно» двадцать раз подряд.
      await env.restock('A', { count: 1 });
      const before = await env.stock();

      const retries = await Promise.all(Array.from({ length: 20 }, () => retry(env, id)));
      c.equal(retries.filter((r) => r.status === 200).length, 20, 'повторов принято');

      const order = await waitForStatus(env, id, ['delivered'], 20000);
      c.ok(Boolean(order.code), 'код выдан после пополнения', order.code);
      c.equal(env.count('SELECT count(*) c FROM order_delivery WHERE order_id = ?', id), 1, 'фактов выдачи');
      c.equal(spent(before, await env.stock()), 1, 'израсходовано кодов на двадцать нажатий');

      // Возвращаем стенд в рабочее состояние для последующих сценариев.
      await env.restock('A', { count: 20 });
    },
  },

  {
    name: 'Промокод с лимитом 3 под сорока параллельными запросами',
    why: 'слот берётся условным UPDATE, поэтому лишних применений быть не может',
    async run(env, c) {
      const responses = await Promise.all(
        Array.from({ length: 40 }, () => env.json(`${env.app}/api/orders`, {
          method: 'POST',
          body: { order_id: oid('promo3'), sku: 'SUB-SPOTIFY-1M', promo_code: 'LIMIT3' },
        })),
      );

      c.equal(responses.filter((r) => r.status === 201).length, 3, 'заказов со скидкой создано');
      c.equal(responses.filter((r) => r.status === 409).length, 37, 'отказов «лимит исчерпан»');
      c.equal(env.count("SELECT used_count AS c FROM promocodes WHERE code = 'LIMIT3'"), 3,
        'счётчик использований промокода');
      c.equal(env.count("SELECT count(*) AS c FROM promo_uses WHERE code = 'LIMIT3'"), 3, 'броней в promo_uses');

      // Скидка 25% от 299 ₽ = 74,75 ₽. Считаем в копейках.
      const ok = responses.find((r) => r.status === 201).body;
      c.equal(ok.discount, 7475, 'скидка, копеек');
      c.equal(ok.amount_total, 22425, 'к оплате, копеек');
    },
  },

  {
    name: 'Промокод на одно применение: двадцать одновременных попыток',
    why: 'max_uses = 1 — самый жёсткий случай гонки',
    async run(env, c) {
      const responses = await Promise.all(
        Array.from({ length: 20 }, () => env.json(`${env.app}/api/orders`, {
          method: 'POST',
          body: { order_id: oid('once'), sku: 'SUB-DISCORD-1M', promo_code: 'ONCEONLY' },
        })),
      );

      c.equal(responses.filter((r) => r.status === 201).length, 1, 'заказов со скидкой создано');
      c.equal(env.count("SELECT used_count AS c FROM promocodes WHERE code = 'ONCEONLY'"), 1, 'использований');
      c.equal(env.count("SELECT count(*) AS c FROM orders WHERE promo_code = 'ONCEONLY'"), 1, 'заказов с этим кодом');
    },
  },

  {
    name: 'Сумму считает сервер, данным клиента не верим',
    why: 'подделанные price/discount/amount_total в теле запроса не должны ни на что влиять',
    async run(env, c) {
      const id = oid('spoof');
      const { body } = await env.json(`${env.app}/api/orders`, {
        method: 'POST',
        body: {
          order_id: id,
          sku: 'SUB-SPOTIFY-1M',
          price: 1,
          discount: 29899,
          amount_total: 1,
          promo_code: 'WELCOME10',
        },
      });

      // 299 ₽ минус 10% = 269,10 ₽.
      c.equal(body.amount_base, 29900, 'база из каталога, копеек');
      c.equal(body.discount, 2990, 'скидка посчитана сервером, копеек');
      c.equal(body.amount_total, 26910, 'итог посчитан сервером, копеек');

      const stored = env.row('SELECT amount_total, discount FROM orders WHERE id = ?', id);
      c.equal(stored.amount_total, 26910, 'в базе тоже серверная сумма');
    },
  },
];

const env = await boot();
try {
  const failed = await runScenarios('Состязательные сценарии выдачи', SCENARIOS, env);
  process.exitCode = failed ? 1 : 0;
} finally {
  await env.stop();
}
