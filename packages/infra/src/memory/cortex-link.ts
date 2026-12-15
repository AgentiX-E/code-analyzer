// @code-analyzer/infra — local linking to an unpublished Cortex checkout
//
// **Cortex is not on npm yet, and code-analyzer must still run its memory on Cortex's own implementation.** The
// contract is local linking: set `CORTEX_LINK` to a checkout of `AgentiX-E/cortex`, and this module registers Node's
// module hooks so that `@agentix-e/cortex-memory/corpus` resolves to that checkout's TypeScript sources, stripping
// types on load with `stripTypeScriptTypes`. When `CORTEX_LINK` is absent the module does nothing at all and
// `openSessionCorpus` returns the in-repo compatible corpus, leaving every existing code path byte-identical.
//
// **Why hooks instead of a package dependency.** A workspace dependency on an unpublished package turns a fresh
// `pnpm install` into a failure for every consumer, and vendoring the checkout into this repository would fork the
// very implementation the linking exists to exercise. The hook is process-local, explicit, and its absence is the
// default. `module.registerHooks` is not in Node 22.13, so this uses the asynchronous `register` hooks plus
// `initialize(data)` - the exact pair the sandbox's runtime supports.
//
// **A bad `CORTEX_LINK` is an error, not a silent fallback.** A path that was set and is wrong must not quietly
// switch the product to a different corpus implementation; only the unset variable selects the compatible corpus.

import { existsSync } from 'node:fs';
import { register } from 'node:module';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

import { SessionCorpus } from './session-corpus.js';

import type { CorpusLike } from './session-corpus.js';
import type { MemoryStorage } from './storage.js';

/** What local linking resolves. Paths are relative to the Cortex checkout's root. */
export const CORTEX_LINK_PACKAGES: Readonly<Record<string, string>> = {
  '@agentix-e/cortex-core': 'packages/cortex-core/src/index.ts',
  '@agentix-e/cortex-core/ontology': 'packages/cortex-core/src/ontology/index.ts',
  '@agentix-e/cortex-memory': 'packages/cortex-memory/src/index.ts',
  '@agentix-e/cortex-memory/corpus': 'packages/cortex-memory/src/corpus.ts',
  '@agentix-e/cortex-storage': 'packages/cortex-storage/src/index.ts',
};

/** The one file whose presence proves a directory is a Cortex checkout with the memory corpus. */
const CORPUS_SOURCE = 'packages/cortex-memory/src/corpus.ts';

/** The module-hook source, carried as a data URL so the package needs no sidecar file on disk. */
function hookSource(): string {
  return [
    "import { stripTypeScriptTypes } from 'node:module';",
    "import { existsSync, readFileSync } from 'node:fs';",
    "import { fileURLToPath } from 'node:url';",
    'let root = "";',
    'let map = {};',
    'export function initialize(data) { root = data.root; map = data.map; }',
    'export async function resolve(specifier, context, next) {',
    '  if (Object.prototype.hasOwnProperty.call(map, specifier)) {',
    "    return { url: 'file://' + root + '/' + map[specifier], shortCircuit: true };",
    '  }',
    '  try { return await next(specifier, context); }',
    '  catch (error) {',
    "    if (specifier.startsWith('.') && specifier.endsWith('.js') && context.parentURL) {",
    '      const url = new URL(specifier, context.parentURL);',
    "      const candidate = url.pathname.replace(/\\.js$/, '.ts');",
    '      if (existsSync(candidate)) {',
    "        return { url: 'file://' + candidate, shortCircuit: true };",
    '      }',
    '    }',
    '    throw error;',
    '  }',
    '}',
    'export async function load(url, context, next) {',
    "  if (url.endsWith('.ts')) {",
    '    const source = readFileSync(fileURLToPath(url), "utf8");',
    "    return { format: 'module', source: stripTypeScriptTypes(source, { mode: 'strip' }), shortCircuit: true };",
    '  }',
    '  return next(url, context);',
    '}',
  ].join('\n');
}

/** Hook registrations already made in this process, keyed by checkout root. */
const registered = new Set<string>();

/** Whether `root` holds the files local linking needs. */
export function isCortexCheckout(root: string): boolean {
  return existsSync(join(root, CORPUS_SOURCE));
}

/**
 * Register the hooks for a Cortex checkout once per process.
 *
 * **Data URL, not a file path**: the package ships compiled JavaScript, and a hook registered by path would need the
 * sidecar to survive packaging. `register` accepts a data: URL module with the same exports as a file hook.
 */
export function registerCortexLink(root: string): void {
  if (registered.has(root)) return;
  if (!isCortexCheckout(root)) {
    throw new Error(
      `CORTEX_LINK points at ${JSON.stringify(root)}, which has no ${CORPUS_SOURCE}: ` +
        'point it at a checkout of AgentiX-E/cortex or unset it',
    );
  }
  const dataUrl = `data:text/javascript;base64,${Buffer.from(hookSource(), 'utf8').toString('base64')}`;
  // A data: URL resolves from any base; a fixed file URL avoids `import.meta`, which this package's CommonJS build
  // rejects, and works identically under vitest's ESM transform.
  register(dataUrl, 'file:///', { data: { root, map: CORTEX_LINK_PACKAGES } });
  registered.add(root);
}

/** How a corpus was produced. **Reported, so a caller can tell which implementation answered.** */
export type CorpusImplementation = 'cortex-link' | 'cortex-compatible';

/** What {@link openSessionCorpus} returned. */
export interface OpenedCorpus {
  readonly corpus: CorpusLike;
  readonly implementation: CorpusImplementation;
  /** The checkout linked, or `null` for the compatible corpus. */
  readonly root: string | null;
}

/** Options for opening a corpus. */
export interface OpenSessionCorpusOptions {
  readonly store: MemoryStorage;
  /** Overrides `CORTEX_LINK`. **Absent means read the environment; explicit `null` means "do not link".** */
  readonly root?: string | null;
  readonly table?: string;
  readonly now?: number | (() => number);
}

/**
 * Open the corpus over `store`: Cortex's linked `Corpus` when a checkout is linked, otherwise the compatible one.
 *
 * The constructor options are the same object Cortex's `CorpusOptions` takes, so the linked branch has no adapter of
 * its own - the two implementations are swapped behind the `CorpusLike` contract on purpose.
 */
export async function openSessionCorpus(options: OpenSessionCorpusOptions): Promise<OpenedCorpus> {
  const root = options.root === undefined ? (process.env['CORTEX_LINK'] ?? null) : options.root;
  if (root === null || root === '') {
    return {
      corpus: new SessionCorpus({
        store: options.store,
        ...(options.table === undefined ? {} : { table: options.table }),
        ...(options.now === undefined ? {} : { now: options.now }),
      }),
      implementation: 'cortex-compatible',
      root: null,
    };
  }
  registerCortexLink(root);
  // **Import the resolved file URL rather than the bare specifier.** Under plain Node the registered hook is what
  // resolves the bare specifier; importing the absolute URL keeps one path that also works under a bundler-based
  // test runner, where the hooks do not intercept its module resolver.
  const entry = join(root, CORPUS_SOURCE);
  const linked = (await import(pathToFileURL(entry).href)) as {
    Corpus: new (opts: {
      store: MemoryStorage;
      table?: string;
      now?: number | (() => number);
    }) => CorpusLike;
  };
  return {
    corpus: new linked.Corpus({
      store: options.store,
      ...(options.table === undefined ? {} : { table: options.table }),
      ...(options.now === undefined ? {} : { now: options.now }),
    }),
    implementation: 'cortex-link',
    root,
  };
}
