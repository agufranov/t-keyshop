-- Схема магазина. Все денежные суммы — целые копейки (минорные единицы),
-- чтобы не ловить сюрпризы плавающей точки на скидках.
--
-- Ключевая идея: однократность выдачи держится не на аккуратности кода,
-- а на ограничениях самой БД. Каждое из них ловит задвоение независимо:
--   payments.order_id       PRIMARY KEY  — один факт оплаты на заказ
--   webhook_events.event_id PRIMARY KEY  — повтор вебхука не делает ничего
--   order_delivery.order_id PRIMARY KEY  — один код на заказ
--   order_delivery.code     UNIQUE       — один заказ на код
--   promocodes CHECK(used_count <= max_uses) — лимит промокода

CREATE TABLE IF NOT EXISTS products (
  sku        TEXT PRIMARY KEY,
  name       TEXT    NOT NULL,
  type       TEXT    NOT NULL,
  price      INTEGER NOT NULL,
  old_price  INTEGER,
  currency   TEXT    NOT NULL DEFAULT 'RUB',
  image      TEXT,
  sort       INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS orders (
  id            TEXT PRIMARY KEY,
  sku           TEXT    NOT NULL REFERENCES products(sku),
  status        TEXT    NOT NULL,
  amount_base   INTEGER NOT NULL,
  discount      INTEGER NOT NULL DEFAULT 0,
  amount_total  INTEGER NOT NULL,
  currency      TEXT    NOT NULL,
  promo_code    TEXT,
  supplier      TEXT,
  flags         TEXT    NOT NULL DEFAULT '[]',
  created_at    INTEGER NOT NULL,
  updated_at    INTEGER NOT NULL,
  CHECK (status IN (
    'created', 'paid', 'delivering', 'delivered',
    'payment_failed', 'out_of_stock', 'delivery_failed', 'expired'
  )),
  CHECK (amount_total >= 0 AND discount >= 0)
);
CREATE INDEX IF NOT EXISTS idx_orders_status ON orders (status, updated_at);

-- Один факт оплаты на заказ. Пятьдесят параллельных вебхуков с разными
-- event_id упрутся в этот PRIMARY KEY: вставка удастся ровно одному.
CREATE TABLE IF NOT EXISTS payments (
  order_id TEXT    PRIMARY KEY REFERENCES orders (id),
  event_id TEXT    NOT NULL,
  amount   INTEGER NOT NULL,
  currency TEXT    NOT NULL,
  paid_at  INTEGER NOT NULL
);

-- Журнал доставки вебхуков. Пишем событие до всякой бизнес-логики:
-- вебхук, пришедший раньше заказа, остаётся в состоянии pending
-- и будет применён, как только заказ появится.
CREATE TABLE IF NOT EXISTS webhook_events (
  event_id     TEXT PRIMARY KEY,
  order_id     TEXT NOT NULL,
  status       TEXT NOT NULL,
  amount       INTEGER,
  currency     TEXT,
  payload      TEXT NOT NULL,
  state        TEXT NOT NULL DEFAULT 'pending',
  result       TEXT,
  received_at  INTEGER NOT NULL,
  processed_at INTEGER,
  CHECK (state IN ('pending', 'applied'))
);
CREATE INDEX IF NOT EXISTS idx_events_pending ON webhook_events (state, received_at);
CREATE INDEX IF NOT EXISTS idx_events_order ON webhook_events (order_id);

-- Выданный код. order_id PRIMARY KEY не даст выдать два кода в один заказ,
-- code UNIQUE не даст одному коду уйти в два заказа.
CREATE TABLE IF NOT EXISTS order_delivery (
  order_id     TEXT PRIMARY KEY REFERENCES orders (id),
  code         TEXT NOT NULL UNIQUE,
  supplier     TEXT NOT NULL,
  request_id   TEXT NOT NULL,
  delivered_at INTEGER NOT NULL
);

-- Очередь выдачи. Задача берётся условным UPDATE (compare-and-swap),
-- поэтому её захватывает ровно один воркер, даже если процессов несколько.
CREATE TABLE IF NOT EXISTS delivery_jobs (
  order_id    TEXT PRIMARY KEY REFERENCES orders (id),
  status      TEXT    NOT NULL DEFAULT 'pending',
  attempts    INTEGER NOT NULL DEFAULT 0,
  next_run_at INTEGER NOT NULL,
  lease_until INTEGER,
  last_error  TEXT,
  updated_at  INTEGER NOT NULL,
  CHECK (status IN ('pending', 'running', 'done', 'failed'))
);
CREATE INDEX IF NOT EXISTS idx_jobs_runnable ON delivery_jobs (status, next_run_at);

CREATE TABLE IF NOT EXISTS promocodes (
  code       TEXT PRIMARY KEY,
  type       TEXT    NOT NULL,
  value      INTEGER NOT NULL,
  currency   TEXT,
  max_uses   INTEGER NOT NULL,
  used_count INTEGER NOT NULL DEFAULT 0,
  CHECK (type IN ('percent', 'amount')),
  CHECK (used_count >= 0 AND used_count <= max_uses)
);

-- Бронь промокода за заказом. PRIMARY KEY по order_id гарантирует,
-- что повторное создание того же заказа не съест второй слот лимита.
CREATE TABLE IF NOT EXISTS promo_uses (
  order_id    TEXT PRIMARY KEY REFERENCES orders (id),
  code        TEXT    NOT NULL REFERENCES promocodes (code),
  discount    INTEGER NOT NULL,
  reserved_at INTEGER NOT NULL,
  released_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_promo_uses_code ON promo_uses (code);
