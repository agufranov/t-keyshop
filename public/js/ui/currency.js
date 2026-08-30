// Переключатель валют в блоке пополнения Steam.
// По заданию это только отображение: пересчёт суммы делать не нужно,
// рассинхрон ₽/$ на макете — заглушка и правится тоже не должен.

export function initCurrencySwitch(root) {
  root.addEventListener('click', (e) => {
    const button = e.target.closest('[data-currency]');
    if (!button || button.getAttribute('aria-pressed') === 'true') return;
    for (const el of root.children) el.setAttribute('aria-pressed', String(el === button));
  });
}
