// @code-analyzer/verify — assumptions are registered, numbered and anchored to source bytes.
//
// "An unregistered assumption is a theorem obtained for free." The scanner reads explicit `TRUSTED:`
// annotations from comments and refuses to infer a business rule from a token. Assumptions the code
// cannot guarantee carry the `(!)` mark so a reader sees which ones are still obligations.

export interface AssumptionDecl {
  readonly text: string;
  readonly line: number;
  readonly guaranteed?: boolean;
}

export interface RegisteredAssumption {
  readonly n: number;
  readonly text: string;
  readonly file: string;
  readonly line: number;
  readonly anchorText: string;
  readonly unguaranteed: boolean;
  readonly mark: '' | '(!)';
}

/**
 * Read one `TRUSTED:` comment without a regular expression.
 *
 * The previous pattern (`^\s*(?:\/\/|#|\/\*+|--)\s*TRUSTED:\s*(.+?)\s*(?:\*\/)?$`) was
 * linear-looking but backtracked polynomially on long runs of comment markers or spaces (CodeQL
 * js/polynomial-redos); this scanner walks the line once.
 */
function parseTrustedAnnotation(raw: string): string | undefined {
  const lead = raw.trimStart();
  let rest: string;
  if (lead.startsWith('//')) rest = lead.slice(2);
  else if (lead.startsWith('#')) rest = lead.slice(1);
  else if (lead.startsWith('/*')) {
    let index = 2;
    while (lead[index] === '*') index += 1;
    rest = lead.slice(index);
  } else if (lead.startsWith('--')) rest = lead.slice(2);
  else return undefined;
  const trimmed = rest.trimStart();
  if (!trimmed.startsWith('TRUSTED:')) return undefined;
  let text = trimmed.slice('TRUSTED:'.length).trim();
  if (text.endsWith('*/')) text = text.slice(0, -2).trimEnd();
  return text.length === 0 ? undefined : text;
}

function makeAssumption(
  n: number,
  file: string,
  line: number,
  text: string,
  anchorText: string,
  guaranteed: boolean,
): RegisteredAssumption {
  const unguaranteed = !guaranteed;
  return {
    n,
    text,
    file,
    line,
    anchorText,
    unguaranteed,
    mark: unguaranteed ? '(!)' : '',
  };
}

/** Parse explicit `TRUSTED:` annotations from source; `declared` entries are appended in order. */
export function assumptionsFromSource(
  source: string,
  file: string,
  declared: readonly AssumptionDecl[] = [],
): readonly RegisteredAssumption[] {
  const lines = source.split('\n');
  const out: RegisteredAssumption[] = [];
  lines.forEach((raw, index) => {
    const text = parseTrustedAnnotation(raw);
    if (text !== undefined) {
      out.push(makeAssumption(out.length + 1, file, index + 1, text, raw.trim(), true));
    }
  });
  for (const decl of declared) {
    const anchor = lines[decl.line - 1]?.trim() ?? '';
    out.push(
      makeAssumption(out.length + 1, file, decl.line, decl.text, anchor, decl.guaranteed ?? false),
    );
  }
  return out;
}

/** Small mutable register that assigns sequence numbers on add and renders one line per assumption. */
export class AssumptionsRegister {
  private readonly items: RegisteredAssumption[] = [];

  add(input: Omit<RegisteredAssumption, 'n'>): RegisteredAssumption {
    const item = { ...input, n: this.items.length + 1 };
    this.items.push(item);
    return item;
  }

  all(): readonly RegisteredAssumption[] {
    return [...this.items];
  }

  render(): string {
    return this.items
      .map((a) => `A${a.n} ${a.file}:${a.line} ${a.text}${a.mark ? ` ${a.mark}` : ''}`)
      .join('\n');
  }
}
