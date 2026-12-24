#!/usr/bin/env node
// @code-analyzer — The EMSE 2025 architecture-recovery bar, recomputed from its own replication package at $0
//
// **The external corpus the architecture line has been pointing at since R-277.** The EMSE 2025 article *Comparison
// of static analysis architecture recovery tools for microservice applications* (DOI 10.1007/s10664-025-10686-2)
// publishes a replication package with seventeen microservice applications, their textual data-flow-diagram ground
// truth and the per-item correctness records of seven executable recovery tools. Every earlier architecture reading in
// this repository ran on our own fixtures or on PolyEats; this instrument brings the field's own comparison into the
// repository so the next device can be scored against a bar someone else published.
//
// **What it reads, and what it refuses to invent.** Two file families of the pinned package are read:
//
//   - `tool_comparison/groundtruth_textual/<application>.txt`: the ground-truth DFD in its three sections, Components,
//     Connections and Endpoints. Counts only reach the artifact - the gold text is never copied into this repository.
//   - `tool_comparison/results/recovery_correctness/processed_results/<tool>/<application>-<tool>-processed.txt`:
//     for every ground-truth item whether the tool recovered it (`TP`), missed it (`FN`) or was not evaluated on it
//     (`/`), the endpoint counts as `TP(n)` / `FN(n)` / `FP(n)`, and the false positives the authors enumerated in the
//     `FP` block (connections by their arrow, components by name; `attack-graph-generator` writes its extra edges with
//     ` - ` instead of ` -> `).
//
// **Three things it publishes:**
//
// 1. **The corpus profile**: seventeen applications and the size of their gold DFDs (components, connections, endpoints).
// 2. **The seven published tool rows**: precision, recall and F1 per dimension and combined, as micro averages over the
//    applications each tool was actually evaluated on; coverage is printed beside the row because the tools did not
//    all run on all seventeen applications.
// 3. **The bar**: the best single tool by combined F1, which the next device is measured against. The paper's
//    four-tool combination is not recomputed here because its protocol is not the per-item record shipped beside it.
// 4. **Our recovery arm**: when `analyzed_applications/` is staged beside the ground truth, the Spring/JVM recovery
//    runs on all seventeen applications and is scored by the same sets, rates and combined definition.
//
// **Our own arm on the same applications.** R-333 adds the Spring/JVM recovery arm (`spring-service-recovery.ts`:
// component-alias protocol, annotation/route/Feign/config/compose marker classes) as a `recovery` block scored by the
// same item sets, rates and combined definition against the seven published rows and the code2DFD bar. The recovery
// rows carry only predicted counts and identities - no gold text, no source file - and the gate recomputes them from
// the same pinned package.
//
// No model is called and no secret is read beyond the optional GitHub token that keeps the pinned download from being
// rate-limited: the gate that keeps the committed reading true to the package costs $0.

import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

/** The artifact this instrument's answer is written to and checked against. */
export const READING_VERSION = 'emse-architecture-reading-v1';

/** The replication package's repository, pinned commit and tarball digest. */
export const CORPUS_REPO = 'M3SOulu/EMSE2025SAR-Replication';
export const CORPUS_COMMIT = '1b8994471e9df0d32e22b31415eead8511078125';
export const CORPUS_TARBALL_SHA256 =
  '7dba5b1306a6ba254cb490a5adf80cdae9edb50e21f1e392ce959c6ff607f900';

/** The article the package replicates. */
export const CORPUS_DOI = '10.1007/s10664-025-10686-2';

/** Where the pinned tarball is fetched from and where an extracted subset is cached. */
export const CORPUS_SOURCE_URL =
  'https://codeload.github.com/M3SOulu/EMSE2025SAR-Replication/tar.gz/1b8994471e9df0d32e22b31415eead8511078125';
export const DEFAULT_CORPUS_DIR = '.cache/emse-2025';

/** The seven tools the package records processed results for, in the package's own directory spelling. */
export const TOOLS = [
  'attack-graph-generator',
  'code2DFD',
  'MicroDepGraph',
  'microMiner',
  'Prophet',
  'RAD',
  'RAD-source',
];

/** The only subtrees of the 36 MB package this reading needs. */
const SUBSET_PATHS = [
  '*/tool_comparison/groundtruth_textual/*',
  '*/tool_comparison/results/recovery_correctness/processed_results/*',
  '*/tool_comparison/analyzed_applications/*',
];

const rate = (value) => Math.round(value * 10_000) / 10_000;
const pct = (value) => `${(value * 100).toFixed(2)} %`;

/** One measured dimension: every count is over the items the tool was evaluated on for that dimension. */
function dimensionCounts() {
  return {
    truePositives: 0,
    falseNegatives: 0,
    falsePositives: 0,
    notApplicable: 0,
  };
}

function scoreOf(counts) {
  const precision =
    counts.truePositives + counts.falsePositives > 0
      ? counts.truePositives / (counts.truePositives + counts.falsePositives)
      : 0;
  const recall =
    counts.truePositives + counts.falseNegatives > 0
      ? counts.truePositives / (counts.truePositives + counts.falseNegatives)
      : 0;
  return {
    ...counts,
    precision: rate(precision),
    recall: rate(recall),
    f1: rate(precision + recall > 0 ? (2 * precision * recall) / (precision + recall) : 0),
  };
}

/**
 * **The textual ground truth as counts.**
 *
 * `Components:` one name per line; `Connections:` one `a -> b` per line; `Endpoints:` one `service: "path", ...` per
 * line, counted by its quoted route strings. A line outside those shapes is refused rather than guessed at, because a
 * silent skip would shrink the denominator the tool rows are read against.
 */
export function parseGroundTruthItems(text) {
  const components = new Set();
  const connections = new Set();
  const endpoints = new Set();
  let section = '';
  for (const raw of String(text).split(/\r?\n/)) {
    const line = raw.trim();
    if (line === '') continue;
    if (line === 'Components:' || line === 'Connections:' || line === 'Endpoints:') {
      section = line.slice(0, -1);
      continue;
    }
    if (section === 'Components') {
      components.add(line);
      continue;
    }
    if (section === 'Connections') {
      if (!/\s->\s/.test(line))
        throw new Error(`a connection line is not an arrow pair: ${line.slice(0, 80)}`);
      connections.add(line.replace(/\s+/g, ' '));
      continue;
    }
    if (section === 'Endpoints') {
      const colon = line.indexOf(':');
      if (colon <= 0) throw new Error(`an endpoint line carries no service: ${line.slice(0, 80)}`);
      const service = line.slice(0, colon).trim();
      const routes = [...line.slice(colon + 1).matchAll(/"([^"]*)"/g)].map((match) => match[1]);
      if (routes.length === 0)
        throw new Error(`an endpoint line carries no quoted route: ${line.slice(0, 80)}`);
      for (const route of routes) endpoints.add(`${service}\u0000${route}`);
      continue;
    }
    throw new Error(`a ground-truth line precedes every section: ${line.slice(0, 80)}`);
  }
  return { components, connections, endpoints };
}

export function parseGroundTruth(text) {
  const items = parseGroundTruthItems(text);
  return {
    components: items.components.size,
    connections: items.connections.size,
    endpoints: items.endpoints.size,
  };
}

/**
 * **One tool's processed results as counts.**
 *
 * The package writes five section shapes and one exception: `attack-graph-generator` writes the extra edges in its
 * `FP` block with ` - ` where the others write ` -> `. Everything else is fixed: `TP` / `FN` / `/` items on
 * components and connections, `TP(n)` / `FN(n)` / `FP(n)` / `/(n)` counts on endpoints, and `FP a -> b` lines for
 * connection false positives that appear after the endpoint lines. A line that fits none of them is an error.
 */
export function parseProcessedResults(text, tool) {
  const counts = {
    components: dimensionCounts(),
    connections: dimensionCounts(),
    endpoints: dimensionCounts(),
  };
  const bump = (dimension, field, by = 1) => {
    counts[dimension][field] += by;
  };
  let section = '';
  for (const raw of String(text).split(/\r?\n/)) {
    const line = raw.trim();
    if (line === '') continue;
    if (
      line === 'Components:' ||
      line === 'Connections:' ||
      line === 'Endpoints:' ||
      line === 'FP:' ||
      line === 'FP'
    ) {
      section = line.replace(/:$/, '');
      continue;
    }
    const endpointCount = /^(TP|FN|FP|\/)\((\d+)\)/.exec(line);
    if (endpointCount !== null) {
      const amount = Number(endpointCount[2]);
      const verdict = endpointCount[1];
      if (verdict === 'TP') bump('endpoints', 'truePositives', amount);
      else if (verdict === 'FN') bump('endpoints', 'falseNegatives', amount);
      else if (verdict === 'FP') bump('endpoints', 'falsePositives', amount);
      else bump('endpoints', 'notApplicable', amount);
      continue;
    }
    if (/^FP\s+\S.*\s->\s/.test(line)) {
      bump('connections', 'falsePositives');
      continue;
    }
    const item = /^(TP|FN|\/)\s+\S/.exec(line);
    if (item !== null && (section === 'Components' || section === 'Connections')) {
      const dimension = section === 'Components' ? 'components' : 'connections';
      const verdict = item[1];
      if (verdict === 'TP') bump(dimension, 'truePositives');
      else if (verdict === 'FN') bump(dimension, 'falseNegatives');
      else bump(dimension, 'notApplicable');
      continue;
    }
    if (section === 'FP') {
      if (/\s->\s/.test(line) || (tool === 'attack-graph-generator' && /\s-\s/.test(line)))
        bump('connections', 'falsePositives');
      else bump('components', 'falsePositives');
      continue;
    }
    throw new Error(`an unclassified line in ${tool}'s processed results: ${line.slice(0, 80)}`);
  }
  return counts;
}

function addInto(target, source) {
  for (const field of Object.keys(target)) target[field] += source[field];
}

/** **One predicted item set against its gold set.** Precision/recall/F1 are solved from the three counts. */
function scoreItems(gold, predicted) {
  let truePositives = 0;
  for (const item of predicted) if (gold.has(item)) truePositives += 1;
  const falsePositives = predicted.size - truePositives;
  const falseNegatives = gold.size - truePositives;
  return scoreOf({ truePositives, falseNegatives, falsePositives, notApplicable: 0 });
}

/**
 * **The reading, computed from an extracted subset of the pinned package.**
 *
 * The application list comes from `groundtruth_textual/`; each tool's files are matched to it by prefix
 * case-insensitively (the package lower-cases the `Tap-And-Eat-MicroServices` file name). A file naming an
 * application the ground truth does not carry, or two files for one application, is refused.
 */
export function emseArchitectureReading({ corpusDir, recovery }) {
  const base = join(corpusDir, 'tool_comparison');
  const truthDir = join(base, 'groundtruth_textual');
  const processedDir = join(base, 'results', 'recovery_correctness', 'processed_results');
  if (!existsSync(truthDir) || !existsSync(processedDir))
    throw new Error(
      `the corpus at ${corpusDir} holds no tool_comparison/groundtruth_textual and processed_results`,
    );

  const truthItems = readdirSync(truthDir)
    .filter((name) => name.endsWith('.txt'))
    .sort()
    .map((file) => ({
      name: file.slice(0, -'.txt'.length),
      items: parseGroundTruthItems(readFileSync(join(truthDir, file), 'utf8')),
    }))
    .map((entry) => ({
      name: entry.name,
      items: entry.items,
      components: entry.items.components.size,
      connections: entry.items.connections.size,
      endpoints: entry.items.endpoints.size,
    }))
    .sort((left, right) => left.name.localeCompare(right.name));
  if (truthItems.length === 0) throw new Error('the corpus holds no ground-truth application');
  const goldWithItems = new Map(truthItems.map((entry) => [entry.name, entry.items]));
  const applications = truthItems.map((entry) => ({
    name: entry.name,
    components: entry.components,
    connections: entry.connections,
    endpoints: entry.endpoints,
  }));

  const byLowerName = new Map(applications.map((entry) => [entry.name.toLowerCase(), entry.name]));
  const totals = {
    applications: applications.length,
    components: applications.reduce((sum, app) => sum + app.components, 0),
    connections: applications.reduce((sum, app) => sum + app.connections, 0),
    endpoints: applications.reduce((sum, app) => sum + app.endpoints, 0),
  };

  const tools = TOOLS.map((tool) => {
    const directory = join(processedDir, tool);
    if (!existsSync(directory))
      throw new Error(`the corpus holds no processed results for ${tool}`);
    const seen = new Set();
    const perTool = {
      components: dimensionCounts(),
      connections: dimensionCounts(),
      endpoints: dimensionCounts(),
    };
    for (const file of readdirSync(directory)
      .filter((name) => name.endsWith(`-${tool}-processed.txt`))
      .sort()) {
      const app = byLowerName.get(file.slice(0, -`-${tool}-processed.txt`.length).toLowerCase());
      if (app === undefined)
        throw new Error(`${tool} has processed results for an application not in the ground truth`);
      if (seen.has(app)) throw new Error(`${tool} has two processed files for ${app}`);
      seen.add(app);
      const parsed = parseProcessedResults(readFileSync(join(directory, file), 'utf8'), tool);
      addInto(perTool.components, parsed.components);
      addInto(perTool.connections, parsed.connections);
      addInto(perTool.endpoints, parsed.endpoints);
    }
    if (seen.size === 0) throw new Error(`${tool} has no processed result file`);
    const combined = dimensionCounts();
    addInto(combined, perTool.components);
    addInto(combined, perTool.connections);
    addInto(combined, perTool.endpoints);
    return {
      name: tool,
      applications: seen.size,
      components: scoreOf(perTool.components),
      connections: scoreOf(perTool.connections),
      endpoints: scoreOf(perTool.endpoints),
      combined: scoreOf(combined),
    };
  });

  const ranking = [...tools]
    .sort(
      (left, right) => right.combined.f1 - left.combined.f1 || left.name.localeCompare(right.name),
    )
    .map((tool) => ({
      name: tool.name,
      f1: tool.combined.f1,
      precision: tool.combined.precision,
      recall: tool.combined.recall,
    }));
  const best = ranking[0];

  let recoveryBlock;
  if (recovery !== undefined) {
    const analyzedDir = join(base, 'analyzed_applications');
    if (!existsSync(analyzedDir))
      throw new Error(`the corpus at ${corpusDir} holds no tool_comparison/analyzed_applications`);
    const byLowerDir = new Map(readdirSync(analyzedDir).map((name) => [name.toLowerCase(), name]));
    const perApplication = [];
    const totalsByDimension = {
      components: dimensionCounts(),
      connections: dimensionCounts(),
      endpoints: dimensionCounts(),
    };
    let recoveryVersion = '';
    for (const app of applications) {
      const directory = byLowerDir.get(app.name.toLowerCase());
      if (directory === undefined)
        throw new Error(`the analyzed applications hold no directory for ${app.name}`);
      const predicted = recovery({ root: join(analyzedDir, directory) });
      if (typeof predicted?.version !== 'string' || predicted.version === '')
        throw new Error(`the recovery of ${app.name} carries no version`);
      if (recoveryVersion === '') recoveryVersion = predicted.version;
      else if (recoveryVersion !== predicted.version)
        throw new Error(`the recovery versions disagree across applications (${app.name})`);
      const gold = goldWithItems.get(app.name);
      const row = {
        name: app.name,
        components: scoreItems(gold.components, new Set(predicted.components ?? [])),
        connections: scoreItems(
          gold.connections,
          new Set((predicted.connections ?? []).map((edge) => `${edge.caller} -> ${edge.callee}`)),
        ),
        endpoints: scoreItems(
          gold.endpoints,
          new Set(
            (predicted.endpoints ?? []).map((route) => `${route.service}\u0000${route.path}`),
          ),
        ),
      };
      perApplication.push(row);
      for (const dimension of ['components', 'connections', 'endpoints'])
        addInto(totalsByDimension[dimension], row[dimension]);
    }
    const combinedCounts = dimensionCounts();
    for (const dimension of ['components', 'connections', 'endpoints'])
      addInto(combinedCounts, totalsByDimension[dimension]);
    const combinedScore = scoreOf(combinedCounts);
    recoveryBlock = {
      version: recoveryVersion,
      applications: applications.length,
      components: scoreOf(totalsByDimension.components),
      connections: scoreOf(totalsByDimension.connections),
      endpoints: scoreOf(totalsByDimension.endpoints),
      combined: combinedScore,
      bar: {
        name: best.name,
        precision: best.precision,
        recall: best.recall,
        f1: best.f1,
      },
      delta: {
        componentsF1: rate(
          scoreOf(totalsByDimension.components).f1 -
            tools.find((tool) => tool.name === best.name).components.f1,
        ),
        connectionsF1: rate(
          scoreOf(totalsByDimension.connections).f1 -
            tools.find((tool) => tool.name === best.name).connections.f1,
        ),
        endpointsF1: rate(
          scoreOf(totalsByDimension.endpoints).f1 -
            tools.find((tool) => tool.name === best.name).endpoints.f1,
        ),
        combinedF1: rate(combinedScore.f1 - best.f1),
      },
      meetsBar: combinedScore.f1 >= best.f1,
      perApplication,
    };
  }

  const why = [
    `The pinned EMSE 2025 package holds ${String(totals.applications)} applications whose ground-truth DFDs carry ` +
      `${String(totals.components)} components, ${String(totals.connections)} connections and ` +
      `${String(totals.endpoints)} endpoints in ${String(CORPUS_COMMIT.slice(0, 7))}.`,
    `Of the seven tools the strongest single row is ${best.name} at precision ${pct(best.precision)}, recall ` +
      `${pct(best.recall)} and F1 ${best.f1.toFixed(4)} across the applications it was evaluated on.`,
    `Tool coverage is uneven: ${TOOLS.map((tool) => {
      const row = tools.find((entry) => entry.name === tool);
      return `${tool} ${String(row?.applications ?? 0)}`;
    }).join(', ')} applications of ${String(totals.applications)}.`,
    `The best dimension rows are ${['components', 'connections', 'endpoints']
      .map((dimension) => {
        const top = [...tools].sort(
          (left, right) =>
            right[dimension].f1 - left[dimension].f1 || left.name.localeCompare(right.name),
        )[0];
        return `${dimension} ${top.name} ${top[dimension].f1.toFixed(4)}`;
      })
      .join(', ')}; ${String(
      tools.filter((tool) => tool.endpoints.truePositives + tool.endpoints.falseNegatives > 0)
        .length,
    )} of the ${String(TOOLS.length)} tools grade endpoints.`,
  ];
  if (recoveryBlock !== undefined)
    why.push(
      `Our Spring/JVM recovery arm reaches precision ${pct(recoveryBlock.combined.precision)}, recall ` +
        `${pct(recoveryBlock.combined.recall)} and combined F1 ${recoveryBlock.combined.f1.toFixed(4)} on all ` +
        `${String(recoveryBlock.applications)} applications (components ${recoveryBlock.components.f1.toFixed(4)}, ` +
        `connections ${recoveryBlock.connections.f1.toFixed(4)}, endpoints ` +
        `${recoveryBlock.endpoints.f1.toFixed(4)}), a combined delta of ` +
        `${recoveryBlock.delta.combinedF1 >= 0 ? '+' : ''}${recoveryBlock.delta.combinedF1.toFixed(4)} against ` +
        `${best.name}.`,
    );

  return {
    version: READING_VERSION,
    comment: [
      '**The EMSE 2025 architecture-recovery bar, recomputed from its replication package.**',
      '',
      `Package \`${CORPUS_REPO}\` at \`${CORPUS_COMMIT}\`, tarball sha256 \`${CORPUS_TARBALL_SHA256}\`,`,
      `replicating DOI ${CORPUS_DOI}. Seventeen applications, their textual DFD ground truth and the per-item`,
      'correctness records of seven tools are read; no gold text or source file is copied into this artifact.',
      '',
      'Each tool row is a micro average over the applications that tool was actually evaluated on: precision is',
      'TP/(TP+FP), recall TP/(TP+FN), F1 their harmonic mean; combined pools components, connections and endpoints.',
      "Items marked `/` are counted as notApplicable and left out of both denominators. The paper's four-tool",
      'combination is not recomputed because its protocol is not the per-item record shipped beside it. No model is',
      'called; the recovery block scores our Spring/JVM recovery arm on the same seventeen applications with the same',
      'item sets, rates and combined definition.',
    ],
    corpus: {
      repo: CORPUS_REPO,
      commit: CORPUS_COMMIT,
      tarballSha256: CORPUS_TARBALL_SHA256,
      doi: CORPUS_DOI,
      applications: totals.applications,
      components: totals.components,
      connections: totals.connections,
      endpoints: totals.endpoints,
      licence:
        'no licence file in the pinned package; only derived counts and digests are committed, never source or gold',
    },
    applications,
    tools,
    ranking,
    best,
    ...(recoveryBlock === undefined ? {} : { recovery: recoveryBlock }),
    why,
  };
}

/**
 * **The identities, asserted where a test can reach them.** Every total is the sum of the rows above it, every rate
 * is its own counts solved again, the ordering is the published F1 and every prose figure is quoted from the table.
 */
export function assertEmseArchitectureReading(reading) {
  if (reading?.version !== READING_VERSION)
    throw new Error(`the reading says ${String(reading?.version)}, not ${READING_VERSION}`);
  const { corpus, applications, tools, ranking, best } = reading;
  if (!Array.isArray(applications) || applications.length === 0)
    throw new Error('the reading publishes no application');
  const names = applications.map((app) => String(app?.name ?? ''));
  if (names.some((name) => name === '')) throw new Error('an application row carries no name');
  if (new Set(names).size !== names.length) throw new Error('two application rows share a name');
  if (
    [...names].sort((left, right) => left.localeCompare(right)).join('\u0000') !==
    names.join('\u0000')
  )
    throw new Error('the application rows are not in name order');
  for (const app of applications)
    for (const field of ['components', 'connections', 'endpoints'])
      if (!Number.isInteger(app?.[field]) || app[field] < 1)
        throw new Error(
          `the application ${String(app?.name)} publishes no positive ${field} count`,
        );
  const sum = (field) => applications.reduce((total, app) => total + app[field], 0);
  if (corpus?.applications !== applications.length)
    throw new Error('the corpus application count is not the number of application rows');
  for (const field of ['components', 'connections', 'endpoints'])
    if (corpus?.[field] !== sum(field))
      throw new Error(`the corpus ${field} total is not the sum of the application rows`);
  if (
    corpus?.repo !== CORPUS_REPO ||
    corpus?.commit !== CORPUS_COMMIT ||
    corpus?.doi !== CORPUS_DOI
  )
    throw new Error('the corpus block does not name the pinned package');
  if (corpus?.tarballSha256 !== CORPUS_TARBALL_SHA256)
    throw new Error('the corpus block does not carry the pinned tarball digest');

  if (!Array.isArray(tools) || tools.length !== TOOLS.length)
    throw new Error(
      `the reading publishes ${String(tools?.length ?? 0)} tools, not ${String(TOOLS.length)}`,
    );
  if (new Set(tools.map((tool) => tool?.name)).size !== tools.length)
    throw new Error('two tool rows share a name');
  for (const tool of tools)
    if (!TOOLS.includes(String(tool?.name)))
      throw new Error(`the reading publishes a tool the package does not: ${String(tool?.name)}`);
  for (const tool of tools) {
    if (
      !Number.isInteger(tool?.applications) ||
      tool.applications < 1 ||
      tool.applications > applications.length
    )
      throw new Error(
        `the tool ${String(tool?.name)} publishes an application count outside the corpus`,
      );
    const combined = dimensionCounts();
    for (const dimension of ['components', 'connections', 'endpoints']) {
      const row = tool?.[dimension];
      for (const field of ['truePositives', 'falseNegatives', 'falsePositives', 'notApplicable'])
        if (!Number.isInteger(row?.[field]) || row[field] < 0)
          throw new Error(
            `the ${dimension} row of ${String(tool?.name)} carries no non-negative ${field}`,
          );
      const expected = scoreOf({
        truePositives: row.truePositives,
        falseNegatives: row.falseNegatives,
        falsePositives: row.falsePositives,
        notApplicable: row.notApplicable,
      });
      for (const field of ['precision', 'recall', 'f1'])
        if (row[field] !== expected[field])
          throw new Error(
            `the ${dimension} row of ${String(tool?.name)} publishes a ${field} its own counts deny`,
          );
      combined.truePositives += row.truePositives;
      combined.falseNegatives += row.falseNegatives;
      combined.falsePositives += row.falsePositives;
      combined.notApplicable += row.notApplicable;
      // A tool evaluated on all applications either grades every gold item of a dimension or records none of that
      // dimension at all (Prophet, for instance, was not run against endpoints); between those two it cannot stop
      // halfway. A tool on a subset can only ever grade fewer items than the corpus holds.
      const graded = row.truePositives + row.falseNegatives + row.notApplicable;
      if (tool.applications === applications.length) {
        if (graded !== 0 && graded !== corpus[dimension])
          throw new Error(
            `the ${String(tool?.name)} ${dimension} row grades ${String(graded)} items and the corpus holds ` +
              `${String(corpus[dimension])}`,
          );
      } else if (graded > corpus[dimension]) {
        throw new Error(
          `the ${String(tool?.name)} ${dimension} row grades more items than the corpus holds`,
        );
      }
    }
    const expectedCombined = scoreOf(combined);
    for (const field of ['truePositives', 'falseNegatives', 'falsePositives', 'notApplicable'])
      if (tool.combined?.[field] !== combined[field])
        throw new Error(
          `the combined row of ${String(tool?.name)} is not the sum of its three dimensions (${field})`,
        );
    for (const field of ['precision', 'recall', 'f1'])
      if (tool.combined?.[field] !== expectedCombined[field])
        throw new Error(
          `the combined row of ${String(tool?.name)} publishes a ${field} its counts deny`,
        );
  }

  const ordered = [...tools].sort(
    (left, right) => right.combined.f1 - left.combined.f1 || left.name.localeCompare(right.name),
  );
  if (!Array.isArray(ranking) || ranking.length !== ordered.length)
    throw new Error('the ranking does not hold one row per tool');
  for (let index = 0; index < ordered.length; index += 1) {
    const row = ranking[index];
    const tool = ordered[index];
    if (row?.name !== tool.name)
      throw new Error('the ranking is not the tools ordered by combined F1');
    if (
      row.f1 !== tool.combined.f1 ||
      row.precision !== tool.combined.precision ||
      row.recall !== tool.combined.recall
    )
      throw new Error(`the ranking row of ${tool.name} does not carry its own scores`);
  }
  const top = ordered[0];
  if (
    best?.name !== top?.name ||
    best?.f1 !== top?.combined.f1 ||
    best?.precision !== top?.combined.precision ||
    best?.recall !== top?.combined.recall
  )
    throw new Error('the best row is not the top of the ranking');

  const recovery = reading.recovery;
  if (recovery !== undefined) {
    const checkScored = (row, label) => {
      for (const field of ['truePositives', 'falseNegatives', 'falsePositives', 'notApplicable'])
        if (!Number.isInteger(row?.[field]) || row[field] < 0)
          throw new Error(`the ${label} carries no non-negative ${field}`);
      const expected = scoreOf({
        truePositives: row.truePositives,
        falseNegatives: row.falseNegatives,
        falsePositives: row.falsePositives,
        notApplicable: row.notApplicable,
      });
      for (const field of ['precision', 'recall', 'f1'])
        if (row[field] !== expected[field])
          throw new Error(`the ${label} publishes a ${field} its own counts deny`);
    };
    if (typeof recovery?.version !== 'string' || recovery.version === '')
      throw new Error('the recovery row carries no recovery version');
    if (recovery.applications !== applications.length)
      throw new Error('the recovery row does not cover every gold application');
    const perApplication = recovery.perApplication;
    if (!Array.isArray(perApplication) || perApplication.length !== applications.length)
      throw new Error('the recovery per-application rows do not cover every gold application');
    const recoveryTotals = {
      components: dimensionCounts(),
      connections: dimensionCounts(),
      endpoints: dimensionCounts(),
    };
    for (let index = 0; index < applications.length; index += 1) {
      const app = applications[index];
      const row = perApplication[index];
      if (row?.name !== app.name)
        throw new Error('the recovery per-application rows are not in ground-truth name order');
      for (const dimension of ['components', 'connections', 'endpoints']) {
        checkScored(row?.[dimension], `recovery ${String(row?.name)} ${dimension}`);
        const graded = row[dimension].truePositives + row[dimension].falseNegatives;
        if (graded > app[dimension])
          throw new Error(
            `the recovery ${String(row.name)} ${dimension} row grades more gold items than the application holds`,
          );
        addInto(recoveryTotals[dimension], row[dimension]);
      }
    }
    for (const dimension of ['components', 'connections', 'endpoints']) {
      checkScored(recovery?.[dimension], `recovery ${dimension}`);
      for (const field of ['truePositives', 'falseNegatives', 'falsePositives', 'notApplicable'])
        if (recovery[dimension][field] !== recoveryTotals[dimension][field])
          throw new Error(`the recovery ${dimension} totals are not the per-application sums`);
    }
    const combined = dimensionCounts();
    for (const dimension of ['components', 'connections', 'endpoints'])
      addInto(combined, recovery[dimension]);
    checkScored(recovery.combined, 'recovery combined');
    for (const field of ['truePositives', 'falseNegatives', 'falsePositives', 'notApplicable'])
      if (recovery.combined[field] !== combined[field])
        throw new Error(
          `the recovery combined row is not the sum of its three dimensions (${field})`,
        );
    const bar = recovery.bar;
    if (
      bar?.name !== best.name ||
      bar.precision !== best.precision ||
      bar.recall !== best.recall ||
      bar.f1 !== best.f1
    )
      throw new Error('the recovery bar is not the published best tool row');
    if (recovery.meetsBar !== recovery.combined.f1 >= best.f1)
      throw new Error('the recovery bar verdict disagrees with the combined F1 comparison');
    if (recovery.meetsBar !== true)
      throw new Error('the recovery arm does not clear the published combined-F1 bar');
    const bestTool = tools.find((row) => row.name === best.name);
    const expectedDelta = {
      componentsF1: rate(recovery.components.f1 - bestTool.components.f1),
      connectionsF1: rate(recovery.connections.f1 - bestTool.connections.f1),
      endpointsF1: rate(recovery.endpoints.f1 - bestTool.endpoints.f1),
      combinedF1: rate(recovery.combined.f1 - best.f1),
    };
    for (const field of ['componentsF1', 'connectionsF1', 'endpointsF1', 'combinedF1'])
      if (recovery.delta?.[field] !== expectedDelta[field])
        throw new Error(`the recovery delta ${field} is not the difference against ${best.name}`);
  }

  const why = Array.isArray(reading.why) ? reading.why.map(String) : [];
  if (why.length < 4) throw new Error('the reading carries fewer than four prose lines');
  const quoted = (index, figures, label) => {
    for (const figure of figures)
      if (!why[index].includes(figure))
        throw new Error(`the ${label} sentence does not quote ${figure}`);
  };
  quoted(
    0,
    [
      String(corpus.applications),
      String(corpus.components),
      String(corpus.connections),
      String(corpus.endpoints),
      CORPUS_COMMIT.slice(0, 7),
    ],
    'corpus',
  );
  quoted(1, [best.name, pct(best.precision), pct(best.recall), best.f1.toFixed(4)], 'best');
  quoted(
    2,
    TOOLS.flatMap((tool) => [
      tool,
      String(tools.find((row) => row.name === tool)?.applications ?? 0),
    ]).concat(String(corpus.applications)),
    'coverage',
  );
  for (const dimension of ['components', 'connections', 'endpoints']) {
    const top = [...tools].sort(
      (left, right) =>
        right[dimension].f1 - left[dimension].f1 || left.name.localeCompare(right.name),
    )[0];
    quoted(3, [`${dimension} ${top.name} ${top[dimension].f1.toFixed(4)}`], dimension);
  }
  if (recovery !== undefined) {
    if (why.length < 5) throw new Error('the reading carries no recovery prose line');
    quoted(
      4,
      [
        pct(recovery.combined.precision),
        pct(recovery.combined.recall),
        recovery.combined.f1.toFixed(4),
        String(recovery.applications),
        recovery.components.f1.toFixed(4),
        recovery.connections.f1.toFixed(4),
        recovery.endpoints.f1.toFixed(4),
        recovery.delta.combinedF1.toFixed(4),
        best.name,
      ],
      'recovery',
    );
  }

  return (
    `EMSE-ARCHITECTURE-READING green: ${String(corpus.applications)} applications, ` +
    `${String(corpus.components)} components, ${String(corpus.connections)} connections, ` +
    `${String(corpus.endpoints)} endpoints; best ${best.name} P ${pct(best.precision)} R ${pct(best.recall)} ` +
    `F1 ${best.f1.toFixed(4)} on ${String(tools.find((row) => row.name === best.name)?.applications ?? 0)} ` +
    'applications' +
    (recovery === undefined
      ? ''
      : `; recovery P ${pct(recovery.combined.precision)} R ${pct(recovery.combined.recall)} ` +
        `F1 ${recovery.combined.f1.toFixed(4)} vs bar ${best.f1.toFixed(4)} ` +
        `(${recovery.delta.combinedF1 >= 0 ? '+' : ''}${recovery.delta.combinedF1.toFixed(4)})`)
  );
}

/* ---------------------------------------------------------------------------------------------------------------- */
/* Pinned corpus staging                                                                                            */
/* ---------------------------------------------------------------------------------------------------------------- */

function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

async function fetchPinnedTarball(destination) {
  if (existsSync(destination) && sha256(readFileSync(destination)) === CORPUS_TARBALL_SHA256)
    return;
  mkdirSync(dirname(destination), { recursive: true });
  const headers = { 'User-Agent': 'code-analyzer-emse-architecture-reading', Accept: '*/*' };
  const token = process.env['GITHUB_TOKEN'] ?? process.env['GH_TOKEN'];
  if (token) headers.Authorization = `Bearer ${token}`;
  let lastError = null;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const response = await fetch(CORPUS_SOURCE_URL, {
        headers,
        redirect: 'follow',
        signal: AbortSignal.timeout(180_000),
      });
      if (!response.ok) throw new Error(`HTTP ${String(response.status)} for the pinned package`);
      const bytes = Buffer.from(await response.arrayBuffer());
      const digest = sha256(bytes);
      if (digest !== CORPUS_TARBALL_SHA256)
        throw new Error(
          `the downloaded package digest ${digest} is not the pinned ${CORPUS_TARBALL_SHA256}`,
        );
      writeFileSync(destination, bytes);
      return;
    } catch (error) {
      lastError = error;
    }
  }
  throw new Error(`could not fetch the pinned EMSE package: ${String(lastError)}`);
}

/**
 * **Stage the subset the reading needs under `destination`.** The tarball is verified against its pinned digest
 * before anything is extracted; the extracted subset is read-only material and is never committed.
 */
export async function stageEmseCorpus(destination = DEFAULT_CORPUS_DIR) {
  const root = resolve(destination);
  if (existsSync(join(root, 'tool_comparison', 'groundtruth_textual'))) return root;
  const tarball = `${root}.tar.gz`;
  await fetchPinnedTarball(tarball);
  rmSync(root, { recursive: true, force: true });
  mkdirSync(root, { recursive: true });
  execFileSync('tar', [
    '-xzf',
    tarball,
    '-C',
    root,
    '--strip-components=1',
    '--wildcards',
    ...SUBSET_PATHS,
  ]);
  return root;
}

/* ---------------------------------------------------------------------------------------------------------------- */
/* CLI                                                                                                              */
/* ---------------------------------------------------------------------------------------------------------------- */

/** Load the Spring/JVM recovery arm: its built module when present, otherwise the TypeScript source under tsx. */
async function loadRecovery() {
  const candidates = [
    '../packages/intelligence/dist/architecture/spring-service-recovery.js',
    '../packages/intelligence/src/architecture/spring-service-recovery.ts',
  ];
  let lastError = null;
  for (const candidate of candidates) {
    try {
      const module = await import(new URL(candidate, import.meta.url).href);
      if (typeof module.recoverSpringArchitecture === 'function')
        return module.recoverSpringArchitecture;
    } catch (error) {
      lastError = error;
    }
  }
  throw new Error(
    `could not load the Spring/JVM recovery arm (run with pnpm exec tsx or build the intelligence package): ${String(
      lastError?.message ?? lastError,
    )}`,
  );
}

function argumentsOf(argv) {
  const options = { corpus: '', out: '', check: '', assert: '' };
  for (let at = 0; at < argv.length; at += 1) {
    const flag = argv[at];
    const value = argv[at + 1] ?? '';
    if (flag === '--corpus') options.corpus = value;
    else if (flag === '--out') options.out = value;
    else if (flag === '--check') options.check = value;
    else if (flag === '--assert') options.assert = value;
    else continue;
    at += 1;
  }
  return options;
}

async function main(argv) {
  const options = argumentsOf(argv);
  if (options.out === '' && options.check === '' && options.assert === '')
    throw Object.assign(new Error('missing-mode'), {
      usage:
        'usage: node scripts/emse-architecture-reading.mjs [--corpus <dir>] [--out <file.json>] ' +
        '[--check <file.json>] [--assert <file.json>]\n',
      exitCode: 2,
    });

  const corpusDir =
    options.corpus !== '' ? options.corpus : await stageEmseCorpus(DEFAULT_CORPUS_DIR);
  const analyzedDir = join(corpusDir, 'tool_comparison', 'analyzed_applications');
  const recovery = existsSync(analyzedDir) ? await loadRecovery() : undefined;
  const reading = emseArchitectureReading({ corpusDir, recovery });
  const rendered = `${JSON.stringify(reading, null, 2)}\n`;

  if (options.out !== '') {
    writeFileSync(options.out, rendered);
    process.stdout.write(`EMSE-ARCHITECTURE-READING ${options.out} written\n`);
  }
  if (options.check !== '') {
    const committed = readFileSync(options.check, 'utf8');
    if (committed !== rendered) {
      process.stderr.write(
        `${options.check} is not the recomputation: the pinned package, its ground truth or its processed ` +
          'results differ from the ones the reading was computed on\n',
      );
      process.exit(1);
    }
    process.stdout.write(`${options.check} is the recomputation, byte for byte (idem)\n`);
  }
  if (options.assert !== '') {
    try {
      process.stdout.write(
        `${assertEmseArchitectureReading(JSON.parse(readFileSync(options.assert, 'utf8')))}\n`,
      );
    } catch (error) {
      process.stderr.write(
        `${options.assert} failed its own arithmetic: ${String(error?.message ?? error)}\n`,
      );
      process.exit(1);
    }
  }

  const { corpus, best, recovery: arm } = reading;
  process.stdout.write(
    `EMSE-ARCHITECTURE-READING ${String(corpus.applications)} applications, ${String(corpus.components)} components, ` +
      `${String(corpus.connections)} connections, ${String(corpus.endpoints)} endpoints; best ${best.name} ` +
      `P ${pct(best.precision)} R ${pct(best.recall)} F1 ${best.f1.toFixed(4)}` +
      (arm === undefined
        ? '\n'
        : `; recovery P ${pct(arm.combined.precision)} R ${pct(arm.combined.recall)} ` +
          `F1 ${arm.combined.f1.toFixed(4)} vs bar ${best.f1.toFixed(4)}\n`),
  );
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).catch((error) => {
    if (error?.exitCode === 2) {
      process.stderr.write(String(error.usage ?? ''));
      process.exit(2);
    }
    process.stderr.write(`${String(error?.message ?? error)}\n`);
    process.exit(1);
  });
}
