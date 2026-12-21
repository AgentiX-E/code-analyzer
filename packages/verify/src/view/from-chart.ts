// @code-analyzer/verify — `fromChart` turns an accepted statechart back into a machine skeleton so a
// checker can run it. The reverse direction never invents states or transitions: it reads exactly the
// arrows present in the chart.

import { parseStateChart } from './projected-graph.js';

import type { FsmIr, FsmTransition } from '@code-analyzer/intelligence';

/** Convert a Mermaid statechart into the in-repo finite-state IR (invariants are added by the caller). */
export function fromChart(chart: string, name = 'from-chart'): FsmIr {
  const parsed = parseStateChart(chart);
  if (parsed.initial.length === 0) {
    throw new Error('chart declares no initial state ([*] --> state)');
  }
  const transitions: FsmTransition[] = parsed.transitions
    .filter((t) => t.from !== '[*]')
    .map((t) => ({ from: t.from, to: t.to, label: t.label }));
  return {
    name,
    initial: parsed.initial,
    states: [...parsed.states],
    transitions,
    invariants: [],
  };
}
