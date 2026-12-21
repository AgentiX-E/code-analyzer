// @code-analyzer/verify — the capability card is the machine-readable boundary of what remains honest.
//
// A card never upgrades by installing a package. `checked` requires a real backend verdict, `proven`
// requires both a sound frontend translation and a sound backend, and `not-applicable` never moves.
// The card list is keyed by the scanner's actual SUPPORTED_LANGUAGES so a language cannot be dropped
// from coverage by a hand-maintained markdown table drifting away from the code.

import { SUPPORTED_LANGUAGES } from '@code-analyzer/shared';

/** The trust classes a card may carry. `proven` is deliberately last and requires soundness evidence. */
export type TrustClass =
  'checked' | 'trusted/no-backend' | 'schema-checked' | 'not-applicable' | 'proven';

/** What a language can actually reach, and the conditions under which that ceiling is valid. */
export interface CapabilityCard {
  readonly lang: string;
  readonly isProgramLanguage: boolean;
  readonly preconditions: readonly string[];
  readonly depth: string;
  readonly trust: TrustClass;
  readonly backend: string;
  readonly backendKind: string;
  readonly visualization: boolean;
  readonly visualizationKind: string;
  readonly semanticsGaps: readonly string[];
  readonly soundness?: { readonly frontend: boolean; readonly backend: boolean };
}

export interface CapabilityInput {
  readonly lang: string;
  readonly isProgramLanguage: boolean;
  readonly preconditions: readonly string[];
  readonly depth: string;
  readonly trust: TrustClass;
  readonly backend: string;
  readonly backendKind: string;
  readonly visualization: boolean;
  readonly visualizationKind: string;
  readonly semanticsGaps: readonly string[];
  readonly soundness?: { readonly frontend: boolean; readonly backend: boolean };
}

/** The eight source-level finite-state readers that exist in `@code-analyzer/intelligence`. */
export const CHECKED_LANGUAGES = [
  'typescript',
  'javascript',
  'java',
  'python',
  'groovy',
  'kotlin',
  'swift',
  'arkts',
] as const;

/** The configuration, markup, document and archive formats admitted by the scanner. */
export const FORMAT_LANGUAGES = [
  'yaml',
  'json',
  'toml',
  'sql',
  'markdown',
  'pdf',
  'html',
  'xml',
  'css',
  'hcl',
  'dockerfile',
] as const;

const COMMON_CHECKED_PRECONDITIONS = [
  'declared invariant and initial state',
  'supported finite-state extraction fragment',
  'verification-time bytes match release bytes',
  'in-repo backend checksum recorded',
] as const;

const COMMON_GAPS = [
  'only the declared finite-state fragment is modelled; the whole language is not',
  'cross-file calls are outside the extracted fragment and remain assumptions',
] as const;

const FORMAT_PRECONDITIONS = ['a structural schema or explicit not-applicable decision'] as const;

/**
 * Build one validated card. A `proven` card without both soundness flags is rejected at construction,
 * which makes `false-proven = 0` a type-level and runtime invariant rather than a sentence in a doc.
 */
export function capabilityCard(input: CapabilityInput): CapabilityCard {
  if (input.trust === 'proven') {
    const sound = input.soundness;
    if (sound === undefined || !sound.frontend || !sound.backend) {
      throw new Error(
        `capability card for '${input.lang}' claims proven without frontend and backend soundness`,
      );
    }
  }
  return { ...input };
}

function checkedCard(lang: string): CapabilityCard {
  return {
    lang,
    isProgramLanguage: true,
    preconditions: COMMON_CHECKED_PRECONDITIONS,
    depth: 'source-level finite-state reachability + counterexample replay',
    trust: 'checked',
    backend: 'in-repo-formal-fsm',
    backendKind: 'in-repo',
    visualization: true,
    visualizationKind:
      'stateDiagram-v2 + view labels + numbered bug path + self-contained Web view',
    semanticsGaps: COMMON_GAPS,
  };
}

function noBackendCard(lang: string): CapabilityCard {
  return {
    lang,
    isProgramLanguage: true,
    preconditions: ['an external adapter with a pinned checksum and negative control'],
    depth: 'explicit trusted boundary; no verdict is spoken',
    trust: 'trusted/no-backend',
    backend: 'none',
    backendKind: 'none',
    visualization: true,
    visualizationKind: 'abstract model projection only after an adapter is registered',
    semanticsGaps: ['no sound backend registered for this language', ...COMMON_GAPS],
  };
}

function formatCard(lang: string): CapabilityCard {
  const notApplicable = lang === 'pdf';
  return {
    lang,
    isProgramLanguage: false,
    preconditions: FORMAT_PRECONDITIONS,
    depth: notApplicable ? 'archive format; not applicable' : 'structural schema constraints',
    trust: notApplicable ? 'not-applicable' : 'schema-checked',
    backend: notApplicable ? 'none' : 'schema-validator',
    backendKind: notApplicable ? 'none' : 'in-repo',
    visualization: !notApplicable,
    visualizationKind: notApplicable ? 'none' : 'schema tree',
    semanticsGaps: notApplicable
      ? ['not a program: function contract verification is not applicable']
      : ['structural constraints do not imply behavioural correctness'],
  };
}

/** All cards for the scanner's actual language set, in deterministic order. */
export function buildCapabilityCards(): readonly CapabilityCard[] {
  const checked = new Set<string>(CHECKED_LANGUAGES);
  const formats = new Set<string>(FORMAT_LANGUAGES);
  return (SUPPORTED_LANGUAGES as readonly string[]).map((lang) => {
    if (checked.has(lang)) return checkedCard(lang);
    if (formats.has(lang)) return formatCard(lang);
    return noBackendCard(lang);
  });
}

/** Lookup facade with uniqueness and false-proven assertions. */
export class CapabilityRegistry {
  private readonly cards: ReadonlyMap<string, CapabilityCard>;

  constructor(cards: readonly CapabilityCard[] = buildCapabilityCards()) {
    const byLang = new Map<string, CapabilityCard>();
    for (const card of cards) {
      if (byLang.has(card.lang)) throw new Error(`duplicate capability card for '${card.lang}'`);
      byLang.set(card.lang, card);
    }
    this.cards = byLang;
  }

  get(lang: string): CapabilityCard {
    const card = this.cards.get(lang);
    if (card === undefined) throw new Error(`no capability card for '${lang}'`);
    return card;
  }

  all(): readonly CapabilityCard[] {
    return [...this.cards.values()].sort((a, b) => a.lang.localeCompare(b.lang));
  }

  falseProvenCount(): number {
    return this.all().filter(
      (card) =>
        card.trust === 'proven' &&
        !(card.soundness?.frontend === true && card.soundness?.backend === true),
    ).length;
  }
}

/** Convenience helper used by gates: does every scanner language have exactly one card? */
export function capabilityCoverage(registry: CapabilityRegistry = new CapabilityRegistry()): {
  readonly total: number;
  readonly missing: readonly string[];
  readonly falseProven: number;
} {
  const present = new Set(registry.all().map((card) => card.lang));
  const missing = (SUPPORTED_LANGUAGES as readonly string[]).filter((lang) => !present.has(lang));
  return { total: registry.all().length, missing, falseProven: registry.falseProvenCount() };
}
