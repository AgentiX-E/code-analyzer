// @code-analyzer — the declaration for `scripts/aacr-absent-anatomy.mjs`
//
// **The return value is typed field by field rather than as a bag**, because every figure this artifact publishes is
// quoted in `docs/EVAL-CONTRACT.md` under §267 and a test that read it as `any` would let the prose and the artifact drift
// without a red run. The three axes are named after the join they come from: `byReach` is a placement, `byContext` and
// `byCategory` are facts the corpus states, and `sample` is the only reading in the file.

/** One stratum of the hand-read sample: a context level and how many rows it contributes. */
export interface SampleStratum {
  readonly context: string;
  readonly size: number;
}

/** The frozen stratification. **Checked against the labels**, so a sample that stopped being stratified fails here. */
export declare const SAMPLE_STRATA: readonly SampleStratum[];

/** The three placement classes, spelled once. */
export declare const REACH: {
  readonly atLine: 'at-line';
  readonly elsewhere: 'elsewhere-on-file';
  readonly none: 'no-finding-on-file';
};

/** The families a producer could be built for. */
export declare const FAMILIES: readonly string[];

/** The two readings `relation` can take. */
export declare const RELATIONS: readonly string[];

/** **The languages the product promises first**, in the order `README.md` promises them. */
export declare const PRIORITY_LANGUAGES: readonly string[];

/** What a file no extension table can name is counted as. */
export declare const OTHER_LANGUAGE: string;

/** A language's share of the answer key, of the loss, and of the placement axis. */
export interface LanguageEntry {
  readonly name: string;
  readonly goldens: number;
  readonly credited: number;
  readonly absent: number;
  readonly atLine: number;
  readonly elsewhere: number;
  readonly none: number;
  readonly creditRate: number;
  readonly shareOfGoldens: number;
  readonly shareOfAbsent: number;
  readonly prioritised: boolean;
}

/** How much of the answer key and of the loss sits in the languages the roadmap names. */
export interface PrioritySummary {
  readonly languages: readonly string[];
  readonly goldens: number;
  readonly absent: number;
  readonly shareOfGoldens: number;
  readonly shareOfAbsent: number;
  /** The promised languages this corpus holds no reference comment in at all. */
  readonly unrepresented: readonly string[];
}

/**
 * **Which language a reference comment sits in.** A header resolves through its own pull request's other files and
 * throws when they name no C-family language, because a default would turn a guess into a measurement.
 */
export declare function languageOf(path: string, pullExtensions: ReadonlySet<string>): string;

/** A count with the share it is of the bucket it belongs to. */
export interface TallyEntry {
  readonly name: string;
  readonly count: number;
  readonly share: number;
}

/** A count of absent goldens, with its share of every absent golden. */
export interface AbsentEntry {
  readonly name: string;
  readonly count: number;
  readonly share: number;
  readonly shareOfAbsent: number;
}

/** One cell of the reach × context and reach × category crosses. */
export interface CrossEntry {
  readonly reach: string;
  readonly axis: string;
  readonly count: number;
  readonly shareOfAbsent: number;
}

/** One row of the hand-read sample, with the two labels it carries. */
export interface LabelledRow {
  readonly key: string;
  readonly language: string;
  readonly context: string;
  readonly category: string;
  readonly family: string;
  readonly relation: string;
  readonly excerpt: string;
}

/** The reading of the forty sampled reference comments. */
export interface SampleReading {
  readonly size: number;
  readonly strata: readonly SampleStratum[];
  readonly drawnBy: string;
  readonly family: readonly TallyEntry[];
  readonly relation: readonly TallyEntry[];
  readonly sameRelation: {
    readonly count: number;
    readonly of: number;
    readonly low: number;
    readonly high: number;
  };
  readonly rows: readonly LabelledRow[];
}

/** The artifact `absentAnatomy` returns, and the shape `benchmarks/aacr-absent-anatomy.json` holds. */
export interface AbsentAnatomy {
  readonly version: string;
  readonly comment: readonly string[];
  readonly rowSet: {
    readonly pullRequests: number;
    readonly goldens: number;
    readonly credited: number;
    readonly absent: number;
  };
  readonly corpus: { readonly file: string; readonly sha256: string; readonly rows: number };
  readonly byReach: readonly AbsentEntry[];
  readonly byContext: readonly AbsentEntry[];
  readonly byCategory: readonly AbsentEntry[];
  readonly byReachAndContext: readonly CrossEntry[];
  readonly byReachAndCategory: readonly CrossEntry[];
  readonly byReachAndLanguage: readonly CrossEntry[];
  readonly byLanguage: readonly LanguageEntry[];
  readonly priority: PrioritySummary;
  readonly sample: SampleReading;
}

/**
 * **The identities, asserted where a test can reach them.** Throws on the first violation and returns one line when the
 * reading is true of itself; the workflow calls it through `--assert` and the suite calls it directly.
 */
export declare function assertAnatomy(reading: AbsentAnatomy): string;

/** A proportional estimate with the interval that belongs to it. */
export declare function wilson(
  successes: number,
  total: number,
): { readonly low: number; readonly high: number };

/**
 * **Every reference comment the run did not earn, placed against what it wrote.**
 *
 * `labels` is required: a tally of *where* the absent goldens sit is a join, and a tally of *what kind* they are is a
 * reading of forty of them - an artifact that published the second without the first would be an opinion with a count's
 * authority.
 */
export declare function absentAnatomy(input: {
  readonly pool: unknown;
  readonly baseline: unknown;
  /** **The projection, not the corpus**: `benchmarks/aacr/corpus-index.json` - path, lines, context and category. */
  readonly corpus: {
    readonly source?: string;
    readonly sourceSha256?: string;
    readonly rows?: number;
    readonly entries: readonly {
      readonly githubPrUrl?: string;
      readonly comments?: readonly unknown[];
    }[];
  };
  readonly labels: {
    readonly labels?: readonly {
      readonly key?: string;
      readonly family?: string;
      readonly relation?: string;
    }[];
  };
}): AbsentAnatomy;
