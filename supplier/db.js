import '../src/preflight.js';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');

export const SUPPLIER_DB = process.env.SUPPLIER_DB_FILE || path.join(ROOT, 'var', 'supplier.db');
export const SUPPLIERS = ['A', 'B'];

let db = null;
let depth = 0;

export function getDb() {
  if (db) return db;
  fs.mkdirSync(path.dirname(SUPPLIER_DB), { recursive: true });
  db = new DatabaseSync(SUPPLIER_DB);
  db.exec('PRAGMA journal_mode = WAL');
  db.exec('PRAGMA synchronous = NORMAL');
  db.exec('PRAGMA busy_timeout = 10000');
  db.exec(fs.readFileSync(path.join(HERE, 'schema.sql'), 'utf8'));
  return db;
}

export function tx(fn) {
  const conn = getDb();
  if (depth > 0) return fn(conn);
  conn.exec('BEGIN IMMEDIATE');
  depth += 1;
  try {
    const out = fn(conn);
    conn.exec('COMMIT');
    return out;
  } catch (err) {
    try { conn.exec('ROLLBACK'); } catch { /* уже развалилась */ }
    throw err;
  } finally {
    depth -= 1;
  }
}

const cache = new Map();
const stmt = (sql) => {
  if (!cache.has(sql)) cache.set(sql, getDb().prepare(sql));
  return cache.get(sql);
};

export const one = (sql, ...p) => stmt(sql).get(...p) ?? null;
export const all = (sql, ...p) => stmt(sql).all(...p);
export const run = (sql, ...p) => Number(stmt(sql).run(...p).changes);
