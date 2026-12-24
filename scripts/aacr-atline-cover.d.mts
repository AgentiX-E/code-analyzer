// @code-analyzer — the declaration for `scripts/aacr-atline-cover.mjs`
//
// **The join's inputs and its artifact, typed.** The unit suite builds synthetic pools against these names and the E2E
// suite reads the committed file as a `CoverReading`; a field a test indexes that the declaration does not carry would
// be a test the type checker cannot check, which is the defect `declarations-match-the-script.test.ts` exists for.

/** The artifact this instrument's answer is written to and checked against. */
export declare const READING_VERSION: string;

/** The unioned pool of the two AACR slices: every finding, its verdicts and the goldens per pull request. */
export declare const POOL_PATH: string;

/** The competitor record: its `pulls` keys define the rows the record and the pool both hold. */
export declare const RECORD_PATH: string;

/** The corpus projection: per golden its path, its two line numbers, its context level and its category, never text. */
export declare const CORPUS_PATH: string;

/** The hand-read labels: forty at-line absent seats, each a family and a relation. */
export declare const LABELS_PATH: string;

/** The priced credit bar: the incumbent point and the promotion target every device is solved against. */
export declare const PRICE_PATH: string;

/** One named slice of the seats: its count and its share of the at-line bucket, rounded to four decimals. */
export interface CoverShare {
  readonly name: string;
  readonly count: number;
  readonly share: number;
}

/** One fold size: how many concerns the covering comment carries. */
export interface FoldRow {
  readonly concerns: number;
  readonly count: number;
  readonly share: number;
}

/** The actionability partition: the covering comment's own `actionable` flag. */
export interface ActionableRow {
  readonly value: boolean;
  readonly count: number;
  readonly share: number;
}

/** The golden's corpus category crossed with the lane of the comment that covers it. */
export interface GoldenCategoryByLane {
  readonly goldenCategory: string;
  readonly lane: string;
  readonly count: number;
}

/** The golden's context level crossed with the lane of the comment that covers it. */
export interface ContextByLane {
  readonly context: string;
  readonly lane: string;
  readonly count: number;
}

/** Whether the covering comment is folded, crossed with its lane. */
export interface FoldByLane {
  readonly fold: string;
  readonly lane: string;
  readonly count: number;
}

/** One hand-labelled seat, joined to the covering comment it sits on. */
export interface SampleSeat {
  readonly key: string;
  readonly family: string;
  readonly relation: string;
  readonly lane: string;
  readonly folded: number;
  readonly goldenCategory: string;
  readonly context: string;
}

/** One family of the hand-read labels: counts and share of the sample. */
export interface SampleFamily {
  readonly name: string;
  readonly count: number;
  readonly share: number;
}

/** One relation of the hand-read labels: `same` or `different`. */
export interface SampleRelation {
  readonly name: string;
  readonly count: number;
  readonly share: number;
}

/** A labelled seat's family crossed with the covering comment's lane. */
export interface FamilyByLane {
  readonly family: string;
  readonly lane: string;
  readonly count: number;
  readonly share: number;
}

/** A labelled seat's family crossed with whether the covering comment is folded. */
export interface FamilyByFolded {
  readonly family: string;
  readonly fold: string;
  readonly count: number;
  readonly share: number;
}

/** The incumbent point and the target every device is solved against. */
export interface PricePoint {
  readonly comments: number;
  readonly truePositives: number;
  readonly goldens: number;
  readonly target: number;
}

/** One candidate site class, priced at the bar over the comment count it would write. */
export interface DevicePrice {
  readonly label: string;
  readonly sites: number;
  readonly atLineOnSites: number;
  readonly extraComments: number;
  readonly creditsRequired: number;
  readonly conversion: number;
  readonly coverage: number;
  readonly needsShare: number;
  readonly reachable: boolean;
}

/** The whole reading: the row set, the covering partitions, the crosses, the sample and the price table. */
export interface CoverReading {
  readonly version: string;
  readonly comment: readonly string[];
  readonly rowSet: {
    readonly pullRequests: number;
    readonly goldens: number;
    readonly findings: number;
    readonly absent: number;
    readonly atLine: number;
  };
  readonly covering: {
    readonly lanes: readonly CoverShare[];
    readonly categories: readonly CoverShare[];
    readonly severities: readonly CoverShare[];
    readonly actionable: readonly ActionableRow[];
    readonly folded: readonly FoldRow[];
    readonly foldedTogether: {
      readonly folded: number;
      readonly single: number;
      readonly share: number;
    };
    readonly goldenCategories: readonly CoverShare[];
    readonly contexts: readonly CoverShare[];
  };
  readonly crossed: {
    readonly goldenCategoryByLane: readonly GoldenCategoryByLane[];
    readonly contextByLane: readonly ContextByLane[];
    readonly foldedByLane: readonly FoldByLane[];
  };
  readonly sample: {
    readonly size: number;
    readonly families: readonly SampleFamily[];
    readonly relations: readonly SampleRelation[];
    readonly familyByLane: readonly FamilyByLane[];
    readonly familyByFolded: readonly FamilyByFolded[];
    readonly seats: readonly SampleSeat[];
  };
  readonly price: { readonly point: PricePoint; readonly devices: readonly DevicePrice[] };
  readonly why: readonly string[];
}

/** What the join is given: the five committed JSON documents, each parsed. */
export interface CoverInputs {
  readonly pool: unknown;
  readonly record: unknown;
  readonly corpus: unknown;
  readonly labels: unknown;
  readonly price: unknown;
}

/** Join the five files at $0 and return the reading. Refuses any input whose counts contradict another. */
export declare function atLineCover(inputs: CoverInputs): CoverReading;

/** Recompute every identity the artifact claims from its own tables; throws on the first disagreement. */
export declare function assertAtLineCover(reading: unknown): string;
