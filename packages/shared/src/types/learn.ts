// @code-analyzer/shared — Teaching model types
//
// **Teaching is a first-class product surface, so its model is typed where every package can read it.** The types
// below are the contract between the deterministic planner, the facts-to-prose verifier, the CLI, the MCP surface and
// the web tab: a tour step always points at graph nodes and facts; a file lesson always points at line ranges of a
// content hash; a concept card always points at at least one real occurrence. Nothing here carries prose produced by a
// model — prose is optional and arrives through the verifier, never into these structures unverified.

/** The four reading personas. A persona changes depth, filters and diagram, never the facts. */
export type Persona = 'junior' | 'lead' | 'pm' | 'agent';

/** The one currency prose may cite: a file and a line, optionally a symbol and the hash of the cited line range. */
export interface FactRef {
  readonly filePath: string;
  readonly line: number;
  readonly symbol?: string;
  readonly sha256?: string;
}

/** A deterministic quiz question whose answer key is resolved from evidence, never authored by a model. */
export interface QuizItem {
  readonly question: string;
  readonly options: readonly string[];
  readonly correctIndex: number;
  /** Why the key is right, stated with its evidence line. */
  readonly because: string;
}

/** One step of a guided tour. */
export interface TourStep {
  readonly order: number;
  readonly title: string;
  readonly goal: string;
  readonly nodeIds: readonly number[];
  readonly facts: readonly FactRef[];
  readonly whyHere: string;
  readonly quiz?: QuizItem;
  readonly estimateSeconds: number;
}

/** A deterministic guided tour of one repository for one persona. */
export interface LearnTour {
  readonly id: string;
  readonly projectId: string;
  readonly persona: Persona;
  /** Content hash of the graph document the tour was planned from. */
  readonly graphVersion: string;
  readonly steps: readonly TourStep[];
}

/** One line-anchored section of a file lesson. */
export interface LessonSection {
  readonly title: string;
  /** 1-based, inclusive, non-overlapping. */
  readonly lineRange: readonly [number, number];
  readonly explanation: string;
  readonly tourOrder?: number;
}

/** A lesson about one file. It expires when the file's content hash moves. */
export interface FileLesson {
  readonly filePath: string;
  readonly contentHash: string;
  readonly overview: string;
  readonly sections: readonly LessonSection[];
}

/** A language concept card backed by at least one real occurrence in the repository. */
export interface ConceptCard {
  readonly language: string;
  readonly concept: string;
  readonly definition: string;
  readonly whereInRepo: readonly FactRef[];
}
