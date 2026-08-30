-- Хранилище заглушки поставщика. Это имитация внешней системы, поэтому
-- живёт отдельно от базы магазина и ничего про заказы не знает.

CREATE TABLE IF NOT EXISTS stock (
  id        INTEGER PRIMARY KEY AUTOINCREMENT,
  supplier  TEXT NOT NULL,
  code      TEXT NOT NULL,
  status    TEXT NOT NULL DEFAULT 'free',
  issued_to TEXT,
  UNIQUE (supplier, code),
  CHECK (status IN ('free', 'used'))
);
CREATE INDEX IF NOT EXISTS idx_stock_free ON stock (supplier, status, id);

-- Реестр выданных запросов.
--
-- Ключевое требование контракта: на повтор с тем же request_id поставщик
-- обязан вернуть ТОТ ЖЕ код. Именно поэтому таймаут ≠ отказ — поставщик мог
-- успеть списать код со склада, а ответ не дошёл.
CREATE TABLE IF NOT EXISTS issued (
  supplier   TEXT    NOT NULL,
  request_id TEXT    NOT NULL,
  code       TEXT    NOT NULL,
  sku        TEXT,
  order_id   TEXT,
  issued_at  INTEGER NOT NULL,
  PRIMARY KEY (supplier, request_id)
);

-- Профиль сбоев. Настраиваемый, чтобы сценарии этапа 3 воспроизводились,
-- а не ловились удачей.
CREATE TABLE IF NOT EXISTS settings (
  supplier     TEXT    PRIMARY KEY,
  fail_rate    REAL    NOT NULL DEFAULT 0,
  timeout_rate REAL    NOT NULL DEFAULT 0,
  delay_ms     INTEGER NOT NULL DEFAULT 0,
  force_mode   TEXT
);
