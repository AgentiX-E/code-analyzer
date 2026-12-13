// **How much of the corpus the model was actually shown**, derived from the diff sizes rather than asserted in prose.
//
// The Martian board's recall figure was produced by an arm that read each pull request through the single-file entry
// point, which truncates at `maxDiffLength`. **A reader of the board cannot see that from a table of precision and
// recall**, and the sentence "the diff was clipped" is worth exactly as much as the arithmetic behind it. So the sizes are
// committed, this script recomputes the totals from them, and `--check` refuses a record whose totals do not follow from
// its own rows - the same three-refusals discipline `martian-field.mjs` applies to the board.

import { readFileSync, writeFileSync } from 'node:fs';

/**
 * **The profile of a corpus against a budget.**
 *
 * `rowsOverClip` counts the pull requests that could not fit; `charsClipped` counts what the model never saw, which is the
 * number the sentence has to quote. **The median is computed rather than averaged**: one 252 000-character pull request
 * moves a mean by 5 000 characters and says nothing about the typical row.
 */
export function profile(rows, clip) {
  const sorted = rows.map((row) => row.chars).sort((a, b) => a - b);
  const total = sorted.reduce((sum, chars) => sum + chars, 0);
  const clipped = sorted.reduce((sum, chars) => sum + Math.max(0, chars - clip), 0);
  const middle = Math.floor(sorted.length / 2);
  // **An empty corpus has no median, and the answer is zero rather than `NaN`.** The first version computed
  // `(sorted[-1] + sorted[0]) / 2` over an empty array, so a run that reviewed nothing printed `NaN` characters - a
  // figure that looks like a defect in the arithmetic rather than a corpus with no rows.
  const median =
    sorted.length === 0
      ? 0
      : sorted.length % 2 === 1
        ? sorted[middle]
        : (sorted[middle - 1] + sorted[middle]) / 2;
  return {
    rows: sorted.length,
    chars: total,
    clip,
    rowsOverClip: sorted.filter((chars) => chars > clip).length,
    charsClipped: clipped,
    // **A fraction rather than a percentage**, so a reader can multiply it by a recall figure without a second rounding.
    clippedFraction: total === 0 ? 0 : clipped / total,
    medianChars: median,
    maxChars: sorted.length === 0 ? 0 : sorted[sorted.length - 1],
  };
}

/** The record, in the shape the page reads. */
export function recordOf({ corpus, clip, rows, measuredAt }) {
  return {
    schema: 'martian-corpus-view/v1',
    measuredAt,
    corpus,
    ...profile(rows, clip),
    // **`entries`, because `rows` is already the count** - and the first version of this record wrote both under one key,
    // so the audit compared an array to a number and refused it. Kept as the failure it was: the check is what noticed.
    entries: rows,
  };
}

/**
 * **The three refusals**, in the order they are checked: a record whose totals do not follow from its rows, a record whose
 * clip is not the number it claims, and a record with fewer rows than it says it has.
 */
export function audit(record) {
  const derived = profile(record.entries ?? [], record.clip);
  for (const key of ['rows', 'chars', 'rowsOverClip', 'charsClipped', 'medianChars', 'maxChars']) {
    if (record[key] !== derived[key])
      throw new Error(
        `the record's ${key} is ${String(record[key])} and its own entries make ${String(derived[key])}: a total that does ` +
          'not follow from the rows is a sentence rather than a measurement',
      );
  }
  if (Math.abs(record.clippedFraction - derived.clippedFraction) > 1e-12)
    throw new Error("the record's clipped fraction does not follow from its entries");
  return derived;
}

function main(argv) {
  const at = (name) => {
    const index = argv.indexOf(name);
    return index < 0 ? undefined : argv[index + 1];
  };
  const out = at('--out');
  const check = at('--check');
  const sizes = at('--sizes');
  if (check !== undefined) {
    audit(JSON.parse(readFileSync(check, 'utf8')));
    console.log('martian-corpus-view: the totals follow from the rows');
    return;
  }
  if (sizes === undefined || out === undefined) {
    console.error(
      'usage: martian-corpus-view.mjs --sizes <sizes.json> --out <record.json> | --check <record.json>',
    );
    process.exitCode = 2;
    return;
  }
  const input = JSON.parse(readFileSync(sizes, 'utf8'));
  const record = recordOf({
    corpus: input.corpus,
    clip: input.clip,
    rows: input.rows,
    measuredAt: input.measuredAt,
  });
  writeFileSync(out, JSON.stringify(record, null, 2) + '\n');
  console.log(
    `martian-corpus-view: ${String(record.rowsOverClip)} of ${String(record.rows)} rows over ${String(record.clip)}, ` +
      `${(record.clippedFraction * 100).toFixed(1)}% of the corpus's text unread`,
  );
}

if (process.argv[1] !== undefined && import.meta.url.endsWith(process.argv[1].split('/').pop()))
  main(process.argv.slice(2));
