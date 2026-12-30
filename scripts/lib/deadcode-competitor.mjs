// **The competitor is handed a program, and a crash is not silence.**
//
// Preact ships only `jsconfig.json`; `ts-prune -p tsconfig.json` then exits before printing a finding, and an empty
// parse used to look like a competitor that found nothing — CI's gate caught the row at `competitorTotal 0`. These two
// helpers make a checkout without a `tsconfig.json` measurable with a temporary config of the package's own sources,
// and refuse to record a finding count for a competitor that exited non-zero.
//
// **PMD's text report is the Java competitor's only output**, and it is read line by line rather than from a count:
// `path:line:\tUnusedPrivateMethod:\tAvoid unused private methods such as 'name(args)'.` The name is what locates
// the claim in the same coordinates the oracle and this product use, so it is parsed here where a unit test can pin
// every shape the message takes (overloads, varargs, generics).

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

/**
 * The name PMD reports for an unused private method, out of its own message.
 *
 * Shapes seen in PMD 7's `UnusedPrivateMethod` message: `such as 'add(int, int)'`, `such as 'convertField(DateTimeField,
 * HashMap<Object, Object>)'` (a generic parameter), and a bare name when the rule has no signature. The contract is the
 * identifier before the first `(` or the closing quote.
 */
export function pmdFindingName(message) {
  const quoted = /such as '([^']+)'/.exec(message);
  if (quoted === null) return undefined;
  const signature = quoted[1];
  const paren = signature.indexOf('(');
  return (paren === -1 ? signature : signature.slice(0, paren)).trim();
}

/**
 * Parse PMD's text report into `{ file, line, name }` findings.
 *
 * **Split on the tabs PMD writes, not on a pattern over the whole line.** The message itself can hold parentheses,
 * commas and angle brackets (`HashMap<Object, Object>`), and a regex that parsed the signature would drop or mangle
 * exactly the overloaded methods this measurement is about.
 */
export function parsePmdFindings(output) {
  const findings = [];
  for (const raw of output.split('\n')) {
    const line = raw.trimEnd();
    if (line.length === 0) continue;
    const parts = line.split('\t');
    if (parts.length < 3) continue;
    // **Both `path:line:` and `Rule:` end in a colon** — PMD's text renderer prints the separator twice, once after
    // the location and once after the rule name. Stripping it is the contract, not a guess: without it the rule read
    // `UnusedPrivateMethod:` matched nothing and a run with two violations was recorded as zero findings.
    const rule = parts[1].trim().replace(/:$/, '');
    if (rule !== 'UnusedPrivateMethod') continue;
    const location = /^(.*):(\d+)$/.exec(parts[0].trim().replace(/:$/, ''));
    if (location === null) continue;
    const name = pmdFindingName(parts.slice(2).join('\t'));
    if (name === undefined || name.length === 0) continue;
    findings.push({
      file: location[1],
      line: Number(location[2]),
      name,
    });
  }
  return findings;
}

/** SGR colour codes PMD emits when it decides its output is a terminal; stripped before reading the banner. */
const ANSI_SGR = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, 'g');

/**
 * PMD's version, out of its version banner (`PMD 7.7.0 (...)`) — the artwork around it is not a version.
 */
export function pmdVersion(banner) {
  const match = /PMD\s+(\d+\.\d+\.\d+)/.exec(banner.replace(ANSI_SGR, ''));
  return match === null ? '' : match[1];
}

/**
 * Parse detekt's plain-text report into `{ file, line, name }` findings for `UnusedPrivateMember`.
 *
 * **The line is `UnusedPrivateMember - [name] at <path>:line:column - Signature=...`.** The bracket carries the
 * function's simple name and the location is the absolute path `--base-path` leaves untouched in the text report, so
 * the caller files it in the checkout's coordinates. Every other rule is ignored: the config enables only this one,
 * and an unrelated rule that appeared anyway is not this question's answer.
 */
export function parseDetektFindings(output) {
  const findings = [];
  for (const raw of output.split('\n')) {
    const line = raw.trimEnd();
    const match = /^UnusedPrivateMember\s+-\s+\[([^\]]+)\]\s+at\s+(.+):(\d+):(\d+)\s+-\s/.exec(
      line,
    );
    if (match === null) continue;
    const name = match[1].trim();
    if (name.length === 0) continue;
    findings.push({ file: match[2], line: Number(match[3]), name });
  }
  return findings;
}

/**
 * detekt's version out of its `--version` output (`1.23.8`), with any SGR colour codes stripped.
 */
export function detektVersion(banner) {
  const match = /\b(\d+\.\d+\.\d+)\b/.exec(banner.replace(ANSI_SGR, ''));
  return match === null ? '' : match[1];
}

/**
 * Parse CodeNarc's text report (`-report=text`) into `{ file, line, name }` findings for `UnusedPrivateMethod`.
 *
 * **CodeNarc groups by file and then indents one `Violation:` line per claim**, and its path is relative to the
 * `-basedir` it was handed. The message is `The method NAME is not used within FILE.groovy`; the name is read out of
 * the message because the `Src=[…]` preview is truncated at the first line and a multi-line signature carries only
 * part of itself there. `File:` lines reset the current file for every claim that follows them.
 */
export function parseCodeNarcFindings(output) {
  const findings = [];
  let file = null;
  for (const raw of output.split('\n')) {
    const line = raw.trimEnd();
    const fileMatch = /^File:\s+(.+)$/.exec(line);
    if (fileMatch !== null) {
      file = fileMatch[1].trim();
      continue;
    }
    const match =
      /^\s*Violation:\s+Rule=(\w+)\s+P=\d+\s+Line=(\d+)\s+Msg=\[The method (\w+) is not used\b/.exec(
        line,
      );
    if (match === null || file === null || match[1] !== 'UnusedPrivateMethod') continue;
    findings.push({ file, line: Number(match[2]), name: match[3] });
  }
  return findings;
}

/**
 * CodeNarc's version out of its report footer (`[CodeNarc (https://codenarc.org) v3.6.0]`), with SGR codes stripped.
 */
export function codeNarcVersion(banner) {
  const match = /CodeNarc\s+\(https:\/\/codenarc\.org\)\s+v(\d+\.\d+\.\d+)/.exec(
    banner.replace(ANSI_SGR, ''),
  );
  return match === null ? '' : match[1];
}

/**
 * The JSON array in SwiftLint's `--reporter json` output, when warnings printed around it are also present.
 *
 * **SwiftLint exits 2 when it reports findings**, and the runner hands back stdout and stderr concatenated on that
 * path: the report is stdout, but a warning on stderr can follow it. A bracket count that respects JSON strings
 * finds the end of the array without trusting the last `]` in the stream.
 */
function swiftLintJsonArray(output) {
  const start = output.indexOf('[');
  if (start < 0) return undefined;
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let index = start; index < output.length; index += 1) {
    const character = output[index];
    if (inString) {
      if (escaped) escaped = false;
      else if (character === '\\') escaped = true;
      else if (character === '"') inString = false;
      continue;
    }
    if (character === '"') inString = true;
    else if (character === '[') depth += 1;
    else if (character === ']') {
      depth -= 1;
      if (depth === 0) return output.slice(start, index + 1);
    }
  }
  return undefined;
}

/**
 * Parse SwiftLint's `analyze --reporter json` output into locations for the `unused_declaration` rule.
 *
 * **A location is not yet a name.** SwiftLint reports `{file, line, character, rule_id, reason}` and no symbol: the
 * `character` is the column of the declaration's name token, so the caller reads the name from the source line it
 * points at with {@link swiftLintDeclarationName}. Every other rule is ignored — the config enables only this one,
 * and an unrelated rule that appeared anyway is not this question's answer.
 */
export function parseSwiftLintFindings(output) {
  const slice = swiftLintJsonArray(output);
  if (slice === undefined) return [];
  let parsed;
  try {
    parsed = JSON.parse(slice);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  const findings = [];
  for (const item of parsed) {
    if (item === null || typeof item !== 'object') continue;
    if (item.rule_id !== 'unused_declaration') continue;
    if (typeof item.file !== 'string' || typeof item.line !== 'number') continue;
    if (typeof item.character !== 'number') continue;
    findings.push({ file: item.file, line: item.line, character: item.character });
  }
  return findings;
}

/**
 * The declaration's name at the column SwiftLint points at: the identifier or operator token that starts there.
 *
 * Shapes seen in the rule's output: `static func == (lhs: …)`, `internal func withLockVoid(…)`, `private var lastBlockRemainder = 0`
 * — the `character` is the name's first byte, so the declaration keyword before it is skipped and the token from that
 * column is the name.
 */
export function swiftLintDeclarationName(sourceLine, character) {
  const rest = sourceLine.slice(Math.max(0, character - 1));
  const match = /^([A-Za-z_][A-Za-z0-9_]*|==|!=|<=|>=|&&|\|\||[+\-*/%<>=!~&|^.]+)/.exec(rest);
  return match === null ? undefined : match[1];
}

/** SwiftLint's version out of `swiftlint version` (`0.65.1`), with any SGR colour codes stripped. */
export function swiftLintVersion(banner) {
  const match = /\b(\d+\.\d+\.\d+)\b/.exec(banner.replace(ANSI_SGR, ''));
  return match === null ? '' : match[1];
}

/**
 * The compiler log SwiftLint reads for one Swift checkout.
 *
 * **One log per corpus.** `swiftlint analyze --compiler-log-path` indexes the module compiled in the log it is handed,
 * so a measurement of two checkouts cannot share a single `SWIFT_BUILD_LOG`: run against the wrong log every
 * declaration in the other package looks unused. The keyed variable `SWIFT_BUILD_LOG_<OWNER>_<NAME>` (every
 * non-alphanumeric folded to `_`) selects the log for its own repository, the unkeyed name still answers a one-repo
 * run, and a checkout with neither falls back to the log beside it.
 */
export function swiftBuildLog(repoName, env = process.env, fallback = 'build.log') {
  const key = `SWIFT_BUILD_LOG_${repoName.replace(/[^A-Za-z0-9]/g, '_').toUpperCase()}`;
  return env[key] ?? env.SWIFT_BUILD_LOG ?? fallback;
}
