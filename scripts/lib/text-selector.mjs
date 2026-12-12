// @code-analyzer — a text signal the pool did not carry, predicted for a pull request by the other pull requests
//
// **§263 priced the accuracy lever and found the pool's own booleans worth 0.49 of 4.08.** The twenty-five-feature
// logistic fit is no better: on this corpus it reads 8.79 % at 110 comments where the shipped order reads 9.53 %. The
// missing signal is the comment's words. This module learns a Bernoulli naive-Bayes log-odds over **unigrams and
// bigrams**, and every score is leave-one-pull-request-out: the pull request being ranked contributes neither its labels
// nor its tokens to the model that ranks it.
//
// **Why a corpus prior and not a shipped ranker.** The model is fitted on the other pull requests of the same artifact,
// so this is a measurement of whether text separates credited from uncredited comments, not a model deployed in the
// product. Shipping it would require a frozen training artifact and an inference path; claiming the LOPO reading as a
// product score would be the §128 defect with a classifier around it.
//
// **The arithmetic is written out because a classifier is easy to get subtly wrong.** For a held-out pull request, `p_v`
// and `n_v` are Laplace-smoothed document rates for token `v` among positive and negative training comments. The score is
// the log prior plus, for every token in the training vocabulary, the log odds of its presence or absence. Tokens absent
// from training have `p_v = n_v = 1/2` and therefore contribute exactly zero. The implementation sums the all-absent
// baseline once and adds the presence delta for the tokens a comment carries, which is the same expression without a
// vocabulary-sized loop per comment.

import { labelOf } from './ranker-replay.mjs';

/** Lower-cased word unigrams and adjacent bigrams; one-letter words carry no signal and are dropped. */
export function textTokens(text) {
  const words =
    String(text ?? '')
      .toLowerCase()
      .match(/[a-z][a-z0-9_]{1,}/gu) ?? [];
  const tokens = new Set(words);
  for (let at = 1; at < words.length; at += 1) tokens.add(`${words[at - 1]} ${words[at]}`);
  return [...tokens].sort();
}

const pullOf = (finding) => String(finding?.pr ?? '');

function fitTokenModel(tokenLists, labels, indices) {
  const positive = new Map();
  const negative = new Map();
  let positiveDocs = 0;
  let negativeDocs = 0;
  for (const at of indices) {
    const counts = labels[at] === 1 ? positive : negative;
    if (labels[at] === 1) positiveDocs += 1;
    else negativeDocs += 1;
    for (const token of tokenLists[at]) counts.set(token, (counts.get(token) ?? 0) + 1);
  }

  const vocabulary = [...new Set([...positive.keys(), ...negative.keys()])].sort();
  const present = new Map();
  let baseline = Math.log((positiveDocs + 1) / (negativeDocs + 1));
  for (const token of vocabulary) {
    const positiveRate = ((positive.get(token) ?? 0) + 1) / (positiveDocs + 2);
    const negativeRate = ((negative.get(token) ?? 0) + 1) / (negativeDocs + 2);
    const absence = Math.log((1 - positiveRate) / (1 - negativeRate));
    const presence =
      Math.log(positiveRate / (1 - positiveRate)) - Math.log(negativeRate / (1 - negativeRate));
    present.set(token, presence - absence);
    baseline += absence;
  }
  return { baseline, present, positiveDocs, negativeDocs, vocabulary: vocabulary.length };
}

function scoreTokenModel(model, tokenLists, indices) {
  return indices.map((at) => {
    let score = model.baseline;
    for (const token of tokenLists[at]) score += model.present.get(token) ?? 0;
    return score;
  });
}

/**
 * **Fit the text model on one training set.**
 *
 * The returned maps are the all-absent baseline and the per-token presence delta, so scoring a comment is proportional to
 * its length rather than to the training vocabulary. A model is data, not code: callers that want an independent test fit
 * it on one artifact and score another, while `textSelectorScores` fits one per held-out pull request.
 */
export function fitTextSelector(findings) {
  if (!Array.isArray(findings) || findings.length === 0)
    throw new Error(
      'a text selector needs findings to train on; an empty list has no signal to fit',
    );
  const tokens = findings.map((finding) => textTokens(finding?.text));
  const labels = findings.map(labelOf);
  return fitTokenModel(
    tokens,
    labels,
    findings.map((_, at) => at),
  );
}

/** **Score findings with a model fitted elsewhere.** A token the model never saw contributes exactly zero. */
export function scoreTextSelector(model, findings) {
  if (model === null || typeof model !== 'object' || !(model.present instanceof Map))
    throw new Error('scoring needs a fitted text selector, not an arbitrary object');
  const tokens = findings.map((finding) => textTokens(finding?.text));
  return scoreTokenModel(
    model,
    tokens,
    findings.map((_, at) => at),
  );
}

/**
 * **One score per finding, none from a model that saw its pull request.**
 *
 * The fold key is the pull request because the corpus holds goldens per pull request. A row with no pull request is
 * refused rather than folded into a shared `''` bucket, which would let every anonymous row train on every other one.
 */
export function textSelectorScores(findings) {
  if (!Array.isArray(findings) || findings.length === 0)
    throw new Error(
      'a text selector needs findings to rank; an empty list has no signal to measure',
    );
  const pulls = findings.map(pullOf);
  if (pulls.some((pull) => pull === ''))
    throw new Error(
      'a text selector needs the pull request on every finding; a row without one cannot be held out from its own labels',
    );

  const tokens = findings.map((finding) => textTokens(finding?.text));
  const labels = findings.map(labelOf);
  const all = findings.map((_, at) => at);
  const scores = new Array(findings.length).fill(0);
  for (const held of new Set(pulls)) {
    const training = all.filter((at) => pulls[at] !== held);
    const testing = all.filter((at) => pulls[at] === held);
    const model = fitTokenModel(tokens, labels, training);
    const scored = scoreTokenModel(model, tokens, testing);
    for (let at = 0; at < testing.length; at += 1) scores[testing[at]] = scored[at];
  }
  return scores;
}
