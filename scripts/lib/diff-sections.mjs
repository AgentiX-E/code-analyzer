/**
 * **A unified diff, cut into the pieces the engine's two scopes read.**
 *
 * The engine has two entry points and they take different shapes: `reviewDiff` reads *one* file's patch, and
 * `reviewPullRequest` reads a list of `{path, diffText}` sections. A caller that hands a multi-file pull-request diff to
 * the first one is not reviewing the pull request - it is reviewing a single file whose name it made up, and the engine's
 * own truncation then keeps the head and tail of a document it was told was one file. **Both harnesses in this
 * repository have made that mistake at least once**, and the second time cost a published board its validity: 41 of the
 * fifty rows on the Martian corpus are longer than the 8 000-character single-file budget, so 76% of the corpus's diff
 * text never reached the model.
 *
 * **One definition rather than two**, because the mistake was found in one harness and fixed in one harness, and a second
 * copy of the cut is a second place for it to be made again.
 */

/**
 * A section of a unified diff: the path git names, and the text from `diff --git` to the next one.
 *
 * @typedef {{ path: string, lines: string[] }} DiffSectionLines
 */

const HEADER = /^diff --git a\/(.+?) b\/(.+)$/u;

/**
 * **The per-file sections of a unified diff**, with the `a/` and `b/` prefixes stripped from the path.
 *
 * The path comes from the `b/` side, which is the revision a review is about: a rename's findings belong on the new name,
 * and a reader following the comment needs the file that exists after the change.
 *
 * **A section with no body is dropped.** `git diff` emits a header alone for a mode change, an empty new file or a binary
 * one, and a section whose `lines` is just the header is a file with nothing to review - keeping it would spend a call on
 * an empty patch and file a finding about a file the model was shown no change in.
 */
export function splitDiffByFile(unified) {
  /** @type {DiffSectionLines[]} */
  const sections = [];
  /** @type {DiffSectionLines | null} */
  let current = null;
  for (const line of String(unified).split('\n')) {
    const header = HEADER.exec(line);
    if (header !== null) {
      if (current !== null) sections.push(current);
      current = { path: header[2], lines: [line] };
      continue;
    }
    if (current !== null) current.lines.push(line);
  }
  if (current !== null) sections.push(current);
  return sections.filter((section) => section.lines.length > 1);
}

/** The paths a diff touches, in the order the diff lists them and with the same exclusions. */
export function pathsOf(unified) {
  return splitDiffByFile(unified).map((section) => section.path);
}

/**
 * **The sections in the shape `reviewPullRequest` reads.**
 *
 * `fileText` is deliberately absent: the caller that can read the file at the reviewed revision passes it, and the one
 * that has only the diff says so by omission - an empty string would tell a lane the file exists and is empty.
 */
export function sectionsOf(unified) {
  return splitDiffByFile(unified).map((section) => ({
    path: section.path,
    diffText: section.lines.join('\n'),
  }));
}
