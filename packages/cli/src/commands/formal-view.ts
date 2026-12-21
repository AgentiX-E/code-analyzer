// @code-analyzer/cli — R-300: `formal view` and `formal from-chart`, the CLI surface over the R-299
// projection layer.
//
// **Why this exists.** R-299 built the verification obligation runtime and its projected views, and
// the R-204/R-205 commands exposed the gated verdict and its PR annotations. A reviewer still could
// not project the checked statechart, audit it against the spec and SARIF, compare two gated
// deliverables or turn an accepted chart back into a machine from the terminal. These two
// subcommands close that gap without re-deriving any verdict: `formal view` runs the same
// `runFormalVerify` gate, feeds its delivery to `applyView`, an optional theme, `--against` and
// `--fixed`, and prints the resulting chart/report; `formal from-chart` reads exactly the arrows in
// an accepted chart and emits the finite-state machine skeleton.
//
// **Anti-fabrication survives the surface.** A view never adds an edge and never changes the
// verdict: `view.unchanged` and `view.verdictKind` are reported beside the chart. `--against` exits
// 1 when the chart, spec and SARIF disagree. A malformed chart or baseline is refused with an
// actionable error, not a guessed model. No LLM, no network, no new MCP tool.

import { applyTheme, applyView, against, fixed, fromChart } from '@code-analyzer/verify';
import { Command } from 'commander';

import { FORMAL_EXIT_ERROR, FORMAL_EXIT_OK, parseFormalSpec, runFormalVerify } from './formal.js';

import type { FormalCommandIo, FormalSpec } from './formal.js';
import type { FormalDelivery } from '@code-analyzer/intelligence';
import type {
  AgainstReport,
  FixedInput,
  FixedReport,
  SpecSnapshot,
  ThemeName,
  ViewResult,
} from '@code-analyzer/verify';

/** The JSON shape `formal view --format json` writes. */
export const FORMAL_VIEW_SCHEMA = 'code-analyzer/formal-view/1';
/** The JSON shape `formal from-chart --format json` writes. */
export const FROM_CHART_SCHEMA = 'code-analyzer/from-chart/1';

export type FormalViewFormat = 'text' | 'json';

export interface FormalViewOptions {
  readonly labels?: string;
  readonly theme?: string;
  readonly against?: string;
  readonly fixed?: string;
  readonly format?: string;
  readonly output?: string;
}

export interface FormalFromChartOptions {
  readonly machine?: string;
  readonly format?: string;
  readonly output?: string;
}

export interface FormalViewResult {
  readonly ok: boolean;
  readonly exitCode: number;
  readonly error?: string;
  readonly verdictKind?: string;
  readonly verdict?: FormalDelivery['verdict'];
  readonly view?: ViewResult;
  readonly theme?: string;
  readonly against?: AgainstReport;
  readonly fixed?: FixedReport;
}

export interface FormalFromChartResult {
  readonly ok: boolean;
  readonly exitCode: number;
  readonly error?: string;
  readonly machine?: string;
  readonly initial?: string;
  readonly states?: readonly string[];
  readonly transitions?: readonly {
    readonly from: string;
    readonly to: string;
    readonly label: string;
  }[];
}

function failView(error: string): FormalViewResult {
  return { ok: false, exitCode: FORMAL_EXIT_ERROR, error };
}

function messageOf(error: unknown): string {
  return (error as Error).message;
}

function isThemeName(value: string): value is ThemeName {
  return value === 'default' || value === 'blueprint' || value === 'sketch';
}

function parseLabels(bytes: string): Readonly<Record<string, string>> {
  const parsed: unknown = JSON.parse(bytes);
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error('labels file must be a JSON object');
  }
  const labels: Record<string, string> = {};
  for (const [state, label] of Object.entries(parsed as Record<string, unknown>)) {
    if (typeof label !== 'string') throw new Error(`label for '${state}' must be a string`);
    labels[state] = label;
  }
  return labels;
}

function parseBaseline(bytes: string): FixedInput['verdict'] {
  const parsed: unknown = JSON.parse(bytes);
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error('baseline must be a JSON object');
  }
  const record = parsed as Record<string, unknown>;
  const nested = record['delivery'];
  const candidate =
    record['verdict'] ??
    (typeof nested === 'object' && nested !== null
      ? (nested as Record<string, unknown>)['verdict']
      : undefined);
  if (
    typeof candidate !== 'object' ||
    candidate === null ||
    typeof (candidate as Record<string, unknown>)['kind'] !== 'string'
  ) {
    throw new Error("baseline must contain a verdict with a string 'kind'");
  }
  return candidate as FixedInput['verdict'];
}

function parseSnapshot(bytes: string): SpecSnapshot {
  const parsed: unknown = JSON.parse(bytes);
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error('snapshot must be a JSON object');
  }
  const record = parsed as Record<string, unknown>;
  const initial = record['initial'];
  const invariantIds = record['invariantIds'];
  if (typeof initial !== 'string') throw new Error("snapshot is missing string 'initial'");
  if (
    !Array.isArray(invariantIds) ||
    !invariantIds.every((id): id is string => typeof id === 'string')
  ) {
    throw new Error("snapshot is missing string array 'invariantIds'");
  }
  const states = record['states'];
  let declaredStates: readonly string[] | undefined;
  if (states !== undefined) {
    if (!Array.isArray(states) || !states.every((s): s is string => typeof s === 'string')) {
      throw new Error("snapshot 'states' must be a string array");
    }
    declaredStates = states;
  }
  const transitions = record['transitions'];
  let declaredTransitions: readonly { readonly from: string; readonly to: string }[] | undefined;
  if (transitions !== undefined) {
    if (!Array.isArray(transitions)) throw new Error("snapshot 'transitions' must be an array");
    const parsedTransitions: { from: string; to: string }[] = [];
    for (const entry of transitions) {
      if (typeof entry !== 'object' || entry === null) {
        throw new Error("snapshot transitions need string 'from' and 'to'");
      }
      const from = (entry as Record<string, unknown>)['from'];
      const to = (entry as Record<string, unknown>)['to'];
      if (typeof from !== 'string' || typeof to !== 'string') {
        throw new Error("snapshot transitions need string 'from' and 'to'");
      }
      parsedTransitions.push({ from, to });
    }
    declaredTransitions = parsedTransitions;
  }
  return {
    initial,
    invariantIds,
    ...(declaredStates === undefined ? {} : { states: declaredStates }),
    ...(declaredTransitions === undefined ? {} : { transitions: declaredTransitions }),
  };
}

/**
 * Run the gated verdict once and project its chart. Every option is applied to the already-decided
 * delivery: labels and bug paths through `applyView`, presentation through `applyTheme`, audit
 * through `against` and the repair delta through `fixed`. Nothing is re-verified.
 */
export function runFormalView(
  spec: FormalSpec,
  readFile: (path: string) => string,
  opts: FormalViewOptions = {},
): FormalViewResult {
  const verified = runFormalVerify(spec, readFile);
  if (!verified.ok) return failView(verified.error as string);
  const delivery = verified.delivery as FormalDelivery;

  let labels: Readonly<Record<string, string>> | undefined;
  if (opts.labels !== undefined) {
    try {
      labels = parseLabels(readFile(opts.labels));
    } catch (error) {
      return failView(`labels: ${messageOf(error)}`);
    }
  }
  const base = applyView(delivery.chart, {
    verdict: delivery.verdict,
    ...(labels === undefined ? {} : { labels }),
    bugPathClass: true,
  });

  let chart = base.chart;
  let theme: ThemeName | undefined;
  if (opts.theme !== undefined) {
    if (!isThemeName(opts.theme)) return failView(`unknown theme '${opts.theme}'`);
    theme = opts.theme;
    chart = applyTheme(chart, theme);
  }
  const view: ViewResult = { ...base, chart };

  let audit: AgainstReport | undefined;
  if (opts.against !== undefined) {
    let snapshot: SpecSnapshot;
    try {
      snapshot = parseSnapshot(readFile(opts.against));
    } catch (error) {
      return failView(`against: ${messageOf(error)}`);
    }
    audit = against(snapshot, chart, delivery.sarif);
  }

  let repair: FixedReport | undefined;
  if (opts.fixed !== undefined) {
    try {
      repair = fixed(
        { verdict: parseBaseline(readFile(opts.fixed)) },
        { verdict: delivery.verdict },
      );
    } catch (error) {
      return failView(`fixed: ${messageOf(error)}`);
    }
  }

  const exitCode = audit !== undefined && !audit.ok ? FORMAL_EXIT_ERROR : verified.exitCode;
  return {
    ok: true,
    exitCode,
    verdictKind: delivery.verdict.kind,
    verdict: delivery.verdict,
    view,
    ...(theme === undefined ? {} : { theme }),
    ...(audit === undefined ? {} : { against: audit }),
    ...(repair === undefined ? {} : { fixed: repair }),
  };
}

/** Format one projected run for the terminal or a workflow. */
export function formatFormalViewResult(result: FormalViewResult, format: FormalViewFormat): string {
  if (format === 'json') {
    if (!result.ok) {
      return JSON.stringify(
        { schema: FORMAL_VIEW_SCHEMA, ok: false, exitCode: result.exitCode, error: result.error },
        null,
        2,
      );
    }
    return JSON.stringify(
      {
        schema: FORMAL_VIEW_SCHEMA,
        ok: true,
        exitCode: result.exitCode,
        verdictKind: result.verdictKind,
        verdict: result.verdict,
        view: result.view,
        ...(result.theme === undefined ? {} : { theme: result.theme }),
        ...(result.against === undefined ? {} : { against: result.against }),
        ...(result.fixed === undefined ? {} : { fixed: result.fixed }),
      },
      null,
      2,
    );
  }
  if (!result.ok) return `ERROR: ${result.error as string}`;
  const view = result.view as ViewResult;
  const lines = [
    `VIEW ${result.verdictKind as string}: edges ${view.edgesBefore} -> ${view.edgesAfter}, unchanged=${view.unchanged}, labels=${view.labelsApplied}`,
  ];
  if (result.theme !== undefined) lines.push(`theme: ${result.theme}`);
  if (result.against !== undefined) {
    const audit = result.against;
    lines.push(
      `against: ok=${audit.ok} states=${audit.stateCount} edges=${audit.edgeCount} rules=${audit.ruleCount}`,
    );
    for (const issue of audit.issues) lines.push(`  issue: ${issue}`);
  }
  if (result.fixed !== undefined) {
    const repair = result.fixed;
    lines.push(
      `fixed: ${repair.beforeKind} (${repair.beforeDefects}) -> ${repair.afterKind} (${repair.afterDefects}), resolved=${repair.resolved}, introduced=${repair.introduced}`,
    );
  }
  lines.push('--- chart ---', view.chart);
  return lines.join('\n');
}

/** Convert an accepted statechart into the finite-state machine skeleton without inventing edges. */
export function runFormalFromChart(chart: string, machine: string): FormalFromChartResult {
  try {
    const ir = fromChart(chart, machine);
    return {
      ok: true,
      exitCode: FORMAL_EXIT_OK,
      machine: ir.name,
      initial: ir.initial,
      states: ir.states,
      transitions: ir.transitions,
    };
  } catch (error) {
    return { ok: false, exitCode: FORMAL_EXIT_ERROR, error: messageOf(error) };
  }
}

export function formatFromChartResult(
  result: FormalFromChartResult,
  format: FormalViewFormat,
): string {
  if (format === 'json') {
    if (!result.ok) {
      return JSON.stringify(
        { schema: FROM_CHART_SCHEMA, ok: false, exitCode: result.exitCode, error: result.error },
        null,
        2,
      );
    }
    return JSON.stringify(
      {
        schema: FROM_CHART_SCHEMA,
        ok: true,
        exitCode: result.exitCode,
        machine: result.machine,
        initial: result.initial,
        states: result.states,
        transitions: result.transitions,
      },
      null,
      2,
    );
  }
  if (!result.ok) return `ERROR: ${result.error as string}`;
  return [
    `FROM-CHART ${result.machine as string}: initial=${result.initial as string}, states=${(result.states as readonly string[]).length}, transitions=${(result.transitions as readonly unknown[]).length}`,
    ...(result.states as readonly string[]).map((state) => `  state: ${state}`),
  ].join('\n');
}

function readSpec(specPath: string, io: FormalCommandIo): FormalSpec | undefined {
  try {
    if (!io.exists(specPath)) throw new Error(`spec file not found: ${specPath}`);
    return parseFormalSpec(io.readFile(specPath));
  } catch (error) {
    io.stderr(`[code-analyzer] ${messageOf(error)}\n`);
    io.exit(FORMAL_EXIT_ERROR);
    return undefined;
  }
}

/** The whole `formal view` action with injected IO seams. */
export function executeFormalView(
  specPath: string,
  opts: FormalViewOptions,
  io: FormalCommandIo,
): void {
  const spec = readSpec(specPath, io);
  if (spec === undefined) return;
  const format = opts.format ?? 'text';
  if (format !== 'text' && format !== 'json') {
    io.stderr(`[code-analyzer] unsupported format '${format}'\n`);
    io.exit(FORMAL_EXIT_ERROR);
    return;
  }
  const result = runFormalView(spec, io.readFile, opts);
  const output = formatFormalViewResult(result, format);
  if (opts.output === undefined) io.stdout(`${output}\n`);
  else io.writeFile(opts.output, `${output}\n`);
  io.exit(result.exitCode);
}

/** The whole `formal from-chart` action with injected IO seams. */
export function executeFormalFromChart(
  chartPath: string,
  opts: FormalFromChartOptions,
  io: FormalCommandIo,
): void {
  let chart: string;
  try {
    if (!io.exists(chartPath)) throw new Error(`chart file not found: ${chartPath}`);
    chart = io.readFile(chartPath);
  } catch (error) {
    io.stderr(`[code-analyzer] ${messageOf(error)}\n`);
    io.exit(FORMAL_EXIT_ERROR);
    return;
  }
  const format = opts.format ?? 'json';
  if (format !== 'text' && format !== 'json') {
    io.stderr(`[code-analyzer] unsupported format '${format}'\n`);
    io.exit(FORMAL_EXIT_ERROR);
    return;
  }
  const result = runFormalFromChart(chart, opts.machine ?? 'from-chart');
  const output = formatFromChartResult(result, format);
  if (opts.output === undefined) io.stdout(`${output}\n`);
  else io.writeFile(opts.output, `${output}\n`);
  io.exit(result.exitCode);
}

export function createFormalViewCommand(io: FormalCommandIo): Command {
  return new Command('view')
    .description('Project, theme, audit and diff a gated formal verdict (R-300)')
    .argument('<spec>', 'path to a code-analyzer/formal-spec/1 JSON file')
    .option('--labels <path>', 'JSON object mapping state ids to display labels')
    .option('--theme <theme>', 'Presentation theme: default, blueprint or sketch')
    .option('--against <snapshot>', 'Snapshot JSON to audit the chart and SARIF against')
    .option('--fixed <path>', 'Previous verify/view JSON result to compare against')
    .option('-f, --format <format>', 'Output format: text or json', 'text')
    .option('-o, --output <path>', 'Write the result to a file instead of stdout')
    .action((specPath: string, opts: FormalViewOptions) => {
      executeFormalView(specPath, opts, io);
    });
}

export function createFormalFromChartCommand(io: FormalCommandIo): Command {
  return new Command('from-chart')
    .description('Turn an accepted statechart back into a finite-state machine skeleton (R-300)')
    .argument('<chart>', 'path to a stateDiagram-v2 file')
    .option('--machine <name>', 'Machine name stamped on the emitted IR')
    .option('-f, --format <format>', 'Output format: json or text', 'json')
    .option('-o, --output <path>', 'Write the result to a file instead of stdout')
    .action((chartPath: string, opts: FormalFromChartOptions) => {
      executeFormalFromChart(chartPath, opts, io);
    });
}
