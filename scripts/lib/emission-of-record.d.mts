/** The budget a policy cuts at, read from its own steps rather than from a field beside them. */
export declare function policyBudgetOf(
  steps:
    | readonly {
        kind: string;
        k?: number;
        categories?: readonly string[];
        classes?: readonly string[];
      }[]
    | null
    | undefined,
): number | null;

/** What the guard compared, and whether it compared anything at all. */
export interface EmissionOfRecord {
  recorded: number | null;
  applied: number | null;
  checked: boolean;
}

/**
 * Refuses an artifact whose recorded `pullRequestBudget` is not the budget its `emissionRules.shipped.steps` cut at.
 * Returns the pair it compared; throws with both numbers when they disagree.
 */
export declare function assertEmissionOfRecord(artifact: unknown): EmissionOfRecord;
