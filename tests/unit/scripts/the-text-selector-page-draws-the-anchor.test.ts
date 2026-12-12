// The selector page is two orderings of one list, and the equal final row is the instrument's anchor
//
// **A chart can overclaim by omitting the row where the device does nothing.** The page therefore draws all six volumes,
// including the 1 054-comment row where shipped and text are identical, and a test requires that row to be present. The
// other assertion is about provenance: every number comes from the artifact shape, so changing the artifact changes the
// page rather than leaving a plausible chart behind.

import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { main, page } from '../../../scripts/aacr-r245-page.mjs';

const reading = {
  model: 'test',
  folds: 2,
  posted: 4,
  goldens: 4,
  reachable: 2,
  improvedAtEveryConstrainedVolume: true,
  anchoredAtPostedVolume: true,
  points: [
    {
      volume: 2,
      baseline: { emitted: 2, tp: 1, precision: 0.5, recall: 0.25, f1: 0.333333 },
      text: { emitted: 2, tp: 2, precision: 1, recall: 0.5, f1: 0.666667 },
      deltaF1: 0.333334,
      deltaTp: 1,
    },
    {
      volume: 4,
      baseline: { emitted: 4, tp: 2, precision: 0.5, recall: 0.5, f1: 0.5 },
      text: { emitted: 4, tp: 2, precision: 0.5, recall: 0.5, f1: 0.5 },
      deltaF1: 0,
      deltaTp: 0,
    },
  ],
};

describe('the text selector page', () => {
  it('draws both orderings at every volume, including the equal anchor', () => {
    const html = page(reading);
    expect(html.match(/<th scope="row">/gu)).toHaveLength(2);
    expect(html).toContain('<b>33.33%</b>');
    expect(html).toContain('<b>66.67%</b>');
    expect(html).toContain('The last row is equal on purpose.');
    expect(html).toContain('class="delta ">0.00</td>');
  });

  it('names the fold count and refuses to present the measurement as a product score', () => {
    const html = page(reading);
    expect(html).toContain('<b>2</b><span>held-out pull requests with findings</span>');
    expect(html).toContain('not a promoted product score');
    expect(html).toContain('without refitting');
  });

  it('passes --check against the committed page', () => {
    const lines: string[] = [];
    const errors: string[] = [];
    expect(
      main(['--check'], { log: (line) => lines.push(line), error: (line) => errors.push(line) }),
    ).toBe(0);
    expect(lines[0]).toContain('matches the artifact');
    expect(errors).toHaveLength(0);
    const committed = JSON.parse(readFileSync('benchmarks/aacr-text-selector.json', 'utf8'));
    expect(page(committed)).toBe(readFileSync('docs/aacr-r245.html', 'utf8'));
  });
});
