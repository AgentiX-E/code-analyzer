import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, sep } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import * as contract from '../index.js';
import {
  HOST_CONTRACT_SCHEMA,
  HOST_CONTRACT_VERSION,
  HOST_DETECTION_REASONS,
  HOST_ENGINE_UPSTREAM,
  HOST_REQUIRED_PACKAGES,
  describeHost,
  detectHostInstallation,
  resolveHostRoot,
  validateHostContract,
} from '../index.js';

import type { HostDescribeResult } from '../index.js';

const ROOT = process.cwd();
const CONTRACT_DIR = join(ROOT, 'contracts', 'code-intelligence', HOST_CONTRACT_VERSION);
const DOCUMENT = join(ROOT, 'docs', 'HOST-CONTRACT.md');
const temporaryRoots: string[] = [];

function makeRoot(packages: readonly string[], built: readonly string[]): string {
  const root = mkdtempSync(join(tmpdir(), 'host-contract-detect-'));
  temporaryRoots.push(root);
  for (const name of packages) {
    const directory = join(root, 'packages', name);
    mkdirSync(directory, { recursive: true });
    writeFileSync(join(directory, 'package.json'), `{ "name": "@code-analyzer/${name}" }\n`);
    if (built.includes(name)) {
      mkdirSync(join(directory, 'dist'), { recursive: true });
      writeFileSync(join(directory, 'dist', 'index.js'), 'export {};\n');
    }
  }
  return root;
}

afterEach(() => {
  while (temporaryRoots.length > 0) {
    const root = temporaryRoots.pop();
    if (root !== undefined) rmSync(root, { recursive: true, force: true });
  }
});

describe('the host contract distinguishes an unbuilt checkout from a missing one', () => {
  it('reports root null when neither an explicit root nor CODE_ANALYZER_ROOT is set', () => {
    const result = detectHostInstallation({ root: null, env: {} });
    expect(result.detection).toEqual({ found: false, built: false, root: null, packages: [] });
    expect(result.available).toBe(false);
    expect(result.code).toBe('E_CODE_ANALYZER_ROOT_UNSET');
    expect(result.reason).toBe(HOST_DETECTION_REASONS.rootUnset);
    expect(resolveHostRoot({ root: null, env: { CODE_ANALYZER_ROOT: '/repo' } })).toBeNull();
    expect(resolveHostRoot({ env: { CODE_ANALYZER_ROOT: '  ' } })).toBeNull();
    expect(resolveHostRoot({ env: { CODE_ANALYZER_ROOT: ' /repo ' } })).toBe('/repo');
    const previous = process.env['CODE_ANALYZER_ROOT'];
    delete process.env['CODE_ANALYZER_ROOT'];
    try {
      expect(resolveHostRoot()).toBeNull();
      expect(resolveHostRoot({ env: { CODE_ANALYZER_ROOT: '/from-env' } })).toBe('/from-env');
      expect(resolveHostRoot({ env: { CODE_ANALYZER_ROOT: undefined } })).toBeNull();
    } finally {
      if (previous === undefined) delete process.env['CODE_ANALYZER_ROOT'];
      else process.env['CODE_ANALYZER_ROOT'] = previous;
    }
  });

  it('uses CODE_ANALYZER_ROOT when no explicit root is passed and treats a missing checkout as missing packages', () => {
    const empty = mkdtempSync(join(tmpdir(), 'host-contract-empty-'));
    temporaryRoots.push(empty);
    const result = describeHost({ env: { CODE_ANALYZER_ROOT: empty } });
    expect(result.detection).toEqual({ found: false, built: false, root: empty, packages: [] });
    expect(result.available).toBe(false);
    expect(result.degraded).toBe(true);
    expect(result.code).toBe('E_CODE_ANALYZER_PACKAGES_MISSING');
    expect(result.reason).toBe(HOST_DETECTION_REASONS.packagesAbsent);
    expect(result.contractVersion).toBe(HOST_CONTRACT_VERSION);
    expect(validateHostContract('describe', result).ok).toBe(true);
  });

  it('reports packages present but dist missing with the stable NOT_BUILT code and reason', () => {
    const root = makeRoot(HOST_REQUIRED_PACKAGES, []);
    const result = describeHost({ root, env: {} });
    expect(result.available).toBe(false);
    expect(result.degraded).toBe(true);
    expect(result.code).toBe('E_CODE_ANALYZER_NOT_BUILT');
    expect(result.reason).toBe('packages present but dist missing');
    expect(result.detection).toEqual({
      found: true,
      built: false,
      root,
      packages: [...HOST_REQUIRED_PACKAGES],
    });
  });

  it('reports a partially built checkout as not built rather than available', () => {
    const root = makeRoot(
      HOST_REQUIRED_PACKAGES,
      HOST_REQUIRED_PACKAGES.filter((name) => name !== 'mcp'),
    );
    const result = describeHost({ root, env: {} });
    expect(result.available).toBe(false);
    expect(result.code).toBe('E_CODE_ANALYZER_NOT_BUILT');
    expect(result.detection.found).toBe(true);
    expect(result.detection.built).toBe(false);
  });

  it('reports a partial checkout as missing packages and names the ones it found', () => {
    const root = makeRoot(['core', 'intelligence'], ['core', 'intelligence']);
    const result = detectHostInstallation({ root, env: {} });
    expect(result.available).toBe(false);
    expect(result.code).toBe('E_CODE_ANALYZER_PACKAGES_MISSING');
    expect(result.reason).toBe(HOST_DETECTION_REASONS.packagesMissing);
    expect(result.detection).toMatchObject({
      found: false,
      built: false,
      packages: ['core', 'intelligence'],
    });
  });

  it('reports a fully built checkout as available with no code or reason', () => {
    const root = makeRoot(HOST_REQUIRED_PACKAGES, HOST_REQUIRED_PACKAGES);
    const result = describeHost({ root, env: {} });
    expect(result.available).toBe(true);
    expect(result.degraded).toBe(false);
    expect('code' in result).toBe(false);
    expect('reason' in result).toBe(false);
    expect(result.detection.built).toBe(true);
    expect(validateHostContract('describe', result).ok).toBe(true);
  });
});

describe('the committed contract artifacts and the code stay in sync', () => {
  it('commits the schema that the module exports and names every definition in the declarations', () => {
    const committed = JSON.parse(
      readFileSync(join(CONTRACT_DIR, 'schema.json'), 'utf8'),
    ) as unknown;
    expect(committed).toEqual(HOST_CONTRACT_SCHEMA);
    const declarations = readFileSync(join(CONTRACT_DIR, 'contract.d.ts'), 'utf8');
    const definitions = Object.keys(
      (HOST_CONTRACT_SCHEMA as { $defs: Record<string, unknown> }).$defs,
    );
    for (const name of definitions) {
      expect(declarations, `${name} is in the schema but absent from contract.d.ts`).toMatch(
        new RegExp(`(interface|type)\\s+${name}\\b`),
      );
    }
    const runtimeNames = Object.keys(contract);
    for (const name of runtimeNames) {
      expect(
        declarations,
        `${name} is exported by the module but absent from contract.d.ts`,
      ).toContain(name);
    }
    expect(declarations).toContain(`'${HOST_CONTRACT_VERSION}'`);
  });

  it('keeps the stamped upstream version equal to the package version', () => {
    const packageJson = JSON.parse(
      readFileSync(join(ROOT, 'packages', 'intelligence', 'package.json'), 'utf8'),
    ) as { version: string };
    expect(HOST_ENGINE_UPSTREAM).toBe(`code-analyzer@${packageJson.version}`);
  });

  it('documents every detection code and reason with the contract version', () => {
    const document = readFileSync(DOCUMENT, 'utf8');
    expect(document).toContain(HOST_CONTRACT_VERSION);
    for (const code of [
      'E_CODE_ANALYZER_ROOT_UNSET',
      'E_CODE_ANALYZER_PACKAGES_MISSING',
      'E_CODE_ANALYZER_NOT_BUILT',
    ]) {
      expect(document).toContain(code);
    }
    for (const reason of Object.values(HOST_DETECTION_REASONS)) expect(document).toContain(reason);
  });

  it('keeps every package free of a host database or workflow product name', () => {
    const packagesDirectory = join(ROOT, 'packages');
    const offenders: string[] = [];
    const forbidden = /novadb|operon/iu;
    for (const relative of readdirSync(packagesDirectory, { recursive: true, encoding: 'utf8' })) {
      const parts = relative.split(sep);
      if (parts.includes('node_modules') || parts.includes('dist') || parts.includes('__tests__')) {
        continue;
      }
      if (!/\.(ts|json)$/u.test(relative) || relative.endsWith('.test.ts')) continue;
      const path = join(packagesDirectory, String(relative));
      const text = readFileSync(path, 'utf8');
      if (forbidden.test(text)) offenders.push(String(relative));
    }
    expect(offenders).toEqual([]);
  });

  it('keeps the contract module importing only its own package and node builtins', () => {
    const directory = join(ROOT, 'packages', 'intelligence', 'src', 'host-contract');
    const sources = readdirSync(directory).filter((name) => name.endsWith('.ts'));
    for (const name of sources) {
      const text = readFileSync(join(directory, name), 'utf8');
      const specifiers = [...text.matchAll(/from\s+'([^']+)'/gu)].map((match) => match[1] ?? '');
      for (const specifier of specifiers) {
        expect(
          specifier.startsWith('node:') ||
            specifier.startsWith('./') ||
            specifier.startsWith('../') ||
            specifier.startsWith('@code-analyzer/'),
          `${name} imports ${specifier}`,
        ).toBe(true);
      }
    }
  });
});

describe('the schema validator names the field that is wrong', () => {
  const describeFixture = (): HostDescribeResult => ({
    provider: 'code-analyzer',
    contractVersion: HOST_CONTRACT_VERSION,
    available: false,
    detection: { found: false, built: false, root: null, packages: [] },
    degraded: true,
    code: 'E_CODE_ANALYZER_ROOT_UNSET',
    reason: HOST_DETECTION_REASONS.rootUnset,
  });

  it('accepts a valid describe result and refuses a wrong enum, a missing field and an undeclared field', () => {
    expect(validateHostContract('describe', describeFixture())).toEqual({ ok: true, errors: [] });
    const wrongEnum = validateHostContract('describe', {
      ...describeFixture(),
      code: 'E_SOMETHING_ELSE',
    });
    expect(wrongEnum.ok).toBe(false);
    expect(wrongEnum.errors.join('\n')).toContain('$.code');

    const { degraded: _degraded, ...missing } = describeFixture();
    const missingField = validateHostContract('describe', missing);
    expect(missingField.ok).toBe(false);
    expect(missingField.errors.join('\n')).toContain('$.degraded');

    const extra = validateHostContract('describe', { ...describeFixture(), host: 'x' });
    expect(extra.ok).toBe(false);
    expect(extra.errors.join('\n')).toContain('$.host');
  });

  it('requires a review request to declare either diff or files', () => {
    expect(validateHostContract('reviewRequest', { repository: 'acme/widgets' }).ok).toBe(false);
    expect(validateHostContract('reviewRequest', { repository: 'acme/widgets', diff: '' }).ok).toBe(
      true,
    );
    expect(
      validateHostContract('reviewRequest', {
        repository: 'acme/widgets',
        files: [{ path: 'a.ts', text: 'export {};' }],
      }).ok,
    ).toBe(true);
  });
});
