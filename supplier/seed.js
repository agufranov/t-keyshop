import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getDb, tx, run, one, all, SUPPLIERS, SUPPLIER_DB } from './db.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// Пул из задания делим между двумя поставщиками: у резервного B свой склад,
// иначе fallback ничего бы не значил.
const SPLIT = { A: 30, B: 20 };

const num = (v, d) => (v === undefined || v === '' ? d : Number(v));

function seed({ reset = false } = {}) {
  getDb();
  const { keys } = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'keys.json'), 'utf8'));

  tx(() => {
    if (reset) {
      run('DELETE FROM issued');
      run('DELETE FROM stock');
    }

    let offset = 0;
    for (const supplier of SUPPLIERS) {
      for (const code of keys.slice(offset, offset + SPLIT[supplier])) {
        run(
          'INSERT INTO stock (supplier, code) VALUES (?, ?) ON CONFLICT (supplier, code) DO NOTHING',
          supplier, code,
        );
      }
      offset += SPLIT[supplier];

      run(
        `INSERT INTO settings (supplier, fail_rate, timeout_rate, delay_ms)
         VALUES (?, ?, ?, ?)
         ON CONFLICT (supplier) DO NOTHING`,
        supplier,
        num(process.env[`SUPPLIER_${supplier}_FAIL_RATE`], 0),
        num(process.env[`SUPPLIER_${supplier}_TIMEOUT_RATE`], 0),
        num(process.env[`SUPPLIER_${supplier}_DELAY_MS`], 0),
      );
    }
  });

  for (const row of all(
    `SELECT supplier,
            sum(status = 'free') AS free,
            count(*)             AS total
       FROM stock GROUP BY supplier ORDER BY supplier`,
  )) {
    console.log(`[supplier] ${row.supplier}: свободно ${row.free} из ${row.total}`);
  }
  console.log(`[supplier] выданных запросов в реестре: ${one('SELECT count(*) c FROM issued').c}`);
  console.log(`[supplier] база: ${SUPPLIER_DB}`);
}

seed({ reset: process.argv.includes('--reset') });
