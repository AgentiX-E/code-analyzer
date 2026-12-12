// Disjoint paid slices must not cancel one another before a model is called
//
// **R-245 dispatched six measurements and five were cancelled by the workflow, not by the provider.** The concurrency
// group was the constant `aacr-bench`, and GitHub keeps one pending run per group: every newer dispatch cancelled an older
// pending slice. The runs were disjoint by corpus, competitor mode and starting row, so the cancellation bought nothing
// and measured nothing. **The group names those three inputs now**, which lets independent slices run while a repeated
// dispatch of the same slice still waits.
//
// This test reads the workflow rather than a copied string, because the failure was in the file GitHub executes.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

const workflow = readFileSync(
  join(process.cwd(), '.github', 'workflows', 'aacr-bench.yml'),
  'utf8',
);

describe('the AACR workflow concurrency group', () => {
  it('names the corpus, competitor mode and starting row, so disjoint slices are independent', () => {
    expect(workflow).toContain(
      "group: aacr-bench-${{ inputs.dataset }}-${{ inputs.competitor }}-${{ inputs.skip_pull_requests || '0' }}",
    );
  });

  it('does not cancel a running slice when another dispatch arrives', () => {
    const block = workflow.match(/concurrency:[\s\S]*?permissions:/u)?.[0] ?? '';
    expect(block).toContain('cancel-in-progress: false');
  });
});
