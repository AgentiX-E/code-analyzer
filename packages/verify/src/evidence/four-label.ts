// @code-analyzer/verify — four labels, never merged: proven, checked, tested, trusted.
//
// A verdict is `checked` by default. It becomes `proven` only when both the frontend translation and
// the backend are argued sound; a `skipped`, `timeout` or `refused` run is never promoted. The
// report counts `false-proven` explicitly so the acceptance predicate is a number, not an adjective.

import type { VerdictLedger } from './ledger.js';
import type { CapabilityCard } from '../vir/capability.js';

export type FourLabel = 'proven' | 'checked' | 'tested' | 'trusted' | 'not-applicable';

export interface SoundnessOptions {
  readonly frontendSoundness?: boolean;
  readonly backendSoundness?: boolean;
}

/** Map one backend verdict kind to its honest label. */
export function fourLabel(verdictKind: string, options: SoundnessOptions = {}): FourLabel {
  switch (verdictKind) {
    case 'holds':
    case 'confirmed-finding':
    case 'confirmed-liveness-finding':
      return options.frontendSoundness === true && options.backendSoundness === true
        ? 'proven'
        : 'checked';
    case 'model-false-positive':
    case 'disagree':
    case 'budget-exceeded':
      return 'tested';
    case 'skipped':
    case 'timeout':
    case 'refused':
      return 'trusted';
    case 'schema-checked':
    case 'checked':
      return 'checked';
    case 'proven':
      return options.frontendSoundness === true && options.backendSoundness === true
        ? 'proven'
        : 'checked';
    case 'trusted/no-backend':
      return 'trusted';
    case 'not-applicable':
      return 'not-applicable';
    default:
      throw new Error(`unknown verdict kind '${verdictKind}'`);
  }
}

function cardLabel(card: CapabilityCard): FourLabel {
  return fourLabel(card.trust, {
    frontendSoundness: card.soundness?.frontend === true,
    backendSoundness: card.soundness?.backend === true,
  });
}

export interface FourLabelReport {
  readonly cards: readonly { readonly lang: string; readonly label: FourLabel }[];
  readonly falseProven: number;
  readonly ledgerVerified: number;
  readonly ok: boolean;
}

/** Build the machine-readable four-label report and optionally refuse any false-proven claim. */
export function fourLabelReport(
  cards: readonly CapabilityCard[],
  ledger: VerdictLedger,
  options: { readonly strict?: boolean } = {},
): FourLabelReport {
  const falseProven = cards.filter(
    (card) =>
      card.trust === 'proven' &&
      !(card.soundness?.frontend === true && card.soundness?.backend === true),
  ).length;
  if (options.strict === true && falseProven > 0) {
    throw new Error(`false-proven = ${falseProven}; refusing to publish the report`);
  }
  return {
    cards: cards.map((card) => ({ lang: card.lang, label: cardLabel(card) })),
    falseProven,
    ledgerVerified: ledger.count('formally-verified'),
    ok: falseProven === 0,
  };
}
