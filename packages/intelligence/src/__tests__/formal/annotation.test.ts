// @code-analyzer/intelligence — R-205 unit suite: a grounded formal finding becomes a GitHub
// pull-request check-run annotation, and a suppressed one becomes NO annotation. RED first — the
// import below fails until formal/annotation.ts exists. No mock framework: every case drives the
// real `deliverFormalVerdict` over real SHA-pinned source bytes, or a typed delivery value for the
// structural edge cases, and asserts the annotation contract.

import { describe, expect, it } from 'vitest';

import {
  toAnnotationWorkflowCommands,
  toCheckRunAnnotations,
  toChecksAnnotationsJson,
} from '../../formal/annotation.js';
import { deliverFormalVerdict } from '../../formal/deliver.js';

import type { AnnotationMeta, CheckRunAnnotation } from '../../formal/annotation.js';
import type { FormalDelivery, FormalDeliveryInput } from '../../formal/deliver.js';

/** Typed JSON.parse — `JSON.parse` returns `any`, which the lint gate refuses to let propagate. */
function parseJson<T>(text: string): T {
  return JSON.parse(text) as T;
}

interface ChecksAnnotation {
  readonly path: string;
  readonly start_line: number;
  readonly end_line: number;
  readonly annotation_level: string;
  readonly title: string;
  readonly message: string;
}

const paymentSource = [
  'export class Payment {',
  '  state = "idle";',
  '  transition(event: string): void {',
  '    switch (this.state) {',
  "      case 'idle': this.state = 'paying'; break;",
  "      case 'paying': this.state = 'done'; break;",
  "      case 'done': this.state = 'paying'; break;",
  '    }',
  '  }',
  '}',
  '',
].join('\n');

const cleanSource = [
  'export class Payment {',
  '  state = "idle";',
  '  transition(event: string): void {',
  '    switch (this.state) {',
  "      case 'idle': this.state = 'paying'; break;",
  "      case 'paying': this.state = 'done'; break;",
  '    }',
  '  }',
  '}',
  '',
].join('\n');

const BASE: FormalDeliveryInput = {
  machine: 'payment-flow',
  file: 'payment-double-charge.ts',
  source: paymentSource,
  initial: 'idle',
  invariants: [{ id: 'NoDoubleCharge', forbidden: ['done'] }],
  toolName: 'code-analyzer',
  toolVersion: '1.0.0',
  informationUri: 'https://github.com/AgentiX-E/code-analyzer',
  invariantSentences: { NoDoubleCharge: 'a second charge must never happen' },
};

const META: AnnotationMeta = {
  level: 'error',
  sentences: { NoDoubleCharge: 'a second charge must never happen' },
};

describe('toCheckRunAnnotations — grounded findings only', () => {
  it('emits one error-level annotation pinned to a real grounded hop', () => {
    const delivery = deliverFormalVerdict(BASE);
    const annotations = toCheckRunAnnotations(delivery, META);
    expect(annotations).toHaveLength(1);
    const a = annotations[0]!;
    expect(a.path).toBe('payment-double-charge.ts');
    expect(a.startLine).toBe(5);
    expect(a.endLine).toBe(5);
    expect(a.level).toBe('error');
    expect(a.title).toBe('NoDoubleCharge');
    expect(a.message.toLowerCase()).toContain('a second charge must never happen');
    expect(a.fingerprint).toBe('da5c4345');
  });

  it('emits no annotation for a clean terminal machine', () => {
    const delivery = deliverFormalVerdict({
      ...BASE,
      file: 'clean-terminal.ts',
      source: cleanSource,
      invariants: [{ id: 'NoChargeback', forbidden: ['chargeback'] }],
      invariantSentences: {},
    });
    expect(toCheckRunAnnotations(delivery, META)).toEqual([]);
  });

  it('emits no annotation when the source drifted at verification time', () => {
    const drifted = paymentSource.replace(
      "case 'paying': this.state = 'done'; break;",
      "case 'paying': this.state = 'idle'; break;",
    );
    const delivery = deliverFormalVerdict({ ...BASE, replaySource: drifted });
    expect(toCheckRunAnnotations(delivery, META)).toEqual([]);
  });

  it('skips a confirmed violation with no grounded hop instead of fabricating a line', () => {
    // A confirmed-finding always carries hops by construction, but the renderer must not invent
    // a location if a malformed delivery reaches it. Structural edge case, no mock.
    const delivery: FormalDelivery = {
      ...deliverFormalVerdict(BASE),
      verdict: {
        kind: 'confirmed-finding',
        reachableCount: 3,
        violations: [
          { invariantId: 'NoDoubleCharge', counterexample: ['idle', 'done'], groundedHops: [] },
        ],
      },
    };
    expect(toCheckRunAnnotations(delivery, META)).toEqual([]);
  });

  it('falls back to the rule id when no reader sentence is declared', () => {
    const delivery = deliverFormalVerdict(BASE);
    const a = toCheckRunAnnotations(delivery, {})[0]!;
    expect(a.message.toLowerCase()).toContain('nodoublecharge');
    expect(a.message.toLowerCase()).not.toMatch(/invariant|tlcget|property/);
  });
});

describe('toAnnotationWorkflowCommands — the reviewdog github-pr-annotations surface', () => {
  it('renders one ::error workflow command with file, line, endLine and title', () => {
    const annotations = toCheckRunAnnotations(deliverFormalVerdict(BASE), META);
    const commands = toAnnotationWorkflowCommands(annotations);
    expect(commands.startsWith('::error ')).toBe(true);
    expect(commands).toContain('file=payment-double-charge.ts');
    expect(commands).toContain('line=5');
    expect(commands).toContain('endLine=5');
    expect(commands).toContain('title=NoDoubleCharge');
    expect(commands).toContain('::a second charge must never happen');
  });

  it('renders nothing for zero annotations — a suppressed finding posts no PR noise', () => {
    expect(toAnnotationWorkflowCommands([])).toBe('');
  });

  it('escapes workflow-command property and data metacharacters', () => {
    const tricky: CheckRunAnnotation = {
      path: 'a,b:c.ts',
      startLine: 4,
      endLine: 5,
      level: 'warning',
      title: 'a:b,c%d',
      message: 'line1\nline2%cr',
      fingerprint: 'abcdef12',
    };
    const commands = toAnnotationWorkflowCommands([tricky]);
    expect(commands).toContain('file=a%2Cb%3Ac.ts');
    expect(commands).toContain('title=a%3Ab%2Cc%25d');
    expect(commands).toContain('line1%0Aline2%25cr');
    expect(commands.startsWith('::warning ')).toBe(true);
  });

  it('renders one command per annotation', () => {
    const one = toCheckRunAnnotations(deliverFormalVerdict(BASE), META);
    expect(toAnnotationWorkflowCommands([...one, ...one]).split('\n')).toHaveLength(2);
  });
});

describe('toChecksAnnotationsJson — the Checks API annotation surface', () => {
  it('emits an empty array for a suppressed finding', () => {
    expect(toChecksAnnotationsJson([])).toBe('[]');
  });

  it('maps annotations to Checks API snake_case fields', () => {
    const annotations = toCheckRunAnnotations(deliverFormalVerdict(BASE), META);
    const parsed = parseJson<readonly ChecksAnnotation[]>(toChecksAnnotationsJson(annotations));
    expect(parsed).toHaveLength(1);
    expect(parsed[0]).toMatchObject({
      path: 'payment-double-charge.ts',
      start_line: 5,
      end_line: 5,
      annotation_level: 'error',
      title: 'NoDoubleCharge',
    });
    expect(parsed[0]!.message).toContain('a second charge must never happen');
    expect(parsed[0]).not.toHaveProperty('startLine');
  });
});
