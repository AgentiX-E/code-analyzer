// The page is drawn from the artifact, so a number cannot outlive the rows it came from
//
// **A chart is a claim.** The campaign's pages are generated rather than written, and this test is the reason the rule
// exists: every figure on `docs/aacr-r244.html` is read from `benchmarks/aacr-volume-curve.json`, so a re-run that moves a
// point moves the page, and `--check` turns a page that outlived its artifact into a non-zero exit rather than a
// plausible-looking document.
//
// **The drawing is also asserted, because a bar chart can lie by geometry rather than by number.** Each row's solid bar
// is a percentage of the widest bound and is contained in the outline; at the list's own volume the two must be the same
// width, which is the anchor §263.2 states in arithmetic and this test states in markup.

import { describe, expect, it } from 'vitest';

import { main, page } from '../../../scripts/aacr-r244-page.mjs';

const curve = {
  posted: 6,
  goldens: 6,
  reachable: 3,
  filter: { comments: 3, f1: 0.666667 },
  points: [
    {
      volume: 2,
      emitted: 2,
      tp: 1,
      precision: 0.5,
      recall: 0.1667,
      f1: 0.25,
      ceiling: 0.5,
      headroom: 0.25,
      shortfall: 0,
    },
    {
      volume: 6,
      emitted: 6,
      tp: 3,
      precision: 0.5,
      recall: 0.5,
      f1: 0.5,
      ceiling: 0.5,
      headroom: 0,
      shortfall: 0,
    },
  ],
};

describe('the curve page', () => {
  it('draws one row per point, and the anchor makes two bars the same width', () => {
    const html = page(curve);
    expect(html.match(/<tr>\s*<th scope="row">/gu)).toHaveLength(2);
    // At 6 comments the reading IS the bound, so both bars are drawn at the full width of the widest bound.
    expect(html).toContain(
      '<span class="ceiling" style="width:100%"></span><span class="read" style="width:100%"></span>',
    );
    // At 2 comments the reading is half the bound: 0.25 of a 0.5 maximum.
    expect(html).toContain(
      '<span class="ceiling" style="width:100%"></span><span class="read" style="width:50%"></span>',
    );
  });

  it('puts the artifact numbers on the cards rather than a second copy of them', () => {
    const html = page(curve);
    expect(html).toContain('<b>25.00%</b><span>F1 at 2 comments — ');
    expect(html).toContain('<b>66.67%</b><span>a filter posting the 3 reachable goldens once');
    // The widest headroom is 25.00 % at 2 comments, not the last point's zero.
    expect(html).toContain('widest headroom, at 2 comments');
  });

  it('says what the bound is made of, so the page cannot be read as a bare chart', () => {
    const html = page(curve);
    expect(html).toContain('2·min(V, M)/(V + G)');
    expect(html).toContain('with <code>M</code> = 3');
    expect(html).toContain('never a second scorer');
  });

  it('is stable: the same artifact renders the same bytes', () => {
    expect(page(curve)).toBe(page(curve));
  });

  it('passes --check against the page committed beside the artifact', () => {
    const lines: string[] = [];
    const errors: string[] = [];
    const io = {
      log: (line: string) => lines.push(line),
      error: (line: string) => errors.push(line),
    };
    expect(main(['--check'], io)).toBe(0);
    expect(lines[0]).toContain('matches the artifact');
    expect(errors).toHaveLength(0);
  });

  it('renders different bytes when the artifact moves, which is what the check compares', () => {
    const moved = { ...curve, posted: 7, points: [...curve.points.slice(0, 1)] };
    expect(page(moved)).not.toBe(page(curve));
    expect(page(moved)).toContain('over the 7 comments');
  });
});
