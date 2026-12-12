// @code-analyzer — The geometry's types, so a TypeScript test can call what the page calls

export interface RecordBaseline {
  pulls?: Record<string, unknown>;
}

export interface RecordGeometry {
  recorded: number;
  byCorpus: Record<string, number>;
  inNeither: string[];
  closes: boolean;
}

export declare function recordGeometry(input: {
  baseline: RecordBaseline | undefined;
  corpora: Record<string, string[]>;
}): RecordGeometry;
