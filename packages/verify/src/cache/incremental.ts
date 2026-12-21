// @code-analyzer/verify — incremental cache keys invalidate on any change to the obligation, source
// bytes or backend checksum. A cached verdict is never reused across a different backend artifact.

import { createHash } from 'node:crypto';

/** Stable cache key: obligation id + source digest + backend digest. */
export function cacheKey(
  obligationId: string,
  sourceDigest: string,
  backendDigest: string,
): string {
  return createHash('sha256')
    .update([obligationId, sourceDigest, backendDigest].join('|'))
    .digest('hex');
}

/** Whether a stored key may be reused for the current triple. */
export function cacheHit(storedKey: string | undefined, currentKey: string): boolean {
  return storedKey !== undefined && storedKey === currentKey;
}
