// @code-analyzer/verify — drift maintenance separates "the code changed and the anchors still hold"
// from "the anchors moved" and "the anchored code disappeared". A blocked verification must not
// advance the sync marker, because that would make a stale proof look freshly reviewed.

export interface SourceAnchorLike {
  readonly file: string;
  readonly line: number;
  readonly text: string;
}

export type MaintainStatus = 'in sync' | 'updated' | 'bug' | 'blocked';

export interface MaintainVerdict {
  readonly status: MaintainStatus;
  readonly broken: readonly SourceAnchorLike[];
}

/** Compare the bytes before and after a change against the anchors the verification pinned. */
export function maintain(
  before: string,
  after: string,
  anchors: readonly SourceAnchorLike[],
): MaintainVerdict {
  if (before === after) return { status: 'in sync', broken: [] };
  const afterLines = after.split('\n');
  const broken = anchors.filter((anchor) => {
    const line = afterLines[anchor.line - 1];
    return line === undefined || line.trim() !== anchor.text.trim();
  });
  if (broken.length === 0) return { status: 'updated', broken: [] };
  const moved = broken.some((anchor) => after.includes(anchor.text.trim()));
  return { status: moved ? 'bug' : 'blocked', broken };
}

/** Advance the sync marker only when the model and source remain in sync or moved together. */
export function nextSyncMarker(
  current: string,
  verdict: MaintainVerdict,
  candidate: string,
): string {
  return verdict.status === 'in sync' || verdict.status === 'updated' ? candidate : current;
}
