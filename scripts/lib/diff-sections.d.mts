export interface DiffSectionLines {
  path: string;
  lines: string[];
}

export function splitDiffByFile(unified: string): DiffSectionLines[];
export function pathsOf(unified: string): string[];
export function sectionsOf(unified: string): { path: string; diffText: string }[];
