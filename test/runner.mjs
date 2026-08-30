// Крошечный раннер сценариев. Внешний фреймворк сюда не тянем: зависимостей
// в проекте нет, а всё, что нужно — это «выполни, сравни, покажи».

const GREEN = '\x1b[32m';
const RED = '\x1b[31m';
const DIM = '\x1b[2m';
const BOLD = '\x1b[1m';
const OFF = '\x1b[0m';

export class Checks {
  constructor() { this.failures = []; }

  equal(actual, expected, what) {
    const ok = actual === expected;
    if (!ok) this.failures.push(`${what}: ожидалось ${expected}, получено ${actual}`);
    console.log(`   ${ok ? GREEN + '✓' : RED + '✗'}${OFF} ${what} ${DIM}= ${actual}${OFF}`);
    return ok;
  }

  ok(condition, what, detail = '') {
    if (!condition) this.failures.push(`${what}${detail ? ` (${detail})` : ''}`);
    console.log(`   ${condition ? GREEN + '✓' : RED + '✗'}${OFF} ${what}${detail ? ` ${DIM}${detail}${OFF}` : ''}`);
    return condition;
  }
}

export async function runScenarios(title, scenarios, env) {
  console.log(`\n${BOLD}${title}${OFF}`);
  if (env?.workers > 1) console.log(`${DIM}процессов приложения: ${env.workers}${OFF}`);

  let failed = 0;
  for (const [index, scenario] of scenarios.entries()) {
    console.log(`\n${BOLD}${index + 1}. ${scenario.name}${OFF}`);
    if (scenario.why) console.log(`   ${DIM}${scenario.why}${OFF}`);

    const checks = new Checks();
    const startedAt = Date.now();
    try {
      await scenario.run(env, checks);
    } catch (err) {
      checks.failures.push(`сценарий упал: ${err.message}`);
      console.log(`   ${RED}✗${OFF} сценарий упал: ${err.message}`);
    }

    if (checks.failures.length) {
      failed += 1;
      console.log(`   ${RED}ПРОВАЛ${OFF} ${DIM}(${Date.now() - startedAt} мс)${OFF}`);
      for (const failure of checks.failures) console.log(`     ${RED}·${OFF} ${failure}`);
    } else {
      console.log(`   ${GREEN}ОК${OFF} ${DIM}(${Date.now() - startedAt} мс)${OFF}`);
    }
  }

  console.log(
    `\n${BOLD}Итог:${OFF} ${scenarios.length - failed} из ${scenarios.length} сценариев прошли` +
    (failed ? ` ${RED}(провалов: ${failed})${OFF}` : ` ${GREEN}✓${OFF}`),
  );
  return failed;
}
