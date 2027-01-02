// @code-analyzer/intelligence — the facts-to-prose contract and its verifier
//
// **A model may phrase a step; it may not invent one.** The LLM receives a fact pack (the subject, its kind and file,
// the cited lines, its neighbours, its edge counts and the evidence lines) and returns claims with citations. Six
// rules decide what survives, and every rule is mechanical so the result is the same on every machine:
//
//   R1 every claim cites at least one fact present in the pack;
//   R2 no identifier, path or symbol may appear unless it is in the pack;
//   R3 every number must equal a number in the pack;
//   R4 a capability verb ("handles", "supports", ...) needs a matching evidence line;
//   R5 at most two sentences and sixty words per claim — a third sentence is truncated, an over-long claim is dropped;
//   R6 a dropped claim is counted; a step with no surviving claim renders the deterministic three-sentence template.
//
// The template is also the default: prose is opt-in and costs a model call only when asked for, so a cold page never
// calls a model.

/** One cited fact as prose verification reads it. */
export interface ProseFact {
  readonly filePath: string;
  readonly line: number;
  readonly symbol?: string;
}

/** The only material a model may phrase, for one step or one node. */
export interface FactPack {
  readonly subject: string;
  readonly kind: string;
  readonly filePath: string | null;
  readonly facts: readonly ProseFact[];
  readonly identifiers: readonly string[];
  readonly numbers: readonly number[];
  readonly evidenceLines: readonly string[];
  readonly fanIn: number;
  readonly fanOut: number;
  readonly neighbors: readonly string[];
}

/** Input to `buildFactPack`. Only the graph facts are required; the lists are derived. */
export interface FactPackInput {
  readonly subject: string;
  readonly kind: string;
  readonly filePath: string | null;
  readonly facts: readonly ProseFact[];
  readonly neighbors: readonly string[];
  readonly fanIn: number;
  readonly fanOut: number;
  readonly identifiers?: readonly string[];
  readonly evidenceLines?: readonly string[];
  readonly extraNumbers?: readonly number[];
}

/** Why a claim was dropped. */
export type DropReason =
  | 'empty'
  | 'no-citation'
  | 'unknown-citation'
  | 'unknown-identifier'
  | 'unknown-number'
  | 'unsupported-capability'
  | 'too-long';

/** A claim as a model returned it. */
export interface ProseClaimInput {
  readonly text: string;
  readonly cites: readonly { readonly filePath: string; readonly line: number }[];
}

/** A claim that survived every rule. */
export interface VerifiedClaim {
  readonly text: string;
  readonly cites: readonly ProseFact[];
}

/** A claim that was dropped, with the rule that dropped it. */
export interface DroppedClaim {
  readonly text: string;
  readonly reason: DropReason;
}

/** The verified prose of one step, the claims that survived, the claims dropped and the template flag. */
export interface ProseResult {
  readonly text: string;
  readonly claims: readonly VerifiedClaim[];
  readonly dropped: readonly DroppedClaim[];
  readonly dropRate: number;
  readonly usedTemplate: boolean;
}

/** Capability and intent verbs that may only appear when an evidence line contains them (R4). */
export const CAPABILITY_VERBS: readonly string[] = [
  'handles',
  'supports',
  'implements',
  'provides',
  'manages',
  'authenticates',
  'authorizes',
  'encrypts',
  'validates',
  'persists',
];

export const MAX_CLAIM_SENTENCES = 2;
export const MAX_CLAIM_WORDS = 60;

const PATH_PATTERN =
  /[A-Za-z0-9_./-]+\.(?:tsx?|jsx?|mjs|cjs|py|java|kt|kts|go|rs|rb|php|cs|cpp|cc|hpp|h|c|swift|json|ya?ml|toml|md|xml|sql)\b/g;
const BACKTICK_PATTERN = /`([^`]+)`/g;
const NUMBER_PATTERN = /\d+(?:\.\d+)?/g;

function basename(filePath: string): string {
  const parts = filePath.split('/');
  return parts[parts.length - 1] as string;
}

function addPath(target: Set<string>, filePath: string | null): void {
  if (filePath === null || filePath === '') return;
  target.add(filePath);
  target.add(basename(filePath));
}

/** Build the fact pack. Every identifier, number and line the verifier will allow comes from here. */
export function buildFactPack(input: FactPackInput): FactPack {
  const identifiers = new Set<string>();
  identifiers.add(input.subject);
  identifiers.add(input.kind);
  addPath(identifiers, input.filePath);
  for (const fact of input.facts) {
    addPath(identifiers, fact.filePath);
    if (fact.symbol !== undefined) identifiers.add(fact.symbol);
  }
  for (const neighbor of input.neighbors) identifiers.add(neighbor);
  for (const extra of input.identifiers ?? []) identifiers.add(extra);
  const numbers = new Set<number>([input.fanIn, input.fanOut]);
  for (const fact of input.facts) numbers.add(fact.line);
  for (const extra of input.extraNumbers ?? []) numbers.add(extra);
  return {
    subject: input.subject,
    kind: input.kind,
    filePath: input.filePath,
    facts: input.facts,
    identifiers: [...identifiers],
    numbers: [...numbers],
    evidenceLines: input.evidenceLines ?? [],
    fanIn: input.fanIn,
    fanOut: input.fanOut,
    neighbors: input.neighbors,
  };
}

function splitSentences(text: string): string[] {
  return text
    .split(/(?<=[.!?])\s+/)
    .map((sentence) => sentence.trim())
    .filter((sentence) => sentence.length > 0);
}

/** At most two sentences, joined by one space (R5). */
function trimSentences(text: string): string {
  return splitSentences(text).slice(0, MAX_CLAIM_SENTENCES).join(' ');
}

function unknownIdentifier(text: string, pack: FactPack): string | null {
  const allowed = new Set(pack.identifiers);
  const backticked = [...text.matchAll(BACKTICK_PATTERN)].map((match) =>
    (match[1] as string).replace(/\(\)$/, ''),
  );
  const paths = [...text.matchAll(PATH_PATTERN)].map((match) => match[0]);
  for (const token of [...backticked, ...paths]) {
    if (!allowed.has(token)) return token;
  }
  return null;
}

function unknownNumber(text: string, pack: FactPack): string | null {
  const allowed = new Set(pack.numbers.map((value) => String(value)));
  const stripped = text.replace(BACKTICK_PATTERN, ' ').replace(PATH_PATTERN, ' ');
  for (const match of stripped.matchAll(NUMBER_PATTERN)) {
    if (!allowed.has(match[0])) return match[0];
  }
  return null;
}

function unsupportedCapability(text: string, pack: FactPack): string | null {
  const lower = text.toLowerCase();
  for (const verb of CAPABILITY_VERBS) {
    const pattern = new RegExp(`\\b${verb}\\b`);
    if (!pattern.test(lower)) continue;
    const supported = pack.evidenceLines.some((line) => pattern.test(line.toLowerCase()));
    if (!supported) return verb;
  }
  return null;
}

/**
 * One name as an inline code span. **A name is data, and a backtick inside it would close the span it is quoted in**:
 * a Markdown heading in a repository's index is named ``\`architecture-delta\`: what a change adds``, and quoting that
 * name in single backticks left two spans unbalanced and turned the rest of the sentence into code. The characters
 * that would end the span are dropped from the quoted form, and the prose verifier compares identifiers the same way.
 */
export function plainQuoted(name: string): string {
  return name.split('`').join('');
}

/** A name wrapped in inline code with its quote characters neutralised. */
export function codeSpan(name: string): string {
  return `\`${plainQuoted(name)}\``;
}

/**
 * **The longest neighbour name a template sentence quotes.** A Markdown heading is a node in the graph, so a
 * repository whose README carries paragraph-length headings produced a second sentence 140 words long and a
 * three-neighbour list of 300 characters: the fact was true and the prose was unreadable. A name longer than this is
 * clipped to a single flat line and an ellipsis, so the sentence keeps its shape and still names the neighbour.
 */
export const TEMPLATE_NAME_LIMIT = 32;

/**
 * The display form of a quoted name: one flat line, and a **sentence-like** name clipped to the template limit with an
 * ellipsis. An identifier or a path carries no spaces and is never clipped — its length is not what made the sentence
 * unreadable, and a truncated identifier is a different identifier.
 */
export function quoteName(name: string): string {
  const flat = plainQuoted(name).replace(/\s+/g, ' ').trim();
  if (flat.includes(' ') && flat.length > TEMPLATE_NAME_LIMIT) {
    return `${flat.slice(0, TEMPLATE_NAME_LIMIT - 1)}…`;
  }
  return flat;
}

/**
 * R6: the deterministic three-sentence template. It is what a reader sees when no prose was asked for and what
 * survives when every claim was dropped, so it must stand on its own and cite what the graph actually holds.
 */
export function renderTemplate(pack: FactPack): string {
  const where = pack.filePath === null ? '' : ` in ${codeSpan(pack.filePath)}`;
  const first = `What it is: ${pack.kind.toLowerCase()} ${codeSpan(pack.subject)}${where}.`;
  const shown = [...new Set(pack.neighbors)].slice(0, 3).map((name) => `\`${quoteName(name)}\``);
  const including = shown.length === 0 ? '' : `, including ${shown.join(', ')}`;
  const second = `What it connects to: ${pack.fanIn} inbound and ${pack.fanOut} outbound edges${including}.`;
  const fact = pack.facts[0];
  const third =
    fact === undefined
      ? 'Where to look: no line evidence in the graph.'
      : `Where to look: ${codeSpan(fact.filePath)} line ${fact.line}.`;
  return `${first} ${second} ${third}`;
}

/**
 * Apply R1–R6 to a model's claims. A non-empty claim that breaks any rule is dropped and recorded with its reason;
 * if nothing survives, or nothing was supplied, the template is the answer and `usedTemplate` says so.
 */
export function verifyProseClaims(claims: readonly ProseClaimInput[], pack: FactPack): ProseResult {
  const surviving: VerifiedClaim[] = [];
  const dropped: DroppedClaim[] = [];
  for (const claim of claims) {
    const text = trimSentences(claim.text.trim());
    if (text.length === 0) {
      dropped.push({ text: claim.text, reason: 'empty' });
      continue;
    }
    if (claim.cites.length === 0) {
      dropped.push({ text, reason: 'no-citation' });
      continue;
    }
    const resolved: ProseFact[] = [];
    let unresolved = false;
    for (const cite of claim.cites) {
      const fact = pack.facts.find(
        (candidate) => candidate.filePath === cite.filePath && candidate.line === cite.line,
      );
      if (fact === undefined) {
        unresolved = true;
        break;
      }
      resolved.push(fact);
    }
    if (unresolved) {
      dropped.push({ text, reason: 'unknown-citation' });
      continue;
    }
    if (text.split(/\s+/).length > MAX_CLAIM_WORDS) {
      dropped.push({ text, reason: 'too-long' });
      continue;
    }
    if (unknownIdentifier(text, pack) !== null) {
      dropped.push({ text, reason: 'unknown-identifier' });
      continue;
    }
    if (unknownNumber(text, pack) !== null) {
      dropped.push({ text, reason: 'unknown-number' });
      continue;
    }
    if (unsupportedCapability(text, pack) !== null) {
      dropped.push({ text, reason: 'unsupported-capability' });
      continue;
    }
    surviving.push({ text, cites: resolved });
  }
  const total = claims.length;
  return {
    text:
      surviving.length === 0
        ? renderTemplate(pack)
        : surviving.map((claim) => claim.text).join(' '),
    claims: surviving,
    dropped,
    dropRate: total === 0 ? 0 : dropped.length / total,
    usedTemplate: surviving.length === 0,
  };
}
