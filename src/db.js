import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { ROOT, config } from './config.js';

let db = null;
let txDepth = 0;

export function getDb() {
  if (db) return db;

  fs.mkdirSync(path.dirname(config.dbFile), { recursive: true });
  db = new DatabaseSync(config.dbFile);

  // WAL — чтобы читатели не блокировали писателя. Писатель в SQLite всё равно
  // один, и это ровно та сериализация, на которую мы опираемся.
  db.exec('PRAGMA journal_mode = WAL');
  db.exec('PRAGMA synchronous = NORMAL');
  db.exec('PRAGMA foreign_keys = ON');
  // Если писатель занят другим процессом — ждём, а не падаем с SQLITE_BUSY.
  db.exec('PRAGMA busy_timeout = 10000');

  db.exec(fs.readFileSync(path.join(ROOT, 'src', 'schema.sql'), 'utf8'));
  return db;
}

/**
 * Транзакция на запись.
 *
 * BEGIN IMMEDIATE, а не BEGIN: блокировку писателя берём сразу. Иначе
 * транзакция, начавшаяся с чтения, попыталась бы повысить блокировку при
 * первой записи и могла получить SQLITE_BUSY, который busy_timeout не лечит.
 */
export function tx(fn) {
  const conn = getDb();
  if (txDepth > 0) return fn(conn);

  conn.exec('BEGIN IMMEDIATE');
  txDepth += 1;
  try {
    const result = fn(conn);
    conn.exec('COMMIT');
    return result;
  } catch (err) {
    try { conn.exec('ROLLBACK'); } catch { /* транзакция уже развалилась */ }
    throw err;
  } finally {
    txDepth -= 1;
  }
}

const cache = new Map();

/** Подготовленные выражения кэшируем: они переиспользуются на горячем пути. */
export function stmt(sql) {
  let prepared = cache.get(sql);
  if (!prepared) {
    prepared = getDb().prepare(sql);
    cache.set(sql, prepared);
  }
  return prepared;
}

export const one = (sql, ...params) => stmt(sql).get(...params) ?? null;
export const all = (sql, ...params) => stmt(sql).all(...params);

/** Возвращает число реально изменённых строк — на нём строятся все CAS-переходы. */
export const run = (sql, ...params) => Number(stmt(sql).run(...params).changes);

export function closeDb() {
  if (!db) return;
  cache.clear();
  db.close();
  db = null;
}
