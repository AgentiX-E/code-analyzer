/**
 * The Martian board's page, as one pure function of the record - and of the two switch records when a round bought
 * them. Both arms are optional and both are absent on the page that ships, which is the arm with neither device.
 */
export declare function page(
  record: unknown,
  ablation?: unknown | null,
  breadth?: unknown | null,
): string;
