#!/usr/bin/env node
/**
 * Telemetry boundary gate.
 *
 * **The seam is structural only if nothing imports the other side.** `@code-analyzer/core` owns a
 * vendor-neutral `Telemetry` port and its OpenTelemetry bridge accepts structural objects, so no
 * `@opentelemetry/*` package may be a dependency or an import of any package in this workspace; and the
 * host-side microglia adapter lives outside this repository, so no package may depend on or import
 * `microglia`. A plan that says "zero coupling" and a package.json that says otherwise are two different
 * claims, and this gate holds the second one.
 *
 * What it checks, for every `packages/*` publish unit and the root manifest:
 *   1. no dependency in any dependency section names `@opentelemetry/*` or `microglia`;
 *   2. no `import` / `export … from` / `require` / dynamic `import()` in `packages/*\/src` resolves to one.
 *
 * Package-name matching is exact on the segment: `@opentelemetry/api` matches, `opentelemetry-shim` does
 * not; `microglia` and `@agentix-e/microglia` (and subpaths) match, `microglia-utils` does not.
 *
 * Usage:
 *   node scripts/telemetry-deps-gate.mjs [--repo .] [--json]
 */

import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

const args = { repo: '.', json: false };
for (let i = 2; i < process.argv.length; i += 1) {
  if (process.argv[i] === '--repo') args.repo = process.argv[++i];
  else if (process.argv[i] === '--json') args.json = true;
}

const DEPENDENCY_SECTIONS = [
  'dependencies',
  'devDependencies',
  'peerDependencies',
  'optionalDependencies',
];

const SOURCE_EXTENSIONS = new Set(['.ts', '.tsx', '.mts', '.cts', '.js', '.mjs', '.cjs']);

/** The package name a module specifier resolves to, or `null` for a relative specifier. */
function packageNameOf(specifier) {
  if (!specifier || specifier.startsWith('.') || specifier.startsWith('node:')) return null;
  const parts = specifier.split('/');
  if (specifier.startsWith('@')) return parts.length >= 2 ? `${parts[0]}/${parts[1]}` : specifier;
  return parts[0];
}

/** True when a package name is in the forbidden set. */
function isForbiddenPackage(name) {
  if (!name) return false;
  if (name.startsWith('@opentelemetry/')) return true;
  // The SDK and its sibling packages share the `@agentix-e/microglia` scope prefix.
  return name === 'microglia' || name.startsWith('@agentix-e/microglia');
}

function listManifests(repo) {
  const manifests = [];
  const rootManifest = join(repo, 'package.json');
  if (existsSync(rootManifest)) manifests.push({ file: 'package.json', abs: rootManifest });
  const packagesDir = join(repo, 'packages');
  if (existsSync(packagesDir)) {
    for (const name of readdirSync(packagesDir).sort()) {
      const dir = join(packagesDir, name);
      if (!statSync(dir).isDirectory()) continue;
      const manifest = join(dir, 'package.json');
      if (existsSync(manifest)) {
        manifests.push({
          file: `packages/${name}/package.json`,
          abs: manifest,
        });
      }
    }
  }
  return manifests;
}

function listSourceFiles(repo) {
  const out = [];
  const packagesDir = join(repo, 'packages');
  if (!existsSync(packagesDir)) return out;
  const walk = (dir) => {
    for (const entry of readdirSync(dir).sort()) {
      const abs = join(dir, entry);
      const stat = statSync(abs);
      if (stat.isDirectory()) {
        if (entry === 'node_modules' || entry === 'dist' || entry === 'coverage') continue;
        walk(abs);
        continue;
      }
      const dot = entry.lastIndexOf('.');
      if (dot >= 0 && SOURCE_EXTENSIONS.has(entry.slice(dot))) {
        out.push({ rel: relative(repo, abs).split(sep).join('/'), abs });
      }
    }
  };
  walk(packagesDir);
  return out;
}

const SPECIFIER_PATTERN =
  /(?:\bfrom\s*|\bimport\s*\(\s*|\brequire\s*\(\s*|\bimport\s+)['"]([^'"]+)['"]/g;

function scanImports(text) {
  const specifiers = [];
  for (const match of text.matchAll(SPECIFIER_PATTERN)) {
    specifiers.push(match[1]);
  }
  return specifiers;
}

function analyse(repo) {
  const violations = [];
  const manifests = listManifests(repo);
  for (const manifest of manifests) {
    let parsed;
    try {
      parsed = JSON.parse(readFileSync(manifest.abs, 'utf8'));
    } catch {
      violations.push(`${manifest.file}: unreadable JSON`);
      continue;
    }
    for (const section of DEPENDENCY_SECTIONS) {
      const deps = parsed[section];
      if (!deps || typeof deps !== 'object') continue;
      for (const name of Object.keys(deps)) {
        if (isForbiddenPackage(packageNameOf(name))) {
          violations.push(`${manifest.file}: ${section} names ${name}`);
        }
      }
    }
  }

  const files = listSourceFiles(repo);
  for (const file of files) {
    const text = readFileSync(file.abs, 'utf8');
    if (!text.includes('opentelemetry') && !text.includes('microglia')) continue;
    for (const specifier of scanImports(text)) {
      const name = packageNameOf(specifier);
      if (isForbiddenPackage(name)) {
        violations.push(`${file.rel}: imports ${specifier}`);
      }
    }
  }

  return { manifests: manifests.length, files: files.length, violations };
}

const result = analyse(args.repo);
if (args.json) {
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
} else if (result.violations.length === 0) {
  process.stdout.write(
    `telemetry boundary holds: ${result.manifests} manifest(s), ${result.files} source file(s), no @opentelemetry/* or microglia dependency/import\n`,
  );
} else {
  process.stdout.write(
    `telemetry boundary violated (${result.violations.length}):\n${result.violations
      .map((line) => `  - ${line}`)
      .join('\n')}\n`,
  );
}
process.exitCode = result.violations.length === 0 ? 0 : 1;
