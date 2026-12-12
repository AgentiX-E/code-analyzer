// @code-analyzer/scripts — the corpus-version resolver's types

export declare const DEFAULT_CORPUS_VERSION: string;

export interface ResolvedCorpusFile {
  file: string | null;
  version: string;
  required: boolean;
}

export declare function resolveCorpusFile(input: {
  dir: string;
  name: string;
  version?: string;
  required?: boolean;
}): ResolvedCorpusFile;

export interface ResolvedBoardCorpus {
  file: string;
  version: string | null;
  corpusFile: string;
}

export declare function resolveBoardCorpus(input: {
  board: string;
  dir: string;
  version?: string;
}): ResolvedBoardCorpus;
