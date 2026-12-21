// @code-analyzer/verify — themes are presentation only. A theme rewrites colours and adds a comment
// marker; it never changes the chart grammar, states, transitions or trust class.

import { parseStateChart } from './projected-graph.js';

export type ThemeName = 'default' | 'blueprint' | 'sketch';

const THEMES: Readonly<Record<ThemeName, { readonly accent: string; readonly fill: string }>> = {
  default: { accent: '#58a6ff', fill: '#161b22' },
  blueprint: { accent: '#2f6feb', fill: '#eef5ff' },
  sketch: { accent: '#9a6700', fill: '#fff8c5' },
};

/** Apply one supported theme and verify the grammar still parses. */
export function applyTheme(chart: string, theme: ThemeName): string {
  const palette = THEMES[theme];
  if (palette === undefined) throw new Error(`unknown theme '${String(theme)}'`);
  const lines = chart.split('\n');
  lines.splice(1, 0, `    %% theme: ${theme}`);
  lines.push(`    classDef viewTheme fill:${palette.fill},stroke:${palette.accent}`);
  const themed = lines.join('\n');
  // A theme that broke parsing would be a visual change that destroyed the checked object.
  parseStateChart(themed);
  return themed;
}
