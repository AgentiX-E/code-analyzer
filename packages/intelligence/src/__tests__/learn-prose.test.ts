import { describe, expect, it } from 'vitest';

import {
  CAPABILITY_VERBS,
  buildFactPack,
  renderTemplate,
  verifyProseClaims,
  type FactPack,
  type FactPackInput,
} from '../learn/prose.js';

function input(overrides: Partial<FactPackInput> = {}): FactPackInput {
  return {
    subject: 'createOrder',
    kind: 'Function',
    filePath: 'src/orders.ts',
    facts: [
      { filePath: 'src/orders.ts', line: 12, symbol: 'createOrder' },
      { filePath: 'src/store.ts', line: 4, symbol: 'insertOrder' },
    ],
    neighbors: ['charge', 'insertOrder'],
    fanIn: 3,
    fanOut: 2,
    evidenceLines: ['export async function createOrder() handles checkout'],
    ...overrides,
  };
}

function pack(overrides: Partial<FactPackInput> = {}): FactPack {
  return buildFactPack(input(overrides));
}

const CITE = [{ filePath: 'src/orders.ts', line: 12 }];

describe('fact pack and deterministic template', () => {
  it('derives identifiers and numbers from the facts and keeps caller extras', () => {
    const p = pack({ identifiers: ['OrderInput'], extraNumbers: [7] });
    expect(p.identifiers).toContain('createOrder');
    expect(p.identifiers).toContain('Function');
    expect(p.identifiers).toContain('src/orders.ts');
    expect(p.identifiers).toContain('orders.ts');
    expect(p.identifiers).toContain('insertOrder');
    expect(p.identifiers).toContain('charge');
    expect(p.identifiers).toContain('OrderInput');
    expect(p.numbers).toEqual(expect.arrayContaining([3, 2, 12, 4, 7]));
    expect(p.evidenceLines).toHaveLength(1);
  });

  it('accepts a pack without a file path, without neighbours and with defaults', () => {
    const p = pack({
      filePath: null,
      facts: [],
      neighbors: [],
      identifiers: undefined,
      evidenceLines: undefined,
      extraNumbers: undefined,
    });
    expect(p.identifiers).toEqual(['createOrder', 'Function']);
    expect(p.numbers).toEqual([3, 2]);
    expect(p.evidenceLines).toEqual([]);
  });

  it('accepts a fact that carries no symbol name', () => {
    const p = pack({ facts: [{ filePath: 'src/orders.ts', line: 12 }] });
    expect(p.identifiers).not.toContain('undefined');
    expect(p.numbers).toContain(12);
  });

  it('renders the three-sentence template and names the first line of evidence', () => {
    const text = renderTemplate(pack({ neighbors: ['charge', 'insertOrder', 'audit', 'ship'] }));
    expect(text).toBe(
      'What it is: function `createOrder` in `src/orders.ts`. What it connects to: 3 inbound and 2 outbound edges, including `charge`, `insertOrder`, `audit`. Where to look: `src/orders.ts` line 12.',
    );
  });

  it('neutralises a backtick inside a quoted name so the spans stay balanced', () => {
    // **A name is data.** A Markdown heading named ``\`architecture-delta\`: what a change adds`` closed the span it
    // was quoted in and turned the rest of the sentence into code (found by the S14 judge on seecode's INDEX.md).
    const text = renderTemplate(
      pack({
        neighbors: ['`architecture-delta`: what a change adds', 'plain'],
      }),
    );
    expect(text).toContain('including `architecture-delta: what a chan…`, `plain`');
    expect((text.match(/`/g) ?? []).length % 2).toBe(0);
  });

  it('quotes a neighbour name once, however many edges reach it', () => {
    const text = renderTemplate(
      pack({ neighbors: ['1. Correction', '1. Correction', '2. Warning', '3. Ban'] }),
    );
    expect(text).toContain('including `1. Correction`, `2. Warning`, `3. Ban`');
  });

  it('clips a paragraph-length neighbour name to one flat line with an ellipsis', () => {
    const long =
      '**Editorial by default.** One accent colour for what matters most, hairline borders';
    const text = renderTemplate(pack({ neighbors: [long, 'short'] }));
    expect(text).toContain('including `**Editorial by default.** One a…`, `short`');
    expect(text).not.toContain('hairline borders');
  });

  it('renders the template without a file, without neighbours and without evidence', () => {
    const bare = pack({ filePath: null, facts: [], neighbors: [] });
    expect(renderTemplate(bare)).toBe(
      'What it is: function `createOrder`. What it connects to: 3 inbound and 2 outbound edges. Where to look: no line evidence in the graph.',
    );
  });
});

describe('claim verifier R1–R6', () => {
  it('keeps a cited, grounded claim and resolves its citations to pack facts', () => {
    const result = verifyProseClaims(
      [{ text: '`createOrder` writes `orders.ts` at line 12.', cites: CITE }],
      pack(),
    );
    expect(result.usedTemplate).toBe(false);
    expect(result.dropRate).toBe(0);
    expect(result.claims).toHaveLength(1);
    expect(result.claims[0]?.cites).toEqual([
      { filePath: 'src/orders.ts', line: 12, symbol: 'createOrder' },
    ]);
    expect(result.text).toBe('`createOrder` writes `orders.ts` at line 12.');
  });

  it('falls back to the template when no claims are supplied', () => {
    const result = verifyProseClaims([], pack());
    expect(result.usedTemplate).toBe(true);
    expect(result.dropRate).toBe(0);
    expect(result.claims).toEqual([]);
    expect(result.dropped).toEqual([]);
    expect(result.text).toBe(renderTemplate(pack()));
  });

  it('drops an empty claim, an uncited claim and a claim citing an unknown line', () => {
    const result = verifyProseClaims(
      [
        { text: '   ', cites: CITE },
        { text: 'It calls `charge`.', cites: [] },
        { text: 'It calls `charge`.', cites: [{ filePath: 'src/orders.ts', line: 999 }] },
      ],
      pack(),
    );
    expect(result.dropped.map((entry) => entry.reason)).toEqual([
      'empty',
      'no-citation',
      'unknown-citation',
    ]);
    expect(result.usedTemplate).toBe(true);
    expect(result.dropRate).toBe(1);
  });

  it('truncates a third sentence and drops a claim over sixty words', () => {
    const truncated = verifyProseClaims(
      [{ text: 'One sentence. Two sentence. Three sentence.', cites: CITE }],
      pack(),
    );
    expect(truncated.claims[0]?.text).toBe('One sentence. Two sentence.');
    const long = Array.from({ length: 61 }, () => 'word').join(' ');
    const dropped = verifyProseClaims([{ text: long, cites: CITE }], pack());
    expect(dropped.dropped[0]?.reason).toBe('too-long');
  });

  it('drops a claim naming an identifier or path absent from the pack', () => {
    const identifier = verifyProseClaims(
      [{ text: '`createOrder()` delegates to `ghost`.', cites: CITE }],
      pack(),
    );
    expect(identifier.dropped[0]?.reason).toBe('unknown-identifier');
    const path = verifyProseClaims([{ text: 'It reads src/ghost.ts.', cites: CITE }], pack());
    expect(path.dropped[0]?.reason).toBe('unknown-identifier');
    const allowed = verifyProseClaims(
      [{ text: '`createOrder()` calls `insertOrder` in `src/store.ts`.', cites: CITE }],
      pack(),
    );
    expect(allowed.claims).toHaveLength(1);
  });

  it('drops a claim whose number is not in the pack, and allows line numbers that are', () => {
    const bad = verifyProseClaims([{ text: 'It has 99 callers.', cites: CITE }], pack());
    expect(bad.dropped[0]?.reason).toBe('unknown-number');
    const good = verifyProseClaims(
      [{ text: 'It has 3 inbound edges and sits at line 12.', cites: CITE }],
      pack(),
    );
    expect(good.claims).toHaveLength(1);
  });

  it('requires an evidence line for a capability verb', () => {
    expect(CAPABILITY_VERBS).toContain('handles');
    const supported = verifyProseClaims(
      [{ text: '`createOrder` handles checkout.', cites: CITE }],
      pack(),
    );
    expect(supported.claims).toHaveLength(1);
    const unsupported = verifyProseClaims(
      [{ text: '`createOrder` encrypts every row.', cites: CITE }],
      pack(),
    );
    expect(unsupported.dropped[0]?.reason).toBe('unsupported-capability');
    const noEvidence = verifyProseClaims(
      [{ text: '`createOrder` validates input.', cites: CITE }],
      pack({ evidenceLines: [] }),
    );
    expect(noEvidence.dropped[0]?.reason).toBe('unsupported-capability');
  });

  it('joins several surviving claims and reports the drop rate over all of them', () => {
    const result = verifyProseClaims(
      [
        { text: 'One calls `charge`.', cites: CITE },
        { text: 'Two calls `insertOrder`.', cites: [{ filePath: 'src/store.ts', line: 4 }] },
        { text: 'Uncited claim.', cites: [] },
        { text: 'Another uncited claim.', cites: [] },
      ],
      pack(),
    );
    expect(result.claims).toHaveLength(2);
    expect(result.text).toBe('One calls `charge`. Two calls `insertOrder`.');
    expect(result.dropped).toHaveLength(2);
    expect(result.dropRate).toBe(0.5);
    expect(result.usedTemplate).toBe(false);
  });
});
