// @code-analyzer/intelligence — repository-relative citations for the teaching surfaces
//
// **A citation names the file as the reader sees it in their checkout, not as the machine mounted it.** The analyser
// records absolute paths for a checkout it indexed from a directory; a tour printed to a reader on another machine
// would then carry `/tmp/...` or `/Users/...` into every fact. A path inside the indexed root is reported relative to
// that root, and a path outside it (or one already relative) is left exactly as it was.

import { isAbsolute, relative } from 'node:path';

/** Return `filePath` relative to `root` when it sits inside it, otherwise unchanged; `null` passes through. */
export function relativizePath(root: string, filePath: string | null): string | null {
  if (filePath === null) return null;
  if (!isAbsolute(filePath)) return filePath;
  const rel = relative(root, filePath);
  if (rel === '' || rel.startsWith('..') || isAbsolute(rel)) return filePath;
  return rel.split('\\').join('/');
}
