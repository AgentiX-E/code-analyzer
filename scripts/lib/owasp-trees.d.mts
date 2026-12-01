// Types for `scripts/lib/owasp-trees.mjs`, which is plain JavaScript because the gate runs it with bare `node`.
//
// The artifact is `unknown` at the boundary: the gate's whole purpose is to read a file a job wrote, so it declares the
// narrow shape it needs rather than trusting a published record to have it.

export type OWaspTreeName = 'released' | 'beta';

export interface OWaspTree {
  readonly name: OWaspTreeName;
  /** The pinned commit, never a branch. */
  readonly ref: string;
  /** The answer file that names this tree and no other. */
  readonly expectedFile: string;
  readonly expectedResultsSha256: string;
  readonly artifact: string;
  readonly cases: number;
  readonly vulnerable: number;
}

export declare const OWASP_TREES: Readonly<Record<OWaspTreeName, Readonly<OWaspTree>>>;

export declare function treeByName(name: OWaspTreeName): Readonly<OWaspTree>;

export declare function treeByExpectedFile(expectedFile: string): Readonly<OWaspTree>;

export declare function treeFromArtifact(record: unknown): Readonly<OWaspTree>;
