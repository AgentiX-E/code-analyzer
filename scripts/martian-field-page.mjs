#!/usr/bin/env node
// @code-analyzer — The Martian board as one page, drawn from the record rather than typed beside it
//
//     node scripts/martian-field-page.mjs
//     node scripts/martian-field-page.mjs --check docs/martian-field.html
//
// **The page is one comparison, so it must not be read as one number.** Two reviewers were scored by the field's own judge
// on the field's own fifty pull requests with one model behind both the reviewers and the judge, and the two rows disagree
// in _sign_ depending on which metric a reader looks at: this repository leads precision by `6.22` points and `f0.5` by
// `3.09`, and loses recall by `32.37` points and `F1` by `3.74`. **A page that printed `F1` alone would hide the fact that
// the loss is one of volume**, which is the only thing the next dispatch can act on.
//
// Every number comes from `benchmarks/martian-field.json`, which `scripts/martian-field.mjs` derives from the run's own
// three files. `--check` compares bytes, so the page cannot drift from the record.

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SOURCE = join(ROOT, 'benchmarks', 'martian-field.json');
/** The same fifty rows with one engine switch flipped. Absent until a round buys the ablation, and then drawn as a third arm. */
const ABLATION = join(ROOT, 'benchmarks', 'martian-field-remarks-on.json');
/**
 * **The second switch's own record, and it is a file rather than a parameter of the first.**
 *
 * §282 registers *breadth per lane* as a different device on a different axis from §279.4's sixth producer, so the page
 * draws it as its own section rather than as a fourth row of the first one. **Absent until a round buys it**, which is
 * what keeps the committed page - the arm with neither switch - byte-identical.
 */
const BREADTH = join(ROOT, 'benchmarks', 'martian-field-breadth-lane.json');
/** **The same fifty rows measured through the entry point the product ships**, and the corpus's own arithmetic. Both are
 * absent until a round buys the run, and the page is the two-arm board without them. */
const SHIPPED_SCOPE = join(ROOT, 'benchmarks', 'martian-field-pr-scope.json');
const PROFILE = join(ROOT, 'benchmarks', 'martian-corpus-view.json');
const TARGET = join(ROOT, 'docs', 'martian-field.html');
/**
 * **The curve the same verdicts draw when they are re-cut at every budget**, written by `scripts/martian-selection-curve.mjs`
 * from `benchmarks/martian-judge-matrix.json`. Also absent until a round buys the run that records the matrix.
 */
const SELECTION = join(ROOT, 'benchmarks', 'martian-selection-curve.json');
const pct = (value) => `${(Number(value) * 100).toFixed(2)}%`;
const signed = (value) =>
  `${value > 0 ? '+' : value < 0 ? '−' : ''}${Math.abs(Number(value) * 100).toFixed(2)}`;

/**
 * **Which constraint is binding, said from the volume rather than from memory.**
 *
 * The first version of this paragraph asserted *"generation, not ranking"* unconditionally, and it was right when it was
 * written: §279.2 measured `3.26` comments per pull request against a twelve-comment cap that never bound. §284 then
 * fixed the entry point, the same engine emitted `10.32` per pull request, and **a sentence that had not changed became a
 * claim the data had left behind** - the same failure shape as a metric left stale beside fresh counts.
 *
 * So the sentence is chosen by the arithmetic. Below `8` of the cap the reviewer is not selecting and no cut can help;
 * above it the budget is spending and the question is which comments spend it, which is what the next section prices.
 */
function optionSentence(ours, perPullRequest) {
  const cap = 12;
  if (perPullRequest < 8)
    return `<b>The binding constraint is generation, not ranking</b>: the twelve-comment budget never bound (${perPullRequest.toFixed(2)}
    comments per pull request were emitted), so no selection change can reach the missing ${String(ours.fn)}.`;
  return `<b>The budget is spending, so the constraint has moved.</b> ${perPullRequest.toFixed(2)} comments per pull
    request against a cap of ${String(cap)} — the budget that never bound is now close to binding, and the missing
    ${String(ours.fn)} goldens are no longer only a question of how much is written. <b>What selection is worth is priced
    below</b>, from these very comments re-cut rather than re-produced.`;
}

/**
 * **What selection is worth, drawn from a re-cut of the comments the board already scored.**
 *
 * The board's own result raised this question and could not answer it: recall doubled when the entry point was fixed
 * (§284), the precision fell with it, and F1 did not move - so the constraint had moved from *which comments are written*
 * to *which of them reach a reader*. **The answer is arithmetic over verdicts a run has already paid for**: cut the
 * recorded comments at `k` per pull request and re-score, which costs nothing and carries no sampling noise because the
 * same rows are being re-arranged rather than re-produced.
 *
 * **The third column is a bound rather than an optimiser.** Per pull request the best any ordering can reach at a budget
 * of `k` is `min(k, ν)`, where `ν` is the maximum matching over *all* of that pull request's comments: a matching of size
 * `t` spends `t` comments, so no ordering can credit more than `k` goldens at `k`, and the pull request's own full
 * matching is reachable once `k ≥ ν`. **So the gap between the two columns is exactly what ranking is worth**, and it is
 * the number the next iteration's acceptance criterion is written against.
 */
function selectionSection(selection) {
  if (selection === null) return '';
  const ours = selection.arms?.['agentix-e'] ?? null;
  if (ours === null) return '';
  // **The comparison the change is read on: the same comments in the order the engine used to emit them.**
  // A dispatch made *after* a ranking change emits the new order, so re-using the current ranker here would repeat the
  // emitted column and a reader could not tell "no effect" from "not measured". `legacy` is the previous policy
  // re-derived from each row's own score, agreement and severity, so the two F1 columns differ in one thing only.
  // **When the record carries no score the column is `—`**, which is a state and not a number.
  const legacy = ours.legacy ?? null;
  const crowded = ours.crowded ?? null;
  const corroborated = ours.corroborated ?? null;
  const legacyCells = (point, at) => {
    if (legacy === null || legacy.available !== true) return '<td class="num">—</td>';
    const before = legacy.curve[at] ?? point;
    return `<td class="num">${pct(before.f1)}</td>`;
  };
  const crowdedCells = (point, at) => {
    if (crowded === null || crowded.available !== true) return '<td class="num">—</td>';
    const spread = crowded.curve[at] ?? point;
    return `<td class="num">${pct(spread.f1)}</td>`;
  };
  const corroboratedCells = (point, at) => {
    if (corroborated === null || corroborated.available !== true) {
      return '<td class="num">—</td>';
    }
    const spread = corroborated.curve[at] ?? point;
    return `<td class="num">${pct(spread.f1)}</td>`;
  };
  const rows = ours.curve
    .map((point, at) => {
      const top = ours.ceiling[at] ?? point;
      const best = point.budget === ours.verdict.bestCut.budget;
      return `      <tr class="${best ? 'ours' : ''}">
        <th scope="row">${String(point.budget)}</th>
        <td class="num">${String(point.emitted)}</td>
        <td class="num">${String(point.truePositives)}</td>
        <td class="num">${String(top.truePositives)}</td>
        <td class="num">${pct(point.precision)}</td>
        <td class="num">${pct(point.recall)}</td>
        <td class="num"><b>${pct(point.f1)}</b></td>
        ${legacyCells(point, at)}
        ${crowdedCells(point, at)}
        ${corroboratedCells(point, at)}
        <td class="num">${pct(top.f1)}</td>
        <td class="num">${signed(top.f1 - point.f1)}</td>
      </tr>`;
    })
    .join('\n');
  // **A bucket named `unspecified` is the absence of a breakdown, not a lane.** §285's run wrote `lane: ''` on all 512
  // comments because `LLMFinding.lane` was declared and never stamped, so the table this section exists to draw came out
  // as one row - which reads as "one lane wrote everything" rather than as "the run did not say".
  const namedLanes = (ours.lanes ?? []).filter((lane) => lane.lane !== 'unspecified');
  const lanes = namedLanes
    .map(
      (lane) =>
        `        <li><code>${lane.lane}</code> — <b>${String(lane.emitted)}</b> comments, ` +
        `<b>${String(lane.carrying)}</b> of them carrying a golden ` +
        `(${pct(lane.emitted === 0 ? 0 : lane.carrying / lane.emitted)})</li>`,
    )
    .join('\n');
  const laneSection =
    namedLanes.length === 0
      ? `  <h2>Which lane's comments carry the goldens — not recorded by this run</h2>
  <p>
    All <b>${String(ours.shipped.emitted)}</b> comments were filed under <code>unspecified</code>, so this run cannot say
    which lane wrote what: <code>LLMFinding.lane</code> was declared on the type and <b>stamped by no code path</b>, and
    the harness wrote <code>lane: ''</code> for every row it recorded. <b>The stamp is applied where each producer is
    known now</b> — the lane in <code>executeLane</code>, the destination lane in the fused path, and <code>idioms</code>
    / <code>remarks</code> for the two passes that are not lanes — so the bucket arrives with the next dispatch.
    <b>Until then this section says so instead of drawing the table</b>: a lane table whose only row is
    <code>unspecified</code> reads as a finding when it is the shape of a missing field.
  </p>

      `
      : `  <h2>Which lane's comments carry the goldens</h2>
  <ul>
${lanes}
  </ul>
  <p>
    A lane that writes many comments and carries few is the one a ranker has to learn to discount, and a lane that writes
    few and carries most of them needs no help. <b>This breakdown is the input to the ranking change rather than a
    description of it</b>: the next dispatch replaces the score with one fitted to these rows and is accepted or refused
    against the ceiling column above.
  </p>

      `;
  const shipped = ours.shipped;
  const atBest = ours.verdict.ceilingAtBestCut ?? shipped;
  return `  <h2>What selection is worth, priced at zero</h2>
  <p>
    The same ${String(shipped.emitted)} comments the board scored, cut to <b>k per pull request</b> and re-scored from
    the recorded verdicts — no model call, no new sample, so any movement is the ordering and nothing else.
    <b>The ceiling column is a bound, not an optimiser</b>: at a budget of <code>k</code> no ordering can credit more
    than <code>min(k, ν)</code> goldens per pull request, where <code>ν</code> is the maximum matching over every comment
    that pull request wrote. The gap between the emitted and ceiling columns is therefore everything a ranker can win.
  </p>
  <p>
    <b>F1 legacy order is the same comments, cut the same way, in the order the engine emitted them before R-259</b> —
    the additive actionability score first, then agreement, then severity, then arrival. It is re-derived from each
    row's own recorded score and evidence, so <b>the two F1 columns differ in the ordering and in nothing else</b>:
    same comments, same verdicts, same budget, one purchase.
    ${
      legacy?.available === true
        ? `At the cut the current order chose, the previous policy read <b>${pct(legacy.atEmittedCut?.f1 ?? 0)}</b>
    against <b>${pct(ours.verdict.bestCut.f1)}</b> — <b>${signed(ours.legacy.gainAtEmittedCut)}</b> for putting severity
    first. Its own best cut was <code>k = ${String(legacy.bestCut.budget)}</code> at <b>${pct(legacy.bestCut.f1)}</b>.`
        : `This matrix carries no score per candidate, so the previous policy cannot be re-derived from it and the
    column is <code>—</code> rather than a repeat of the emitted numbers. The R-259 dispatch fills it.`
    }
  </p>
  <p>
    <b>F1 breadth order is the R-261 policy on the same rows</b> — severity first, then the number of earlier comments
    on the same path, then score, then arrival. ${
      crowded?.available === true
        ? `At its own best cut <code>k = ${String(crowded.bestCut.budget)}</code> it reads
    <b>${pct(crowded.bestCut.f1)}</b> against
    <b>${pct(crowded.curve.find((point) => point.budget === crowded.bestCut.budget)?.f1 ?? 0)}</b> for the emitted
    order at the same budget (<b>${signed(crowded.gainAtBestCut)}</b>), with
    <b>${crowded.remainingLoss.toFixed(4)}</b> points still owed to a perfect ordering there.`
        : `This matrix records no rank keys, so the breadth order cannot be re-derived from it and the column is
    <code>—</code> rather than a repeat of the emitted numbers. The R-261 dispatch fills it.`
    }
  </p>
  <p>
    <b>F1 corroborated order is the R-262 policy on the same rows</b> — severity first, then the fold count
    <code>agreement</code>, then the number of earlier comments on the same path, then score, then arrival. ${
      corroborated?.available === true
        ? `At its own best cut <code>k = ${String(corroborated.bestCut.budget)}</code> it reads
    <b>${pct(corroborated.bestCut.f1)}</b> against
    <b>${pct(corroborated.curve.find((point) => point.budget === corroborated.bestCut.budget)?.f1 ?? 0)}</b> for the
    emitted order at the same budget (<b>${signed(corroborated.gainAtBestCut)}</b>), with
    <b>${corroborated.remainingLoss.toFixed(4)}</b> points still owed to a perfect ordering there.`
        : `This matrix records no rank keys, so the corroboration order cannot be re-derived from it and the column is
    <code>—</code> rather than a repeat of the emitted numbers.`
    }
  </p>
  <div class="cards">
    <div class="card"><div class="k">Best cut of these comments</div><div class="v ${ours.verdict.bestCutGain >= 0 ? 'win' : 'loss'}">k = ${String(ours.verdict.bestCut.budget)}</div></div>
    <div class="card"><div class="k">F1 at that cut</div><div class="v ${ours.verdict.bestCutGain >= 0 ? 'win' : 'loss'}">${pct(ours.verdict.bestCut.f1)} (${signed(ours.verdict.bestCutGain)} pts)</div></div>
    <div class="card"><div class="k">Perfect ordering, same budget</div><div class="v">${pct(atBest.f1)} (${signed(ours.verdict.gainFromRanking)} pts)</div></div>
    <div class="card"><div class="k">Goldens these comments can reach</div><div class="v">${String(ours.verdict.reachable?.truePositives ?? 0)} / ${String(ours.goldens)}</div></div>
    <div class="card"><div class="k">Legacy order, at this cut</div><div class="v ${
      legacy?.available === true && legacy.gainAtEmittedCut > 0 ? 'win' : ''
    }">${
      legacy?.available === true
        ? `${pct(legacy.atEmittedCut?.f1 ?? 0)} (${signed(-legacy.gainAtEmittedCut)} pts)`
        : 'not recorded'
    }</div></div>
    <div class="card"><div class="k">Breadth order, best cut</div><div class="v ${
      crowded?.available === true && crowded.gainAtBestCut > 0 ? 'win' : ''
    }">${
      crowded?.available === true
        ? `k = ${String(crowded.bestCut.budget)} · ${pct(crowded.bestCut.f1)} (${signed(crowded.gainAtBestCut)} pts)`
        : 'not recorded'
    }</div></div>
    <div class="card"><div class="k">Corroboration order, best cut</div><div class="v ${
      corroborated?.available === true && corroborated.gainAtBestCut > 0 ? 'win' : ''
    }">${
      corroborated?.available === true
        ? `k = ${String(corroborated.bestCut.budget)} · ${pct(corroborated.bestCut.f1)} (${signed(corroborated.gainAtBestCut)} pts)`
        : 'not recorded'
    }</div></div>
    <div class="card"><div class="k">Ranking still owes</div><div class="v">${
      corroborated?.available === true
        ? `${corroborated.remainingLoss.toFixed(4)} pts`
        : crowded?.available === true
          ? `${crowded.remainingLoss.toFixed(4)} pts`
          : ours.reordered?.available === true
            ? `${ours.reordered.remainingLoss.toFixed(4)} pts`
            : '—'
    }</div></div>
  </div>
  <table>
    <thead>
      <tr><th scope="col">k</th><th class="num" scope="col">Comments</th><th class="num" scope="col">TP</th>
      <th class="num" scope="col">Reachable</th><th class="num" scope="col">Precision</th><th class="num" scope="col">Recall</th>
      <th class="num" scope="col">F1 emitted</th><th class="num" scope="col">F1 legacy order</th><th class="num" scope="col">F1 breadth order</th><th class="num" scope="col">F1 corroborated order</th><th class="num" scope="col">F1 at ceiling</th><th class="num" scope="col">Ranking's loss</th></tr>
    </thead>
    <tbody>
${rows}
    </tbody>
  </table>
${laneSection}`;
}

/** **The bars on one scale**, because three metrics over two arms drawn at two maxima is three charts pretending to be one. */
function barRow(label, value, widest, tone) {
  const width = Math.max(1, Math.round((value / widest) * 100));
  return `        <tr>
          <th scope="row">${label}</th>
          <td class="plot"><span class="track"><span class="fill ${tone}" style="width:${String(width)}%"></span></span></td>
          <td class="num">${pct(value)}</td>
        </tr>`;
}

/**
 * **The switch, priced against the arm it was registered against.**
 *
 * §279.4 registered one device and one falsifier before buying them: the remark pass at `remarks: on`, on the same fifty
 * rows, refused if our F1 stayed at or below the competitor's. **This section prints the verdict rather than the intent**,
 * and it prints the two differences that explain it - the volume the switch bought and the credited comments it
 * displaced - because a device that adds comments and loses credits is a device that reshuffled the same budget.
 */
function switchSection(record, ablation) {
  if (ablation === null)
    return `  <h2>What is registered next, and what it costs</h2>
  <p>
    The engine's sixth call — the <b>remark pass</b>, whose contract is <em>the remarks a senior reviewer leaves and a
    compiler cannot check</em> — is off by default because it failed on AACR (§53: <code>+8</code> goldens for
    <code>+91</code> comments, a marginal precision of <code>0.088</code>). <b>Martian's goldens are exactly those
    remarks</b>, so this board is the corpus that can say whether the earlier refusal was about the device or about the
    board. The ablation is a dispatch of this same job at <code>remarks: on</code>, the competitor replayed rather than
    re-bought, the judge cache reused: <b>≈ $0.15 of review and ≈ $1 of judging</b>, and it is registered before it runs.
  </p>`;

  const off = record.rows.find((row) => row.isOurs);
  const on = ablation.rows.find((row) => row.isOurs);
  const theirs = record.rows.find((row) => !row.isOurs);
  if (off === undefined || on === undefined || theirs === undefined)
    throw new Error('the ablation must hold our arm, and the record both arms');
  const delta = {
    f1: on.f1 - off.f1,
    precision: on.precision - off.precision,
    recall: on.recall - off.recall,
    comments: on.candidates - off.candidates,
    credited: on.tp - off.tp,
  };
  const refused = on.f1 <= theirs.f1;
  const row = (label, arm) => `      <tr>
        <th scope="row">${label}</th>
        <td class="num">${String(arm.candidates)}</td>
        <td class="num">${String(arm.tp)} / ${String(arm.fp)} / ${String(arm.fn)}</td>
        <td class="num">${pct(arm.precision)}</td>
        <td class="num">${pct(arm.recall)}</td>
        <td class="num"><b>${pct(arm.f1)}</b></td>
      </tr>`;
  return `  <h2>The switch, priced</h2>
  <p>
    The device §279.4 registered before buying it: the engine's sixth call, at <code>remarks: on</code>, on these same
    ${String(record.corpus.pullRequests)} pull requests and ${String(record.corpus.goldens)} goldens, competitor replayed
    rather than re-bought, judge cache warm.
  </p>
  <table>
    <thead>
      <tr><th scope="col">Arm</th><th class="num" scope="col">Comments</th><th class="num" scope="col">TP / FP / FN</th>
      <th class="num" scope="col">Precision</th><th class="num" scope="col">Recall</th><th class="num" scope="col">F1</th></tr>
    </thead>
    <tbody>
${row('<code>remarks: off</code> (the shipped engine)', off)}
${row('<code>remarks: on</code> (the ablation)', on)}
${row(`<code>${theirs.tool}</code> (the bar)`, theirs)}
    </tbody>
  </table>
  <p>
    <b>${refused ? 'Refused' : 'Accepted'}</b> against the falsifier §279.4 wrote down — <em>our F1 at or below
    ${pct(theirs.f1)}</em> — because the switch reads <b>${pct(on.f1)}</b> against <b>${pct(off.f1)}</b> with it off:
    <b>${signed(delta.f1)} F1</b>, ${signed(delta.precision)} precision and ${signed(delta.recall)} recall, for
    <b>${delta.comments >= 0 ? '+' : '−'}${String(Math.abs(delta.comments))}</b> comments and
    <b>${delta.credited >= 0 ? '+' : '−'}${String(Math.abs(delta.credited))}</b> credited. <b>So the device did not add a
    bucket, it reshuffled one</b> — which is what a sixth call that writes a handful of remarks across fifty diffs does.
  </p>`;
}

/**
 * **The second switch, on its own axis and against the same bar.**
 *
 * §282 registered *breadth per lane* before buying it, with a decision table rather than a single number: a device that
 * widens the review can fail by being worse, by being wider at an unchanged level, or by not widening at all, and the
 * three have different next steps. **So this section prints the verdict and the shape**, both computed from the two
 * records - the word from the falsifier, the sentence from the ratio between what the lanes wrote and what they wrote
 * before.
 *
 * **Why a section and not a fourth row of `switchSection`.** The remark pass and the slots' owner are different devices
 * on different axes, and one table holding both would let a reader attribute one device's delta to the other. The bar is
 * the same in both because the question on this board is the same: can this reviewer reach the competitor at all.
 */
function breadthSection(record, breadth) {
  if (breadth === null) return '';
  const shared = record.rows.find((row) => row.isOurs);
  const lane = breadth.rows.find((row) => row.isOurs);
  // **The bar comes from the ablation's own judging**, not from the board's, because the two runs were judged on
  // different days and the judge is not deterministic: the same 524 competitor comments were read twice and landed at
  // `96 / 428 / 77` and `98 / 426 / 75`. A section that quoted the board's number beside this run's counts would put two
  // judgements in one table; a section that quotes this run's number and says the other one exists is a measurement.
  const theirs = breadth.rows.find((row) => !row.isOurs);
  const board = record.rows.find((row) => !row.isOurs);
  if (shared === undefined || lane === undefined || theirs === undefined)
    throw new Error('the breadth record must hold our arm, and the board both arms');
  const delta = {
    f1: lane.f1 - shared.f1,
    precision: lane.precision - shared.precision,
    recall: lane.recall - shared.recall,
    comments: lane.candidates - shared.candidates,
    credited: lane.tp - shared.tp,
  };
  const accepted = lane.f1 > theirs.f1;
  const widened = shared.candidates === 0 ? 0 : lane.candidates / shared.candidates;
  // **What the judge did between the two runs**, because a bar that moves by more than the corpus's minimum detectable
  // effect is a bar that has to be quoted as a range rather than as a number.
  const barShift = board === undefined ? 0 : theirs.f1 - board.f1;
  const barNote =
    Math.abs(barShift) < 1e-9
      ? ''
      : `  <p>
    <b>The bar itself moved between the two runs.</b> The same ${String(theirs.candidates)} competitor comments, judged
    on the same corpus by the same model, read <b>${pct(board.f1)}</b> in run
    <code>${String(record.run.id ?? '—')}</code> and <b>${pct(theirs.f1)}</b> in run
    <code>${String(breadth.run.id ?? '—')}</code> — <b>${signed(barShift)}</b>, which is larger than the
    <code>0.0126</code> this corpus supports as a minimum detectable effect. <b>Two judgements of one arm are an interval
    rather than a point</b>, and every comparison against this bar inherits its width.
  </p>`;
  const row = (label, arm) => `      <tr>
        <th scope="row">${label}</th>
        <td class="num">${String(arm.candidates)}</td>
        <td class="num">${String(arm.tp)} / ${String(arm.fp)} / ${String(arm.fn)}</td>
        <td class="num">${pct(arm.precision)}</td>
        <td class="num">${pct(arm.recall)}</td>
        <td class="num"><b>${pct(arm.f1)}</b></td>
      </tr>`;
  // **The switch is read by one scope and not the other**, so a pair measured through the file scope measured the arm
  // against itself. This is not a caveat about the size of the effect: it is a statement that there was no device, and a
  // page that priced one would be repeating §283's mistake on the page that reports it.
  const scope = record.configuration === null ? null : (record.configuration.scope ?? null);
  const sameScope = scope === 'file' && (breadth.configuration?.scope ?? null) === 'file';
  const reading = sameScope
    ? `  <p>
    <b>The switch could not engage, so this pair prices the reviewer against itself.</b> Both records were produced
    through <code>reviewDiff</code> (<code>scope: file</code>), where <code>breadthContract</code> is never read — the
    contract that names the slots is composed only when the scope is <code>pull-request</code>. So the two rows are one
    arm sampled twice, and <b>what they measure is the engine's own run-to-run spread</b>:
    ${String(Math.abs(delta.comments))} comments and ${Math.abs(delta.f1 * 100).toFixed(2)} F1 points on the same input,
    the same prompt and the same judge. <b>That is the number every device on this board has to clear</b>, and §284.4 is
    where it is written down.
  </p>`
    : widened < 1.5
      ? `  <p>
    <b>The contract was not the constraint.</b> The lanes wrote ${widened.toFixed(2)}× what they wrote under a
    shared budget, which is nothing the next contract can move - so the constraint is in the call rather than in the
    sentence: what the model is shown, how warm it is, and how much room its answer has.
  </p>`
      : accepted
        ? `  <p>
    <b>Wider, and it pays.</b> More candidates at a precision that held is the one shape §279.2's arithmetic said
    would clear the bar, and it is now a measurement rather than a bound.
  </p>`
        : delta.f1 < 0
          ? `  <p>
    <b>Wider and worse.</b> The lanes wrote more and were credited with less, so the marginal comment is wrong
    more often than the average one - the same shape §281 found in a sixth producer, arriving here through the five that
    already existed.
  </p>`
          : `  <p>
    <b>Wider, still behind.</b> The hypothesis holds in direction and not in size: the extra candidates carry
    enough goldens to raise F1 and not enough to reach the competitor, so the next device is a filter over the marginal
    comment rather than a wider producer.
  </p>`;
  return `
  <h2>Whose slots they are</h2>
  <p>
    ${
      sameScope
        ? `§282 registered this device before buying it — the five lanes keep their own three slots instead of spending one
    twelve-comment budget — and the arm was dispatched. <b>It was measured through an entry point where the contract it
    changes is never composed</b>, which is why the two rows below differ by less than the reviewer differs from itself
    and why the pair is kept: it is the only clean measurement of that spread on this corpus.`
        : `§282 registered the second device before buying it: the five lanes keep their own three slots each instead of
    spending one twelve-comment budget, and the engine's cap follows them to fifteen. <b>This is not the budget being
    raised</b> — the twelve never bound, no pull request reached eight — it is the sentence that told the model how to
    spend, rewritten to say the slots are the lane's.`
    }
  </p>
  <table>
    <thead>
      <tr><th scope="col">Arm</th><th class="num" scope="col">Comments</th><th class="num" scope="col">TP / FP / FN</th>
      <th class="num" scope="col">Precision</th><th class="num" scope="col">Recall</th><th class="num" scope="col">F1</th></tr>
    </thead>
    <tbody>
${row('<code>breadth: shared</code> (the shipped engine)', shared)}
${row('<code>breadth: lane</code> (the ablation)', lane)}
${row(`<code>${theirs.tool}</code> (the bar)`, theirs)}
    </tbody>
  </table>
  <p>
    ${
      sameScope
        ? `<b>Not priced against the falsifier</b>, because the device it was registered for did not run: the switch reads
    <b>${pct(lane.f1)}</b> against <b>${pct(shared.f1)}</b>, ${signed(delta.f1)} F1, and both rows carry the same
    <code>scope</code>.`
        : `<b>${accepted ? 'Accepted' : 'Refused'}</b> against the falsifier §282 wrote down — <em>our F1 at or below
    ${pct(theirs.f1)}</em> — because the switch reads <b>${pct(lane.f1)}</b> against <b>${pct(shared.f1)}</b> with it
    shared: <b>${signed(delta.f1)} F1</b>, ${signed(delta.precision)} precision and ${signed(delta.recall)} recall, for
    <b>${delta.comments >= 0 ? '+' : '−'}${String(Math.abs(delta.comments))}</b> comments and
    <b>${delta.credited >= 0 ? '+' : '−'}${String(Math.abs(delta.credited))}</b> credited.`
    }
  </p>
${barNote === '' ? reading : `${reading}\n${barNote}`}`;
}

/**
 * **The same fifty rows measured through the entry point the product ships**, beside the ones the board above used.
 *
 * The board's arms were produced by `reviewDiff(createDiff('PR.diff', …))` - a multi-file pull request handed to the
 * single-file entry point as the content of one file named after the document type. **Two things follow, and neither is
 * visible in a table of precision and recall**: the diff was truncated at the single-file budget, and every comment was
 * filed under `path: 'unknown'`, because the only path available was the synthetic one.
 *
 * **The section is drawn from a record, not from a sentence.** The profile is the corpus's own arithmetic
 * (`benchmarks/martian-corpus-view.json`), and the f1 delta is the two arms' own rows, so a reader can check either
 * against the files behind the page.
 */
function viewSection(record, view, profile) {
  if (view === null) return '';
  const clipped = record.rows.find((row) => row.isOurs);
  const shipped = view.rows.find((row) => row.isOurs);
  const theirs = view.rows.find((row) => !row.isOurs);
  if (clipped === undefined || shipped === undefined || theirs === undefined)
    throw new Error('the view record must hold our arm, and the board our arm too');
  const delta = {
    f1: shipped.f1 - clipped.f1,
    precision: shipped.precision - clipped.precision,
    recall: shipped.recall - clipped.recall,
    comments: shipped.candidates - clipped.candidates,
    credited: shipped.tp - clipped.tp,
  };
  // **The falsifier, as R-257 wrote it before the dispatch**: the higher of the clipped arm's own two draws. A device
  // that lands inside the noise is not a device, and a page that called it one would be repeating §283's mistake.
  const falsifier = Number(record.rows.find((row) => row.isOurs).f1);
  const refused = shipped.f1 <= falsifier;
  const row = (label, arm, entry) => `      <tr>
        <th scope="row">${label}</th>
        <td>${entry}</td>
        <td class="num">${String(arm.candidates)}</td>
        <td class="num">${String(arm.tp)} / ${String(arm.fp)} / ${String(arm.fn)}</td>
        <td class="num">${pct(arm.precision)}</td>
        <td class="num">${pct(arm.recall)}</td>
        <td class="num"><b>${pct(arm.f1)}</b></td>
      </tr>`;
  const profileNote =
    profile === null
      ? ''
      : `${String(profile.rowsOverClip)} of its ${String(profile.rows)} pull requests are longer than that clip, the median is
    <b>${String(Math.round(profile.medianChars))}</b> characters and the longest is <b>${String(profile.maxChars)}</b>, so
    <b>${(profile.clippedFraction * 100).toFixed(1)}%</b> of the corpus's diff text never reached a lane.`;
  // **What each arm actually showed**, from the corpus's own rows for the clipped one and from the run's report for the
  // other: an arm that showed 26% of a corpus and one that showed 80% are not two prompts, and the page should say which
  // is which rather than leave a reader to infer it from a character budget.
  const offered = Array.isArray(profile?.entries)
    ? profile.entries.reduce((sum, row) => sum + Number(row.chars ?? 0), 0)
    : 0;
  const clippedShown =
    offered === 0
      ? null
      : profile.entries.reduce(
          (sum, row) => sum + Math.min(Number(row.chars ?? 0), profile.clip),
          0,
        ) / offered;
  const shippedShown =
    typeof view.configuration?.shown?.of === 'number' && view.configuration.shown.of > 0
      ? view.configuration.shown.chars / view.configuration.shown.of
      : null;
  return `  <h2>The view, and what the clip cost</h2>
  <p>
    <b>Every figure above was produced by an arm that read each pull request through the single-file entry point.</b>
    <code>reviewDiff</code> truncates at <b>8 000</b> characters - a budget sized for one file, which the engine's own
    comment beside <code>maxDiffLengthPerPullRequest</code> says keeps &ldquo;the first four thousand characters and the
    last four thousand&rdquo; of a hundred-file change. ${profileNote} <b>And every comment was filed under
    <code>path: 'unknown'</code></b>, because the only path available was the synthetic one, so no comment could be
    grounded against the change it describes.
  </p>
  <table>
    <thead>
      <tr><th scope="col">Arm</th><th scope="col">Entry point</th><th class="num" scope="col">Comments</th>
      <th class="num" scope="col">TP / FP / FN</th><th class="num" scope="col">Precision</th>
      <th class="num" scope="col">Recall</th><th class="num" scope="col">F1</th></tr>
    </thead>
    <tbody>
${row('the board above', clipped, '<code>reviewDiff</code>, 8 000, one synthetic path')}
${row('this run', shipped, '<code>reviewPullRequest</code>, 48 000, real paths')}
${row(`<code>${theirs.tool}</code> (the bar, as this run judged it)`, theirs, 'their own pipeline, the whole diff')}
    </tbody>
  </table>
  <p>
    <b>${refused ? 'Refused' : 'Accepted'}</b> against the falsifier R-257 wrote before the dispatch — <em>our F1 at or
    below ${pct(falsifier)}</em>, the higher of the clipped arm's two draws — because the shipped entry point reads
    <b>${pct(shipped.f1)}</b> against <b>${pct(clipped.f1)}</b>: <b>${signed(delta.f1)} F1</b>,
    ${signed(delta.precision)} precision and ${signed(delta.recall)} recall, for
    <b>${delta.comments >= 0 ? '+' : '−'}${String(Math.abs(delta.comments))}</b> comments and
    <b>${delta.credited >= 0 ? '+' : '−'}${String(Math.abs(delta.credited))}</b> credited.
  </p>
  <p>
    ${
      refused
        ? delta.recall > 0.05
          ? `<b>The view was the constraint on recall, and the loss moved from finding to choosing.</b>${
              shippedShown === null || clippedShown === null
                ? ''
                : ` The shipped entry point showed <b>${(shippedShown * 100).toFixed(1)}%</b> of the corpus's diff text
    against the clipped arm's <b>${(clippedShown * 100).toFixed(1)}%</b>`
            }${shippedShown === null || clippedShown === null ? '' : ','} and the reviewer credits <b>${String(shipped.tp)}</b>
    goldens instead of ${String(clipped.tp)}: recall more than doubles, and the distance to the competitor's recall falls
    from <b>${Math.abs((theirs.recall - clipped.recall) * 100).toFixed(2)}</b> points to
    <b>${Math.abs((theirs.recall - shipped.recall) * 100).toFixed(2)}</b>. <b>The comments it added were not free</b>:
    ${String(delta.comments)} more of them bought ${String(delta.credited)} more credits, a marginal precision of
    <b>${delta.comments === 0 ? '—' : (delta.credited / delta.comments).toFixed(3)}</b>, so precision fell and F1 with it.
    <b>That is the falsifier firing and the finding arriving at once</b>: the reviewer could not see enough, it can now,
    and what it cannot do is choose.`
          : `<b>So the view was not the constraint either.</b> More of the corpus visible, a real path on every finding, and
    the same number of credits - which leaves the corpus and the model's own prior as the only explanations this instrument
    can still distinguish, and makes the next device a question about <em>what</em> is reviewed rather than about how much
    of it is shown.`
        : `<b>So part of the loss was the clip, and the board has to say so from now on.</b> The figure every earlier
    round compared against the competitor was produced on ${profile === null ? 'a truncated view' : `${(profile.clippedFraction * 100).toFixed(1)}% of the corpus's text`},
    which makes those comparisons a lower bound on what this reviewer does rather than an estimate of it.`
    }
  </p>`;
}

/**
 * **The page, as one string.** Pure, so a test can check it without a browser and CI can compare bytes.
 *
 * `ablation` is a second record of the same fifty rows with one engine switch flipped - `remarks: on` in §281's case -
 * and it is drawn as a third arm rather than as a second page, because **a device tested on another run is a device
 * compared across two runs**. When it is absent the page is the two-arm board it was before, so a round that bought no
 * ablation still has a page.
 */
export function page(
  record,
  ablation = null,
  breadth = null,
  view = null,
  profile = null,
  selection = null,
) {
  const ours = record.rows.find((row) => row.isOurs);
  const theirs = record.rows.find((row) => !row.isOurs);
  if (ours === undefined || theirs === undefined)
    throw new Error('the record must hold one row per arm, one of them ours');
  const widest = Math.max(...record.rows.flatMap((row) => [row.precision, row.recall, row.f1]));
  const perPr = record.rows.map((row) => ({
    tool: row.tool,
    per: row.candidates / record.corpus.pullRequests,
  }));

  const rows = record.rows
    .map(
      (row) => `      <tr class="${row.isOurs ? 'ours' : ''}">
        <th scope="row">${row.isOurs ? '<code>agentix-e</code> (ours)' : `<code>${row.tool}</code>`}</th>
        <td class="num">${String(row.candidates)}</td>
        <td class="num">${String(row.tp)} / ${String(row.fp)} / ${String(row.fn)}</td>
        <td class="num">${pct(row.precision)}</td>
        <td class="num">${pct(row.recall)}</td>
        <td class="num"><b>${pct(row.f1)}</b></td>
        <td class="num">${pct(row.f05)}</td>
        <td class="num">${pct(row.f2)}</td>
      </tr>`,
    )
    .join('\n');

  const bars = record.rows
    .flatMap((row) => [
      barRow(`${row.tool} · precision`, row.precision, widest, row.isOurs ? 'ours' : 'theirs'),
      barRow(`${row.tool} · recall`, row.recall, widest, row.isOurs ? 'ours' : 'theirs'),
      barRow(`${row.tool} · F1`, row.f1, widest, row.isOurs ? 'ours' : 'theirs'),
    ])
    .join('\n');

  const volumes = perPr
    .map(
      (entry) =>
        `        <li><code>${entry.tool}</code> — <b>${entry.per.toFixed(2)}</b> comments per pull request</li>`,
    )
    .join('\n');

  const lead = record.lead ?? { f1: 0, precision: 0, recall: 0, volumeRatio: null };

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>The field's own judge — two reviewers, one model</title>
<style>
  :root { --ink:#12161c; --muted:#5b6673; --line:#dfe4ea; --bg:#fbfcfd; --pass:#0d7a43; --fail:#a3231b; --ours:#2f5d9e; --theirs:#8a6d3b; }
  * { box-sizing:border-box; }
  body { margin:0; padding:40px 24px 72px; background:var(--bg); color:var(--ink);
         font:15px/1.55 -apple-system,BlinkMacSystemFont,"Segoe UI",Inter,Helvetica,Arial,sans-serif; }
  main { max-width:1040px; margin:0 auto; }
  h1 { font-size:26px; line-height:1.25; margin:0 0 6px; letter-spacing:-0.01em; }
  .lede { color:var(--muted); margin:0 0 28px; max-width:76ch; }
  h2 { font-size:15px; text-transform:uppercase; letter-spacing:0.08em; color:var(--muted); margin:34px 0 10px; }
  table { border-collapse:collapse; width:100%; background:#fff; border:1px solid var(--line); border-radius:10px; overflow:hidden; }
  th, td { text-align:left; padding:10px 12px; border-bottom:1px solid var(--line); vertical-align:middle; }
  thead th { font-size:12px; text-transform:uppercase; letter-spacing:0.06em; color:var(--muted); background:#f5f7fa; }
  tbody tr:last-child th, tbody tr:last-child td { border-bottom:0; }
  tr.ours { background:#f6f9ff; }
  .num { font-variant-numeric:tabular-nums; text-align:right; }
  .plot { width:42%; }
  .track { display:block; height:10px; background:#eef1f5; border-radius:6px; overflow:hidden; }
  .fill { display:block; height:100%; border-radius:6px; }
  .fill.ours { background:var(--ours); }
  .fill.theirs { background:var(--theirs); }
  .cards { display:grid; grid-template-columns:repeat(auto-fit,minmax(220px,1fr)); gap:12px; }
  .card { background:#fff; border:1px solid var(--line); border-radius:10px; padding:14px 16px; }
  .card .k { font-size:12px; text-transform:uppercase; letter-spacing:0.06em; color:var(--muted); }
  .card .v { font-size:22px; font-variant-numeric:tabular-nums; margin-top:2px; }
  .card .v.win { color:var(--pass); }
  .card .v.loss { color:var(--fail); }
  ul { margin:8px 0 0; padding-left:20px; }
  code { font-size:13px; }
  footer { margin-top:36px; color:var(--muted); font-size:13px; }
</style>
</head>
<body>
<main>
  <h1>The field's own judge, on the field's own fifty pull requests</h1>
  <p class="lede">
    Two reviewers, one corpus, one judge, one model. <b>${String(record.corpus.pullRequests)} pull requests</b> and
    <b>${String(record.corpus.goldens)} golden review comments</b>, scored with the benchmark's own prompt
    (<code>${record.judge.prompt}</code>) and <code>${record.judge.model}</code> behind both the reviewers and the judge.
    ${record.caveat}
  </p>

  <div class="cards">
    <div class="card"><div class="k">F1 against the field</div><div class="v ${lead.f1 >= 0 ? 'win' : 'loss'}">${signed(lead.f1)} pts</div></div>
    <div class="card"><div class="k">Precision</div><div class="v ${lead.precision >= 0 ? 'win' : 'loss'}">${signed(lead.precision)} pts</div></div>
    <div class="card"><div class="k">Recall</div><div class="v ${lead.recall >= 0 ? 'win' : 'loss'}">${signed(lead.recall)} pts</div></div>
    <div class="card"><div class="k">Our volume, as a share of theirs</div><div class="v">${(Number(lead.volumeRatio ?? 0) * 100).toFixed(1)}%</div></div>
  </div>

  <h2>The two rows</h2>
  <table>
    <thead>
      <tr><th scope="col">Reviewer</th><th class="num" scope="col">Comments</th><th class="num" scope="col">TP / FP / FN</th>
      <th class="num" scope="col">Precision</th><th class="num" scope="col">Recall</th><th class="num" scope="col">F1</th>
      <th class="num" scope="col">F0.5</th><th class="num" scope="col">F2</th></tr>
    </thead>
    <tbody>
${rows}
    </tbody>
  </table>

  <h2>The three metrics, on one scale</h2>
  <table>
    <thead><tr><th scope="col">Arm · metric</th><th class="plot" scope="col"></th><th class="num" scope="col">Value</th></tr></thead>
    <tbody>
${bars}
    </tbody>
  </table>

  <h2>What the loss is made of</h2>
  <p>
    Both arms were judged on the same ${String(record.corpus.goldens)} goldens, so the difference is not coverage of the
    corpus. <b>It is how many comments each arm wrote.</b>
  </p>
  <ul>
${volumes}
  </ul>
  <p>
    We win <b>precision</b> — ${pct(ours.precision)} against ${pct(theirs.precision)}, ${String(ours.tp)} of
    ${String(ours.candidates)} comments credited against ${String(theirs.tp)} of ${String(theirs.candidates)} — and
    <b>F0.5</b>, which weights precision. We lose <b>recall</b> by ${Math.abs(Number(lead.recall) * 100).toFixed(2)} points
    because ${String(theirs.fn)} goldens are unaddressed by ours against ${String(ours.fn)} by theirs.
    ${optionSentence(ours, ours.candidates / record.corpus.pullRequests)}
    ${
      view === null
        ? ''
        : `<b>On the arm this board was measured on</b> — and the entry-point section below shows what that arm was
    <em>not</em> showing.`
    }
  </p>

${switchSection(record, ablation)}${breadthSection(record, breadth)}${viewSection(record, view, profile)}${selectionSection(selection)}

  <footer>
    Record: <code>benchmarks/martian-field.json</code> (run <code>${String(record.run.id ?? '—')}</code>, artifact
    <code>${String(record.run.artifact ?? '—')}</code>, benchmark commit <code>${String(record.corpus.commit ?? '—').slice(0, 12)}</code>).
    Engine: <code>remarks: ${record.configuration.remarks}</code> (${record.configuration.source}).${
      typeof record.configuration.ranking === 'string'
        ? ` Ranking: <code>${record.configuration.ranking}</code>.`
        : ''
    }
    Metric: <code>${record.protocol ?? 'first-match'}</code>${(record.protocol ?? null) === null ? ' (measured before R-258, whose arms used a first-match walk; the entry-point arm and the curve below are a maximum matching)' : ''}.${
      breadth === null
        ? ''
        : ` Second switch: <code>benchmarks/martian-field-breadth-lane.json</code> (run <code>${String(breadth.run.id ?? '—')}</code>).`
    }${
      view === null
        ? ''
        : ` Entry-point arm: <code>benchmarks/martian-field-pr-scope.json</code> (run <code>${String(view.run.id ?? '—')}</code>)${
            typeof view.configuration?.ranking === 'string'
              ? `, ranking <code>${view.configuration.ranking}</code>`
              : ''
          }.`
    } Regenerate with <code>node scripts/martian-field-page.mjs</code>; CI compares bytes with <code>--check</code>.
  </footer>
</main>
</body>
</html>
`;
}

function main() {
  const argv = process.argv.slice(2);
  const value = (flag) => {
    const at = argv.indexOf(flag);
    return at === -1 ? undefined : argv[at + 1];
  };
  // **A record other than the committed one**, so the page can be drawn from a run's own artifact end to end - which is
  // what the end-to-end case does, and what a reader checking one number by hand would do first.
  const source = value('--from') ?? SOURCE;
  // **The ablation belongs to the committed board and not to a caller's record.** A page drawn from a run's own artifact
  // has one record behind it, so borrowing the committed switch would mix two runs into one drawing.
  const ablationPath = value('--ablation') ?? (source === SOURCE ? ABLATION : undefined);
  const ablation =
    ablationPath !== undefined && existsSync(ablationPath)
      ? JSON.parse(readFileSync(ablationPath, 'utf8'))
      : null;
  // **The second switch follows the same rule**, and for the same reason: a page drawn from a run's own artifact has one
  // record behind it, so borrowing the committed breadth arm would mix two runs into one drawing.
  const breadthPath = value('--breadth') ?? (source === SOURCE ? BREADTH : undefined);
  const breadth =
    breadthPath !== undefined && existsSync(breadthPath)
      ? JSON.parse(readFileSync(breadthPath, 'utf8'))
      : null;
  // **The entry-point arm follows the same rule as the other two**: a page drawn from a caller's own artifact has one
  // record behind it, and borrowing the committed arm would put two runs in one drawing.
  const viewPath =
    value('--view') ?? (source === SOURCE && existsSync(SHIPPED_SCOPE) ? SHIPPED_SCOPE : undefined);
  const view =
    viewPath !== undefined && existsSync(viewPath)
      ? JSON.parse(readFileSync(viewPath, 'utf8'))
      : null;
  // **The profile travels with the view and never without it**, because the numbers it carries are what makes the section
  // a measurement rather than a caveat.
  const profilePath = value('--profile') ?? (view === null ? undefined : PROFILE);
  const profile =
    profilePath !== undefined && existsSync(profilePath)
      ? JSON.parse(readFileSync(profilePath, 'utf8'))
      : null;
  // **The curve follows the same rule as the other arms**: a page drawn from a caller's own artifact has one run behind
  // it, so the committed curve is borrowed only when the committed record is the one being drawn.
  const selectionPath =
    value('--selection') ?? (source === SOURCE && existsSync(SELECTION) ? SELECTION : undefined);
  const selection =
    selectionPath !== undefined && existsSync(selectionPath)
      ? JSON.parse(readFileSync(selectionPath, 'utf8'))
      : null;
  const html = page(
    JSON.parse(readFileSync(source, 'utf8')),
    ablation,
    breadth,
    view,
    profile,
    selection,
  );
  if (argv.includes('--check')) {
    const target = value('--check') ?? TARGET;
    const shipped = readFileSync(target, 'utf8');
    if (shipped !== html)
      throw new Error(
        `${target} does not match the record — rerun node scripts/martian-field-page.mjs`,
      );
    console.log(`MARTIAN-FIELD-PAGE ok: ${target} is drawn from the record`);
    return;
  }
  const target = value('--out') ?? TARGET;
  writeFileSync(target, html, 'utf8');
  console.log(`MARTIAN-FIELD-PAGE wrote ${target}`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main();
