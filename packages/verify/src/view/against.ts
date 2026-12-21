// @code-analyzer/verify — `--against` compares a declared specification, its rendered chart and its
// SARIF result. Disagreement is reported with every broken invariant named; an empty issue list is the
// only passing result.

import { parseStateChart } from './projected-graph.js';

export interface SpecSnapshot {
  readonly initial: string;
  readonly states?: readonly string[];
  readonly transitions?: readonly { readonly from: string; readonly to: string }[];
  readonly invariantIds: readonly string[];
}

export interface SarifShape {
  readonly runs: readonly { readonly results: readonly { readonly ruleId: string }[] }[];
}

export interface AgainstReport {
  readonly ok: boolean;
  readonly issues: readonly string[];
  readonly stateCount: number;
  readonly edgeCount: number;
  readonly ruleCount: number;
}

/** Audit chart, spec and SARIF against one another without re-deriving a verdict. */
export function against(spec: SpecSnapshot, chart: string, sarif: SarifShape): AgainstReport {
  const parsed = parseStateChart(chart);
  const issues: string[] = [];
  if (parsed.initial !== spec.initial) {
    issues.push(`initial state differs: chart='${parsed.initial}' spec='${spec.initial}'`);
  }
  if (spec.states !== undefined) {
    const declared = new Set(spec.states);
    for (const state of parsed.states) {
      if (!declared.has(state)) issues.push(`chart state '${state}' is not declared in spec`);
    }
  }
  if (spec.transitions !== undefined) {
    const declared = new Set(spec.transitions.map((t) => `${t.from}->${t.to}`));
    for (const t of parsed.transitions) {
      if (t.from === '[*]') continue;
      if (!declared.has(`${t.from}->${t.to}`)) {
        issues.push(`chart transition ${t.from}->${t.to} is not declared in spec`);
      }
    }
  }
  const rules = new Set(spec.invariantIds);
  let results = 0;
  for (const run of sarif.runs) {
    for (const result of run.results) {
      results += 1;
      if (!rules.has(result.ruleId)) {
        issues.push(`SARIF rule '${result.ruleId}' is not declared in spec`);
      }
    }
  }
  if (spec.invariantIds.length === 0 && results > 0) {
    issues.push('SARIF carries results although the spec declares no invariants');
  }
  return {
    ok: issues.length === 0,
    issues,
    stateCount: parsed.states.length,
    edgeCount: parsed.transitions.filter((t) => t.from !== '[*]').length,
    ruleCount: rules.size,
  };
}
