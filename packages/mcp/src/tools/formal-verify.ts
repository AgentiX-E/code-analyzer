// @code-analyzer/mcp — R-214: the grounded formal verdict as the 52nd MCP tool.
//
// **Why this exists.** R-198 signed the decision (two engines agree), R-200 extracted and replay-
// grounded it, R-203 composed the four delivery artefacts, and R-205-R-212 rendered them on the PR,
// CLI and in eight languages. None of that is reachable from the surface an agent actually lives
// in: a review agent calling MCP has no way to ask "does this reducer obey this rule, and where is
// the proof in the source?" without leaving its tool surface for the CLI. `verify_fsm` closes that
// join. It is the honest omission R-212 deliberately left open — the note-11 reflection says build
// it now, because a capability no agent can call is a capability the user cannot get.
//
// **One gate, not a second analysis.** This tool wraps `deliverFormalVerdict` — the SAME single
// entry the CLI and PR annotation use — and adds no extraction class, no model, no provider and no
// scoring of its own. A `confirmed-finding` is spoken with the exact source anchor behind every
// counterexample hop; every downgrade (holds / model-false-positive / disagree / budget-exceeded)
// delivers `hasDefect: false`. The wrapper cannot promote a refusal into a finding, because it
// never re-derives the verdict: it maps the verdict it was given.
//
// **The textual proof an agent needs.** The response carries, per violation, the shortest
// counterexample AND the grounded hops with their file, 1-based line and the literal source text at
// extraction time — so an agent quoting the finding in a review comment quotes the code, not a
// paraphrase. The sha256 of the exact source bytes pins the verdict to the input it judged.

import { deliverFormalVerdict } from '@code-analyzer/intelligence';

import type { McpToolDefinition, ToolResult } from './registry.js';
import type { FormalDelivery, FormalLanguage, SourceFsmVerdict } from '@code-analyzer/intelligence';

/** The eight languages whose reader is wired into the single R-200 oracle. */
export const SUPPORTED_LANGUAGES: readonly FormalLanguage[] = [
  'typescript',
  'java',
  'javascript',
  'python',
  'groovy',
  'kotlin',
  'swift',
  'arkts',
];

export const formalVerifySchema = {
  type: 'object',
  properties: {
    machine: {
      type: 'string',
      description:
        'The name of the state machine, stamped on every artefact (e.g. "payment-flow").',
    },
    file: {
      type: 'string',
      description: 'The repository-relative path of the source, used in the citations.',
    },
    source: {
      type: 'string',
      description:
        'The exact source text of the reducer. The verdict and the sha256 are computed over these bytes.',
    },
    replaySource: {
      type: 'string',
      description:
        'Optional bytes read at verification time. When they differ from `source`, a drifted counterexample hop is refused instead of reported.',
    },
    language: {
      type: 'string',
      enum: [...SUPPORTED_LANGUAGES],
      description:
        'Extraction class; defaults to typescript. One verifier and one IR reader are selected together.',
    },
    initial: {
      type: 'string',
      description: 'The initial state, as the reader spells it (e.g. "idle" or "IDLE").',
    },
    invariants: {
      type: 'array',
      description:
        'Caller-declared safety rules. Each has an id and the list of states that must be unreachable. The tool never guesses a rule from code.',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          forbidden: { type: 'array', items: { type: 'string' } },
        },
        required: ['id', 'forbidden'],
      },
    },
    invariantSentences: {
      type: 'object',
      description:
        'Optional human sentences keyed by invariant id, used in the reader report so a finding can be quoted in prose.',
    },
    cap: {
      type: 'number',
      description: 'Optional reachability budget; exceeding it downgrades to budget-exceeded.',
    },
  },
  required: ['machine', 'file', 'source', 'initial', 'invariants'],
};

/** One grounded hop, flattened for an agent that wants to quote the source line. */
export interface GroundedHopView {
  readonly from: string;
  readonly to: string;
  readonly file: string;
  readonly line: number;
  readonly text: string;
}

/** The shape an agent acts on. A structural view of the verdict — never a new verdict. */
export interface VerifyFsmResponse {
  readonly machine: string;
  readonly file: string;
  readonly language: FormalLanguage;
  readonly kind: SourceFsmVerdict['kind'];
  /** True only for a confirmed, replay-grounded finding. False for every downgrade. */
  readonly hasDefect: boolean;
  readonly reachableCount: number | null;
  readonly sourceSha: string;
  readonly violations: readonly {
    readonly invariantId: string;
    readonly counterexample: readonly string[];
    readonly hops: readonly GroundedHopView[];
  }[];
  /** Why the verdict was downgraded, when the gate refused to speak. */
  readonly refusal: Readonly<Record<string, unknown>> | null;
  readonly notes: readonly string[];
}

/**
 * Flatten one delivery into the agent-facing shape. **Pure mapping**: no branch may turn a
 * downgraded verdict into `hasDefect: true`, because `hasDefect` is copied from the delivery, not
 * recomputed. Reachable counts and violations exist only on the two finding-bearing kinds.
 */
export function toVerifyFsmResponse(
  delivery: FormalDelivery,
  language: FormalLanguage,
  identity: { machine: string; file: string },
): VerifyFsmResponse {
  const verdict = delivery.verdict;
  const grounded = verdict.kind === 'confirmed-finding';
  const holds = verdict.kind === 'holds';
  return {
    machine: identity.machine,
    file: identity.file,
    language,
    kind: verdict.kind,
    hasDefect: delivery.hasDefect,
    reachableCount: grounded || holds ? verdict.reachableCount : null,
    sourceSha: delivery.sourceSha,
    violations: grounded
      ? verdict.violations.map((violation) => ({
          invariantId: violation.invariantId,
          counterexample: violation.counterexample,
          hops: violation.groundedHops.map((hop) => ({
            from: hop.from,
            to: hop.to,
            file: hop.anchor.file,
            line: hop.anchor.line,
            text: hop.anchor.text,
          })),
        }))
      : [],
    refusal:
      verdict.kind === 'model-false-positive'
        ? {
            invariantId: verdict.invariantId,
            brokenHop: verdict.brokenHop,
            reason: verdict.reason,
          }
        : verdict.kind === 'disagree'
          ? { reasons: verdict.reasons }
          : verdict.kind === 'budget-exceeded'
            ? { cap: verdict.cap }
            : null,
    notes: [
      'The verdict is replay-grounded: a finding is spoken only when every counterexample hop is still in the source.',
      `Extraction class: ${language}. One cross-check and one replay oracle across all eight languages.`,
    ],
  };
}

/** Validate an invariant object without trusting its shape. Returns a refusal string or null. */
function checkInvariants(value: unknown): value is Array<{ id: string; forbidden: string[] }> {
  if (!Array.isArray(value) || value.length === 0) return false;
  return value.every((entry) => {
    if (typeof entry !== 'object' || entry === null) return false;
    const record = entry as Record<string, unknown>;
    return (
      typeof record['id'] === 'string' &&
      record['id'].length > 0 &&
      Array.isArray(record['forbidden']) &&
      (record['forbidden'] as unknown[]).every((state) => typeof state === 'string')
    );
  });
}

function error(message: string): ToolResult {
  return {
    content: [{ type: 'text', text: JSON.stringify({ error: message }, null, 2) }],
    isError: true,
  };
}

/** Accept an empty string only where a field is optional; the required strings must be non-blank. */
function nonBlank(value: unknown, name: string): string | null {
  if (typeof value !== 'string' || value.trim().length === 0) {
    return `${name} must be a non-empty string`;
  }
  return null;
}

/**
 * Verify a state machine from source: call the single formal entry, then flatten its verdict.
 *
 * **Validation is strict and humdrum on purpose.** The tool never guesses a machine name, a file,
 * an initial state or a rule; a caller that omits one gets an error naming the field, not a
 * plausible default that could be mistaken for a finding about code it never supplied.
 */
export async function verifyFsmToolHandler(args: Record<string, unknown>): Promise<ToolResult> {
  const machineError = nonBlank(args['machine'], 'machine');
  if (machineError) return error(machineError);
  const fileError = nonBlank(args['file'], 'file');
  if (fileError) return error(fileError);
  const sourceError = nonBlank(args['source'], 'source');
  if (sourceError) return error(sourceError);
  const initialError = nonBlank(args['initial'], 'initial');
  if (initialError) return error(initialError);

  const language = (args['language'] ?? 'typescript') as FormalLanguage;
  if (!SUPPORTED_LANGUAGES.includes(language)) {
    return error(`language must be one of: ${SUPPORTED_LANGUAGES.join(', ')}`);
  }

  if (!checkInvariants(args['invariants'])) {
    return error('invariants must be a non-empty array of { id: string, forbidden: string[] }');
  }

  const replaySource = args['replaySource'];
  const cap = args['cap'];
  const invariantSentences = args['invariantSentences'];
  const sentences =
    typeof invariantSentences === 'object' && invariantSentences !== null
      ? (invariantSentences as Record<string, string>)
      : {};

  const machine = args['machine'] as string;
  const file = args['file'] as string;
  const source = args['source'] as string;
  const initial = args['initial'] as string;

  const delivery = deliverFormalVerdict({
    machine,
    file,
    source,
    ...(typeof replaySource === 'string' ? { replaySource } : {}),
    language,
    initial,
    invariants: args['invariants'],
    ...(typeof cap === 'number' && Number.isFinite(cap) ? { cap } : {}),
    toolName: 'code-analyzer',
    toolVersion: '1.0.0',
    invariantSentences: sentences,
  });

  const response = toVerifyFsmResponse(delivery, language, { machine, file });
  return {
    content: [{ type: 'text', text: JSON.stringify(response, null, 2) }],
  };
}

export const verifyFsmTool: McpToolDefinition = {
  name: 'verify_fsm',
  description:
    'Verify that a state-machine reducer obeys caller-declared safety rules. Extracts the reducer from the exact source, checks reachability with two independent engines, and replays every counterexample hop back to the source before speaking a finding. Returns the grounded verdict with source lines, or a refusal when the code has drifted. No model call.',
  inputSchema: formalVerifySchema,
  handler: verifyFsmToolHandler,
};
