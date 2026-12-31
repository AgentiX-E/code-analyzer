import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { CSharpProvider } from '../languages/csharp.js';
import { loadGrammarModule, loadPrebuiltGrammar } from '../languages/grammar-module.js';

const PLATFORM = `${process.platform}-${process.arch}`;

function installedPackageRoot(moduleName: string): string {
  return resolve(dirname(require.resolve(moduleName)), '..', '..');
}

const scratch: string[] = [];

function scratchRoot(): string {
  const dir = mkdtempSync(join(tmpdir(), 'grammar-module-'));
  scratch.push(dir);
  return dir;
}

afterEach(() => {
  while (scratch.length > 0) {
    const dir = scratch.pop();
    if (dir !== undefined) rmSync(dir, { recursive: true, force: true });
  }
});

describe('loading a grammar package synchronously', () => {
  it('loads a CommonJS grammar through require', () => {
    const grammar = loadGrammarModule('tree-sitter-java');
    expect(grammar).not.toBeNull();
    expect(grammar?.language).toBeDefined();
  });

  it('loads an ESM-only grammar through its prebuilt addon', () => {
    const grammar = loadGrammarModule('tree-sitter-c-sharp');
    expect(grammar).not.toBeNull();
    expect(grammar?.language).toBeDefined();
  });

  it('answers null for a package that is not installed', () => {
    expect(loadGrammarModule('tree-sitter-not-installed-here')).toBeNull();
  });
});

describe('the prebuilt addon of an ESM-only grammar', () => {
  it('is opened with the package own node types, and the provider parses through it', () => {
    const provider = new CSharpProvider();
    const captures = provider.parse(
      'namespace N { public class C { public int F(int x) { return x + 1; } } }',
      'n.cs',
    );
    expect(captures.some((capture) => capture.name === 'C')).toBe(true);
    expect(captures.some((capture) => capture.name === 'F')).toBe(true);
  });

  it('returns null when the package ships no prebuild for this platform', () => {
    expect(loadPrebuiltGrammar(scratchRoot())).toBeNull();
  });

  it('returns null when the prebuild directory holds no addon', () => {
    const root = scratchRoot();
    mkdirSync(join(root, 'prebuilds', PLATFORM), { recursive: true });
    expect(loadPrebuiltGrammar(root)).toBeNull();
  });

  it('returns null when the addon cannot be opened', () => {
    const root = scratchRoot();
    mkdirSync(join(root, 'prebuilds', PLATFORM), { recursive: true });
    writeFileSync(join(root, 'prebuilds', PLATFORM, 'tree-sitter-x.node'), 'not an addon');
    expect(loadPrebuiltGrammar(root)).toBeNull();
  });

  it('returns null when the package has no node-types table', () => {
    const root = scratchRoot();
    const prebuilds = join(root, 'prebuilds', PLATFORM);
    const real = join(installedPackageRoot('tree-sitter-c-sharp'), 'prebuilds', PLATFORM);
    mkdirSync(prebuilds, { recursive: true });
    cpSync(real, prebuilds, { recursive: true });
    expect(loadPrebuiltGrammar(root)).toBeNull();
  });

  it('returns null when the node-types table is not JSON', () => {
    const root = scratchRoot();
    const prebuilds = join(root, 'prebuilds', PLATFORM);
    const installed = installedPackageRoot('tree-sitter-c-sharp');
    mkdirSync(prebuilds, { recursive: true });
    cpSync(join(installed, 'prebuilds', PLATFORM), prebuilds, { recursive: true });
    mkdirSync(join(root, 'src'), { recursive: true });
    writeFileSync(join(root, 'src', 'node-types.json'), 'not json');
    expect(loadPrebuiltGrammar(root)).toBeNull();
  });

  it('returns the binding when the prebuild and the node-types table are both present', () => {
    const root = scratchRoot();
    const installed = installedPackageRoot('tree-sitter-c-sharp');
    mkdirSync(join(root, 'prebuilds', PLATFORM), { recursive: true });
    cpSync(join(installed, 'prebuilds', PLATFORM), join(root, 'prebuilds', PLATFORM), {
      recursive: true,
    });
    mkdirSync(join(root, 'src'), { recursive: true });
    writeFileSync(join(root, 'src', 'node-types.json'), '[]');
    const grammar = loadPrebuiltGrammar(root);
    expect(grammar).not.toBeNull();
    expect(grammar?.language).toBeDefined();
  });
});
