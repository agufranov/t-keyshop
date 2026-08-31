/**
 * Проверка окружения до первого импорта node:sqlite.
 *
 * На старой ноде импорт свалится модульной ошибкой, по которой непонятно,
 * что делать. Лучше сказать прямо. Импортируется первой строкой в точках
 * входа — статические импорты ESM выполняются в порядке объявления.
 */

const MIN = [22, 13, 0];
const current = process.versions.node.split('.').map(Number);

const older = MIN.some((part, i) => {
  if (current[i] === part) return false;
  return current[i] < part;
});

if (older) {
  process.stderr.write(
    `\nkeyshop: нужна Node.js ${MIN.join('.')} или новее, а сейчас ${process.versions.node}.\n` +
    'Проект использует встроенный node:sqlite и не тянет зависимостей;\n' +
    'без этой версии модуль либо отсутствует, либо требует флага.\n\n',
  );
  process.exit(1);
}
