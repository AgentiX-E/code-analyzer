// @code-analyzer/verify — a view may change labels, colours and numbered bug-path annotations.
// It may never change the trust class or add a transition. `applyView` is a pure post-processing
// function; the verdict is copied, never recomputed.

export interface ViewViolation {
  readonly counterexample: readonly string[];
}

export interface ViewableVerdict {
  readonly kind: string;
  readonly violations?: readonly ViewViolation[];
}

export interface ViewOptions {
  readonly verdict: ViewableVerdict;
  readonly labels?: Readonly<Record<string, string>>;
  readonly bugPathClass?: boolean;
}

export interface ViewResult {
  readonly chart: string;
  readonly verdictKind: string;
  readonly edgesBefore: number;
  readonly edgesAfter: number;
  readonly labelsApplied: number;
  readonly unchanged: boolean;
}

/** Count transition arrows in emitted Mermaid lines; comments and annotations are ignored. */
export function countEdges(chart: string): number {
  return chart.split('\n').filter((line) => !line.trim().startsWith('%%') && line.includes('-->'))
    .length;
}

function cleanLabel(text: string): string {
  return text.replace(/[\r\n]+/g, ' ').trim();
}

/** Apply human labels and numbered bug-path styling without touching edges or trust class. */
export function applyView(chart: string, options: ViewOptions): ViewResult {
  if (!chart.trimStart().startsWith('stateDiagram')) {
    throw new Error('view input must be a stateDiagram-v2 chart');
  }
  const edgesBefore = countEdges(chart);
  const lines = chart.split('\n');
  let labelsApplied = 0;

  if (options.labels !== undefined) {
    for (const [state, label] of Object.entries(options.labels)) {
      if (state === '[*]') continue;
      lines.push(`    ${state} : ${cleanLabel(label)}`);
      lines.push(`    %% view.label ${state} = ${cleanLabel(label)}`);
      labelsApplied += 1;
    }
  }

  const violations =
    options.verdict.kind === 'confirmed-finding' ? (options.verdict.violations ?? []) : [];
  if (options.bugPathClass === true && violations.length > 0) {
    lines.push('    classDef bugPath fill:#fff0f0,stroke:#e72e3b,stroke-width:2px');
    violations.forEach((violation, index) => {
      const n = index + 1;
      const path = violation.counterexample;
      for (const state of path) lines.push(`    class ${state} bugPath`);
      lines.push(`    %% BUG-${n}: ${path.join(' -> ')}`);
      for (let i = 1; i < path.length; i += 1) {
        lines.push(`    %% BUG-${n}.${i}: ${path[i - 1]} -> ${path[i]}`);
      }
    });
  }

  const rendered = lines.join('\n');
  const edgesAfter = countEdges(rendered);
  return {
    chart: rendered,
    verdictKind: options.verdict.kind,
    edgesBefore,
    edgesAfter,
    labelsApplied,
    unchanged: edgesBefore === edgesAfter,
  };
}
