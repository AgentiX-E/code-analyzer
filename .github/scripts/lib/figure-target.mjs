// **Which file a run's payload belongs in, decided once.**
//
// Two claims leave a harness invocation and they are not the same claim:
//
//   - *this is the measurement* - the figure, a file the repository tracks and publishes;
//   - *this run measured nothing* - a marker, which exists so a skipped dispatch is auditable rather than silent.
//
// **They were written to one path, and honouring either rule destroyed the other.** A run with no credential cleared
// the figure first (so a cancelled run could not publish its predecessor's number) and then wrote a marker in its
// place; the result is that a checkout holding a 950 KB figure could lose it to a run that measured nothing, and the
// only way back was `git checkout --`. Neither rule was wrong. **One name was carrying two meanings.**
//
// So the name is the seam. `figureFileFor` answers with the file this payload belongs in, and the harness asks it
// instead of choosing - which is the only way the two claims stay separate when a third payload kind is added.

/** The published figure. Tracked, and the file every reader of this repository means when it says "the number". */
export const FIGURE_FILE = 'aacr-bench.json';

/**
 * The marker a run that measured nothing leaves.
 *
 * **Adjacent to the figure on purpose** - same directory, same prefix, one suffix - so a person looking for the run's
 * output finds both, and sorted listing puts them together. **A different name on purpose** as well: a reader that
 * asks for the figure cannot be handed the marker by a `readdir` that took the first match.
 */
export const SKIP_MARKER_FILE = 'aacr-bench.skipped.json';

/**
 * The file `payload` belongs in.
 *
 * **`skipped` is the whole test, and absent means a result.** The harness's result payload carries `skipped: null`
 * explicitly; a caller that never sets the field is a caller with a result to publish, and reading absence as a skip
 * would silently move a figure into the marker file. The check is for a truthy value rather than for the presence of
 * the key because `null` is the field's documented "measured something" value.
 */
export function figureFileFor(payload) {
  return payload && payload.skipped ? SKIP_MARKER_FILE : FIGURE_FILE;
}
