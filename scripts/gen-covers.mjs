/**
 * Генератор обложек для карточек товара.
 *
 * Настоящих обложек к тестовому не прилагается, а тащить чужие арты в
 * репозиторий не хочется. Поэтому рисуем аккуратные плейсхолдеры: градиент
 * в цветах бренда + короткий шильдик. Запускается руками, результат лежит
 * в public/assets и коммитится.
 *
 *   node scripts/gen-covers.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const THEMES = {
  steam:   { label: 'STEAM',    kind: 'Пополнение', from: '#2a475e', to: '#0d1520', accent: '#8fc6ee' },
  cs2:     { label: 'CS2',      kind: 'Ключ',       from: '#3a2a12', to: '#14100a', accent: '#f0a92b' },
  gta5:    { label: 'GTA V',    kind: 'Ключ',       from: '#0f3d33', to: '#08211c', accent: '#5fd6ad' },
  eft:     { label: 'TARKOV',   kind: 'Ключ',       from: '#2f3327', to: '#12140f', accent: '#a8b58a' },
  discord: { label: 'NITRO',    kind: 'Подписка',   from: '#4a54d6', to: '#232a7a', accent: '#c3c7ff' },
  youtube: { label: 'PREMIUM',  kind: 'Подписка',   from: '#8c1414', to: '#3a0808', accent: '#ff6b6b' },
  spotify: { label: 'SPOTIFY',  kind: 'Подписка',   from: '#0f6b3a', to: '#062a17', accent: '#61e59a' },
  psn:     { label: 'PS STORE', kind: 'Гифт-карта', from: '#0f4fa8', to: '#07203f', accent: '#8ab8ff' },
  xbox:    { label: 'XBOX',     kind: 'Гифт-карта', from: '#12692f', to: '#062513', accent: '#78e08f' },
  roblox:  { label: 'ROBUX',    kind: 'Гифт-карта', from: '#2b3242', to: '#12151d', accent: '#d8dde8' },
};

const cover = (t) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 240" width="320" height="240" role="img" aria-label="${t.label}">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="${t.from}"/>
      <stop offset="1" stop-color="${t.to}"/>
    </linearGradient>
    <radialGradient id="glow" cx="0.78" cy="0.18" r="0.75">
      <stop offset="0" stop-color="${t.accent}" stop-opacity="0.32"/>
      <stop offset="1" stop-color="${t.accent}" stop-opacity="0"/>
    </radialGradient>
  </defs>
  <rect width="320" height="240" fill="url(#bg)"/>
  <rect width="320" height="240" fill="url(#glow)"/>
  <g stroke="${t.accent}" stroke-opacity="0.14" stroke-width="1">
    <path d="M-40 190 L140 10"/><path d="M10 240 L190 60"/><path d="M60 290 L240 110"/>
  </g>
  <text x="28" y="150" font-family="system-ui, -apple-system, Segoe UI, Roboto, sans-serif"
        font-size="34" font-weight="700" letter-spacing="1.5" fill="#ffffff">${t.label}</text>
  <g transform="translate(28 168)">
    <rect width="${28 + t.kind.length * 7.2}" height="24" rx="7" fill="#ffffff" fill-opacity="0.14"/>
    <text x="14" y="16" font-family="system-ui, -apple-system, Segoe UI, Roboto, sans-serif"
          font-size="12" font-weight="600" fill="${t.accent}">${t.kind}</text>
  </g>
</svg>
`;

const outDir = path.join(ROOT, 'public', 'assets');
fs.mkdirSync(outDir, { recursive: true });

for (const [name, theme] of Object.entries(THEMES)) {
  fs.writeFileSync(path.join(outDir, `${name}.svg`), cover(theme));
}

// Сверяемся с каталогом: если товар ссылается на несуществующую обложку,
// лучше узнать об этом сейчас, а не по битой картинке на витрине.
const { products } = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'catalog.json'), 'utf8'));
const missing = [...new Set(products.map((p) => p.image))].filter(
  (img) => !fs.existsSync(path.join(ROOT, 'public', img)),
);

console.log(`[covers] сгенерировано: ${Object.keys(THEMES).length}`);
if (missing.length) {
  console.error(`[covers] нет обложек для: ${missing.join(', ')}`);
  process.exitCode = 1;
}
