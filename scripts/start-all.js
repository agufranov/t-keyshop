import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Поднимает оба сервиса одной командой: заглушку поставщика и приложение.
 * В бою это были бы два отдельных деплоя, но для локального запуска по
 * README проще, когда `npm start` делает всё сам.
 */

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const services = [
  { name: 'supplier', script: 'supplier/server.js' },
  { name: 'app', script: 'src/cluster.js' },
];

let shuttingDown = false;

const children = services.map(({ name, script }) => {
  const child = spawn(process.execPath, [script], { cwd: ROOT, env: process.env, stdio: 'inherit' });

  child.on('exit', (code, signal) => {
    if (shuttingDown) return;
    console.error(`[start-all] ${name} остановился (code=${code} signal=${signal}), гасим остальное`);
    shutdown(code ?? 1);
  });

  return child;
});

function shutdown(exitCode = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  for (const child of children) child.kill('SIGTERM');
  setTimeout(() => process.exit(exitCode), 2000).unref();
}

process.on('SIGINT', () => shutdown(0));
process.on('SIGTERM', () => shutdown(0));
