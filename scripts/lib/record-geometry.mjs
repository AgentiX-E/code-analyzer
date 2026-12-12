// @code-analyzer — The competitor's record is two corpora in one file, and until now nothing said so
//
// **`benchmarks/aacr/competitor-baseline.json` holds ninety-five pull requests and calls itself a record of AACR.**
// §260.5 and §261.3 both read it that way - *"their 37.02 is over the ninety-five their baseline covers"* - and the
// standing target was written from that sentence: **meet 37.02 on a shared row set**, a measurement the campaign
// believed it had never taken.
//
// **The file's own provenance says otherwise, in a sentence nobody had checked against the rows:**
//
// > One file holds both because `resolveCompetitor` looks a row up by pull request, and a corpus's rows are not
// > invalidated by another corpus being recorded beside it.
//
// The record is **forty-seven AACR pull requests and forty-eight Martian ones**, and the partition is exact: no row is
// in both, and no row is in neither. So the "shared row set" of forty-seven that §261.3 printed is not *a part* of their
// ninety-five - **it is all of their AACR rows**, and the measurement the document said had never been taken was taken
// in the same section that said so.
//
// **Why this is a function and not a paragraph.** A claim about which rows a record holds decides what may be compared,
// which decides what a target is, which decides what the next dispatch buys. **A claim with that much behind it has to be
// recomputable from the files**, or the next round will read the same three sentences and plan the same two hundred
// pull requests.

/**
 * **Which corpus each recorded row belongs to, and the rows that belong to none.**
 *
 * `corpora` is a map of name to pull-request URLs. A row found in two corpora is a refusal rather than a count: **a row
 * that two answer keys both claim is a row whose goldens are ambiguous**, and a partition that quietly assigned it to
 * the first key would be a figure about neither.
 */
export function recordGeometry({ baseline, corpora }) {
  const pulls = Object.keys(baseline?.pulls ?? {});
  const membership = new Map();
  for (const [name, urls] of Object.entries(corpora)) {
    for (const url of urls) {
      const earlier = membership.get(url);
      if (earlier !== undefined && earlier !== name)
        throw new Error(
          `pull request ${url} is in both ${earlier} and ${name}; a row two answer keys claim has no unambiguous ` +
            'goldens, so no comparison may be drawn from it',
        );
      membership.set(url, name);
    }
  }

  const byCorpus = {};
  const inNeither = [];
  for (const pull of pulls) {
    const name = membership.get(pull);
    if (name === undefined) {
      inNeither.push(pull);
      continue;
    }
    byCorpus[name] = (byCorpus[name] ?? 0) + 1;
  }

  return {
    recorded: pulls.length,
    byCorpus,
    inNeither,
    // **The arithmetic has to close**, because the whole point of this file is that it did not: ninety-five rows against
    // forty-seven plus forty-eight is a partition, and a reader who sees the three numbers together can check it.
    closes:
      pulls.length ===
      Object.values(byCorpus).reduce((total, count) => total + count, 0) + inNeither.length,
  };
}
