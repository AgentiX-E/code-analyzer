// **The competitor is handed a program, and a crash is not silence.**
//
// Preact ships only `jsconfig.json`; `ts-prune -p tsconfig.json` then exits before printing a finding, and an empty
// parse used to look like a competitor that found nothing — CI's gate caught the row at `competitorTotal 0`. These two
// helpers make a checkout without a `tsconfig.json` measurable with a temporary config of the package's own sources,
// and refuse to record a finding count for a competitor that exited non-zero.

import { existsSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

/** The file written beside a checkout whose root has no `tsconfig.json`; removed by the caller after the run. */
const TEMPORARY = '.code-analyzer-dead-code.tsconfig.json';

/**
 * The `-p` value to hand `ts-prune`, and the temporary file to remove afterwards when one was written.
 */
export function competitorConfig(repoPath, pkg, language) {
  if (existsSync(resolve(repoPath, 'tsconfig.json'))) {
    return { configFile: 'tsconfig.json', temporary: undefined };
  }
  const temporary = resolve(repoPath, TEMPORARY);
  const extensions =
    language === 'javascript' ? ['js', 'jsx', 'mjs', 'cjs'] : ['ts', 'tsx', 'mts', 'cts'];
  writeFileSync(
    temporary,
    JSON.stringify({
      compilerOptions: {
        allowJs: true,
        checkJs: false,
        target: 'es2020',
        module: 'esnext',
        moduleResolution: 'node',
        noEmit: true,
        jsx: 'preserve',
      },
      include: extensions.map((extension) => `${pkg}/**/*.${extension}`),
    }),
  );
  return { configFile: TEMPORARY, temporary };
}

/**
 * Refuse to treat a competitor that exited non-zero as a competitor that found nothing.
 *
 * **`vulture` exits 3 when it finds unused code** — its findings on stdout are the normal result, not a crash. Only an
 * exit code outside `allowedExitCodes` means the tool did not complete.
 */
export function assertCompetitorRan(name, raw, allowedExitCodes = []) {
  const crashed = /<exit (\d+)>/.exec(raw);
  if (crashed !== null && !allowedExitCodes.includes(Number(crashed[1]))) {
    throw new Error(
      `${name} did not complete (${crashed[0]}): ${raw.replace(/\s+/g, ' ').slice(0, 400)}`,
    );
  }
}
