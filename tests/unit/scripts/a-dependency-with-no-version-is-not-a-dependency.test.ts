// code-analyzer — an install that names no version is not an install, and the rule is ours rather than the scanner's
//
// `PinnedDependencies` reported 18 findings on 2026-11-14. Three groups came out of reading them, and only the first is
// a defect this repository could fix:
//
//   1. **Nothing was named at all**: a Dockerfile `FROM` on a moving tag, `pip install pyarrow`, `npm install -g
//      @augmentcode/auggie`, and two `curl | bash`. Fixed here - a digest for the base image, `==` for pip, `@x.y.z`
//      for npm, a commit sha for the one installer that has a repository.
//   2. **A version was named and the scanner does not read it.** `checks/raw/shell_download_validate.go` treats an npm
//      install as pinned only when it is `npm ci` or a git URL carrying a 40-character sha, and a pip install as pinned
//      only with `--require-hashes` or a wheel: `pkg@1.2.3` and `pkg==1.2.3` are both read as unpinned. Ten findings
//      sit here, and no rewrite of the command changes the verdict.
//   3. **The scanner cannot express the shape**: four `FROM base AS <stage>` lines inherit a stage, which the detector
//      scores by name lookup rather than by resolving what the stage was built from - those cleared when the base image
//      got its digest. The two remaining shapes now have repository-owned pins: an npm lockfile for the VS Code
//      production tree, and a versioned cubic archive with a checked SHA-256 digest.
//
// **So this file asserts the rule the repository can hold itself to, which is the stricter one**: a version, a digest,
// a commit sha, or a named entry in one of the tables below that says why there is none. The tables are the whole point
// - an exclusion with a reason is a decision, and an exclusion nobody wrote down is the thing this file exists to
// prevent. The failures read `docker build` and `pip`-own reasons rather than scanner vocabulary, because the next
// person to hit one will be editing a workflow, not reading a SARIF file.

import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

const DOCKERFILE = 'Dockerfile';

/**
 * **A `curl | bash` is only pinned when the URL carries a commit sha.** `raw.githubusercontent.com/<owner>/<repo>/<sha>/`
 * satisfies that and needs no entry here. Everything else is a vendor script with no revision to name, and each one is
 * listed with the reason it is still run.
 */
const DOWNLOAD_THEN_RUN_ALLOWED: ReadonlyArray<{ readonly match: string; readonly why: string }> = [
  {
    match: 'deb.nodesource.com/setup_22.x',
    why: 'NodeSource publishes one script per major version and no revisioned URL; the apt package it installs is versioned',
  },
];

interface Occurrence {
  readonly path: string;
  readonly line: number;
  readonly text: string;
}

/** Every file under `dir` whose name ends with one of `suffixes`, in a stable order. */
function walk(dir: string, suffixes: readonly string[], found: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) =>
    a.name.localeCompare(b.name),
  )) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      walk(path, suffixes, found);
      continue;
    }
    if (suffixes.some((suffix) => entry.name.endsWith(suffix))) found.push(path);
  }
  return found;
}

function linesOf(path: string): Occurrence[] {
  return readFileSync(path, 'utf8')
    .split('\n')
    .map((text, index) => ({ path, line: index + 1, text }))
    .filter((entry) => !entry.text.trimStart().startsWith('#'));
}

/** The package arguments of a command, with quotes and the failure path removed. */
function packagesOf(rest: string): string[] {
  // `||` and everything after it is the failure path, not an argument - and it is cut first, because splitting on
  // whitespace first would leave `echo "not installable ..."` looking like eleven packages.
  const head = rest.split('||')[0] ?? '';
  return head
    .split(/\s+/)
    .map((token) => token.replace(/^["']|["']$/g, ''))
    .filter((token) => token !== '' && !token.startsWith('-'));
}

/**
 * **Whether a `curl | bash` line downloads from a URL that names a commit.**
 *
 * The first version of this was one regex over the whole command line, and a regex over a command line cannot tell a
 * host from a path segment: `https://evil.example/raw.githubusercontent.com/o/r/<sha>/x.sh` contains the real host's
 * name and is served by a name this repository does not control. `URL` parses the authority, so `hostname` is the host
 * and nothing else - including for the userinfo form, where the raw host sits *before* the `@` and the authority after
 * it is the one that answers. The pathname then has to be `/owner/repo/<sha>/...`: a branch is a name somebody moves.
 */
function downloadIsPinnedToACommit(text: string): boolean {
  for (const token of text.split(/[\s"'`()|;]+/)) {
    if (!token.startsWith('https://')) continue;
    let url: URL;
    try {
      url = new URL(token);
    } catch {
      continue;
    }
    if (url.hostname !== 'raw.githubusercontent.com') continue;
    if (/^[0-9a-f]{40}$/.test(url.pathname.split('/')[3] ?? '')) return true;
  }
  return false;
}

const INSTALLS = [...walk('.github/workflows', ['.yml', '.yaml']), ...walk('scripts', ['.sh'])];

/**
 * **A requirements file is a pin only when it pins every requirement by hash**, and `-r` is not an exemption.
 *
 * The first version of the pip case read every argument for `==` and would have accepted `pip install -r
 * requirements.txt` as unpinned - which is correct, because the file is where the versions live. **The rule that makes
 * the file an answer is CodeQL's own**: `--require-hashes` refuses to install anything whose artifact hash is not
 * listed, so a file that names a version and no hash is a pin the scanner still reads as floating. So this reads the
 * file and asks for both, and a workflow that installs from a file it does not carry fails here rather than at the
 * install.
 */
function requirementsProblems(reference: string): string[] {
  const problems: string[] = [];
  if (!existsSync(reference))
    return [`${reference}: named by an install, but no such file in the tree`];
  const logical = readFileSync(reference, 'utf8')
    .replace(/\\\n/g, ' ')
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '' && !line.startsWith('#'));
  if (logical.length === 0) problems.push(`${reference}: carries no requirement`);
  for (const line of logical) {
    if (!/==/.test(line))
      problems.push(`${reference}: "${line.slice(0, 40)}" names no exact version`);
    if (!line.includes('--hash=sha256:'))
      problems.push(`${reference}: "${line.slice(0, 40)}" names no hash`);
  }
  return problems;
}

describe('every dependency this repository installs names what it installs', () => {
  it('pins every globally installed npm package to a version', () => {
    const unpinned: string[] = [];

    for (const path of INSTALLS) {
      for (const entry of linesOf(path)) {
        const install = /npm install ((?:-\S+ )*)-g (.+)$/.exec(entry.text);
        if (install === null) continue;
        for (const name of packagesOf(install[2] ?? '')) {
          // `@scope/name@1.2.3` - the version is the last `@`, which is why a scoped name is not the test.
          if (!/@\d+\.\d+\.\d+/.test(name)) unpinned.push(`${path}:${entry.line} ${name}`);
        }
      }
    }

    expect(
      unpinned,
      'a global install with no version moves the tool under the measurement',
    ).toEqual([]);
  });

  it('pins every pip package to an exact version', () => {
    const unpinned: string[] = [];

    for (const path of INSTALLS) {
      for (const entry of linesOf(path)) {
        const install = /(?:python3? -m )?pip3? install (.+)$/.exec(entry.text);
        if (install === null) continue;
        // **The file an install reads from is not a package**, and its contents are the pins - so it is checked as a
        // file and removed from the argument list rather than skipped.
        const fromFile = /(?:^|\s)(?:-r|--requirement)\s+(\S+)/.exec(install[1] ?? '');
        const reference = fromFile?.[1];
        if (reference !== undefined) {
          unpinned.push(...requirementsProblems(reference));
        }
        for (const name of packagesOf(install[1] ?? '')) {
          if (name === reference) continue;
          if (!name.includes('==') && !name.endsWith('.whl')) {
            unpinned.push(`${path}:${entry.line} ${name}`);
          }
        }
      }
    }

    expect(
      unpinned,
      'a pip install with no version is a reader that changes under the corpus',
    ).toEqual([]);
  });

  it('installs the project rather than a package only where the lockfile is what pins it', () => {
    const bare: string[] = [];

    for (const path of INSTALLS) {
      for (const entry of linesOf(path)) {
        if (!/(?:^|\s)npm (?:ci|install)\s/.test(entry.text)) continue;
        if (entry.text.includes(' -g ')) continue;
        // `npm ci` verifies the lockfile by definition; only a bare `npm install` is the case with nothing behind it.
        if (/(?:^|\s)npm ci\s/.test(entry.text)) continue;
        bare.push(`${path}:${entry.line}`);
      }
    }

    expect(bare, 'a project install outside the allowlist has no lockfile behind it').toEqual([]);
  });

  it('runs a downloaded script only from a commit sha or from a named vendor exception', () => {
    const unlisted: string[] = [];

    for (const path of INSTALLS) {
      for (const entry of linesOf(path)) {
        const pipe = /curl\s.*https:\/\/\S+\s*\|\s*(?:sudo -E )?(?:ba|z)?sh/.exec(entry.text);
        if (pipe === null) continue;
        // **The only form that can be verified from the URL alone**, and the one `PinnedDependencies` agrees with.
        if (downloadIsPinnedToACommit(entry.text)) continue;
        if (DOWNLOAD_THEN_RUN_ALLOWED.some((allowed) => entry.text.includes(allowed.match)))
          continue;
        unlisted.push(`${path}:${entry.line} ${entry.text.trim()}`);
      }
    }

    expect(
      unlisted,
      'an unversioned installer is a script that runs with the runner token',
    ).toEqual([]);
  });

  it('builds on a base image identified by digest, not by a tag that can be repointed', () => {
    const unpinned: string[] = [];
    const stages = new Set<string>();

    for (const entry of linesOf(DOCKERFILE)) {
      const from = /^FROM\s+(\S+)(?:\s+AS\s+(\S+))?$/i.exec(entry.text.trim());
      if (from === null) continue;
      const image = from[1] ?? '';
      const alias = from[2];
      // **A stage is as pinned as the image it was built from**, which is the relation the scanner resolves by name.
      const isStage = stages.has(image);
      if (!isStage && !/@(?:sha256:[a-f0-9]{64}|\$\{[^}]*DIGEST[^}]*\})/i.test(image)) {
        unpinned.push(`${DOCKERFILE}:${entry.line} ${image}`);
      }
      if (alias !== undefined) stages.add(alias);
    }

    expect(unpinned, 'a base image on a mutable tag is a different image next week').toEqual([]);
  });

  it('keeps every exception above to a path that exists, so a stale one is not a licence', () => {
    for (const allowed of DOWNLOAD_THEN_RUN_ALLOWED) {
      const found = INSTALLS.some((path) => readFileSync(path, 'utf8').includes(allowed.match));
      expect(found, `${allowed.match} is listed but nothing installs it`).toBe(true);
    }
  });

  it('installs the VS Code production tree from a committed npm lockfile', () => {
    const workflow = readFileSync('.github/workflows/vscode-ci.yml', 'utf8');
    expect(workflow).toContain('npm ci --omit=dev');
    expect(workflow).not.toContain('npm install --omit=dev');

    const manifest = JSON.parse(readFileSync('packages/vscode/package.json', 'utf8')) as {
      dependencies: Record<string, string>;
    };
    const lock = JSON.parse(readFileSync('packages/vscode/package-lock.json', 'utf8')) as {
      packages: Record<
        string,
        { dependencies?: Record<string, string>; resolved?: string; integrity?: string }
      >;
    };
    expect(lock.packages['']?.dependencies).toEqual(manifest.dependencies);
    for (const [path, entry] of Object.entries(lock.packages)) {
      if (path === '') continue;
      expect(entry.resolved, `${path} has no public immutable URL`).toMatch(
        /^https:\/\/registry\.npmjs\.org\//u,
      );
      expect(entry.integrity, `${path} has no integrity digest`).toMatch(/^sha(?:1|512)-/u);
    }
  });

  it('verifies the pinned cubic archive instead of running the mutable installer', () => {
    const workflow = readFileSync('.github/workflows/runnable-competitors.yml', 'utf8');
    expect(workflow).toContain('cubic_version=1.14.2');
    expect(workflow).toContain(
      'cubic_sha256=cf1ca89b66b952b83a26bdbce1a722ccaf6ae58e27e0f1137c15af21e2933b6c',
    );
    expect(workflow).toContain('sha256sum --check --strict');
    expect(workflow).not.toContain('cubic.dev/install');
  });
});

/**
 * **The check above trusts a host, so what it must not do is find that host inside somebody else's path.**
 *
 * The first version of this check was one regex, `/raw\.githubusercontent\.com\/.../`, and CodeQL opened
 * `js/regex/missing-regexp-anchor` on it - correctly. The pattern reads the host as a substring of the whole command
 * line, so a line that downloads from a name this repository does not control, with the real host's name as a path
 * segment, satisfied the check that exists to reject exactly that. Every case below is a line the regex accepted.
 */
describe('a download is pinned by the host it reads, not by the text it contains', () => {
  const SHA = 'e5b3c5834e3932c8aaa42deef4794076c9b0cbf0';

  it('accepts the raw host when the third path segment is a commit sha', () => {
    const line = `curl -fsSL https://raw.githubusercontent.com/o/r/${SHA}/install.sh | sh`;
    expect(downloadIsPinnedToACommit(line)).toBe(true);
  });

  it('rejects a host that only carries the raw host inside its own path', () => {
    const line = `curl -fsSL https://evil.example/raw.githubusercontent.com/o/r/${SHA}/install.sh | sh`;
    expect(downloadIsPinnedToACommit(line)).toBe(false);
  });

  it('rejects a userinfo host that puts the raw host before the authority', () => {
    const line = `curl -fsSL https://raw.githubusercontent.com@evil.example/r/${SHA}/install.sh | sh`;
    expect(downloadIsPinnedToACommit(line)).toBe(false);
  });

  it('rejects the raw host when the segment names a branch', () => {
    expect(
      downloadIsPinnedToACommit(
        'curl -fsSL https://raw.githubusercontent.com/o/r/main/install.sh | sh',
      ),
    ).toBe(false);
  });

  it('rejects a short revision that only looks like a sha', () => {
    expect(
      downloadIsPinnedToACommit(
        'curl -fsSL https://raw.githubusercontent.com/o/r/e5b3c58/install.sh | sh',
      ),
    ).toBe(false);
  });

  it('rejects cleartext http even when the host and the sha are right', () => {
    const line = `curl -fsSL http://raw.githubusercontent.com/o/r/${SHA}/install.sh | sh`;
    expect(downloadIsPinnedToACommit(line)).toBe(false);
  });
});
