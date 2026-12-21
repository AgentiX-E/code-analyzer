// @code-analyzer/verify — the backend registry replaces a central "add a language" switch with a
// registered routing table. Resolution returns the literal `'no-backend'` when nothing is sound;
// there is no fallback that guesses, and no implicit default adapter.

import type { VerificationObligation } from './obligation.js';
import type { AdapterResult, BackendAdapter } from '../backends/contract.js';

export type BackendKind =
  'in-repo' | 'embedded-wasm' | 'external-binary' | 'jvm-toolchain' | 'remote-service';

export interface BackendDescriptor {
  readonly id: string;
  readonly digest: string;
  readonly source: string;
  readonly kind: BackendKind;
  readonly installSteps?: readonly string[];
}

export interface BackendRegistration {
  readonly lang: string;
  readonly fragment: string;
  readonly adapter: BackendAdapter;
}

export interface RegisteredRoute {
  readonly lang: string;
  readonly fragment: string;
  readonly adapterId: string;
  readonly createdAtKey: string;
}

/** Registry keyed by `(language, fragment)`. Duplicate registration is an error, not a silent overwrite. */
export class BackendRegistry {
  private readonly routes = new Map<string, BackendAdapter>();

  static key(lang: string, fragment: string): string {
    return `${lang}::${fragment}`;
  }

  register(entry: BackendRegistration): void {
    const key = BackendRegistry.key(entry.lang, entry.fragment);
    if (this.routes.has(key)) {
      throw new Error(`backend already registered for ${key}`);
    }
    this.routes.set(key, entry.adapter);
  }

  resolve(obligation: VerificationObligation): BackendAdapter | 'no-backend' {
    return (
      this.routes.get(BackendRegistry.key(obligation.subject.lang, obligation.fragment)) ??
      'no-backend'
    );
  }

  list(): readonly RegisteredRoute[] {
    return [...this.routes.entries()]
      .map(([key, adapter]) => {
        const [lang = '', fragment = ''] = key.split('::');
        return { lang, fragment, adapterId: adapter.id, createdAtKey: key };
      })
      .sort((a, b) => a.createdAtKey.localeCompare(b.createdAtKey));
  }
}

/** Helper for gates: resolve and run, mapping absence to an explicit `skipped` result. */
export function verifyWithRegistry(
  registry: BackendRegistry,
  obligation: VerificationObligation,
  context?: Parameters<BackendAdapter['verify']>[1],
): AdapterResult | Promise<AdapterResult> {
  const adapter = registry.resolve(obligation);
  if (adapter === 'no-backend') {
    return {
      kind: 'skipped',
      reason: `no backend registered for ${obligation.subject.lang}/${obligation.fragment}`,
    };
  }
  return context === undefined ? adapter.verify(obligation) : adapter.verify(obligation, context);
}
