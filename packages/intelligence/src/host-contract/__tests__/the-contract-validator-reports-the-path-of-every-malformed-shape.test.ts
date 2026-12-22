import { describe, expect, it } from 'vitest';

import { HOST_CONTRACT_SCHEMA, validateHostContract } from '../index.js';

import type { HostContractTarget, HostContractValidation } from '../index.js';

type SchemaNode = Record<string, unknown>;

const validDescribe: SchemaNode = {
  provider: 'code-analyzer',
  contractVersion: '1.0.0',
  available: true,
  detection: { found: true, built: true, root: '/repo', packages: ['core'] },
  degraded: false,
};

const validReviewRequest: SchemaNode = { repository: 'acme/x', diff: 'diff --git a/x b/x' };

const validReviewResult: SchemaNode = {
  provider: 'code-analyzer',
  upstream: 'code-analyzer@0.1.0',
  repository: 'acme/x',
  prNumber: null,
  commit: null,
  decision: 'approve',
  summary: {
    findings: 0,
    critical: 0,
    major: 0,
    mergeRecommendation: 'approve',
    filesReviewed: 0,
  },
  comments: [
    {
      file: 'src/a.ts',
      line: 1,
      severity: 'low',
      rule: 'style',
      message: 'message',
      excerpt: 'code',
    },
  ],
  reviewId: 'review-0000000000000000',
  degraded: true,
};

const validLocalizeRequest: SchemaNode = { repository: 'acme/x' };

const validLocalizeResult: SchemaNode = {
  provider: 'code-analyzer',
  upstream: 'code-analyzer@0.1.0',
  repository: 'acme/x',
  service: null,
  file: null,
  line: null,
  symbol: null,
  confidence: 0,
  reason: 'none',
  symptom: null,
  relatedTests: [],
  degraded: true,
};

const validIndexRequest: SchemaNode = {
  repository: 'acme/x',
  files: [{ path: 'a.ts', text: 'export const a = 1;\n' }],
};

const validIndexResult: SchemaNode = {
  provider: 'reference',
  upstream: 'reference-fixtures',
  repository: 'acme/x',
  commit: null,
  files: [
    {
      path: 'a.ts',
      symbols: [{ name: 'a', kind: 'function', startLine: 1, endLine: 1, exported: true }],
      imports: [{ specifier: './b.js', line: 1, target: null, why: 'external' }],
    },
  ],
  edges: [{ from: 'a.ts', to: 'b.ts' }],
  digest: '0'.repeat(64),
  degraded: true,
};

function defs(): Record<string, SchemaNode> {
  return HOST_CONTRACT_SCHEMA['$defs'] as Record<string, SchemaNode>;
}

function withSchemaMutation(mutate: () => void, act: () => void): void {
  const original = structuredClone(HOST_CONTRACT_SCHEMA);
  try {
    mutate();
    act();
  } finally {
    for (const key of Object.keys(HOST_CONTRACT_SCHEMA)) delete HOST_CONTRACT_SCHEMA[key];
    for (const [key, value] of Object.entries(original)) HOST_CONTRACT_SCHEMA[key] = value;
  }
}

function errorPaths(validation: HostContractValidation): string[] {
  return validation.errors.map((error) => error.split(':')[0] ?? error);
}

describe('the published validator accepts every contract shape', () => {
  it('validates each request and result against its named definition', () => {
    expect(validateHostContract('describe', validDescribe)).toEqual({ ok: true, errors: [] });
    expect(validateHostContract('reviewRequest', validReviewRequest)).toEqual({
      ok: true,
      errors: [],
    });
    expect(validateHostContract('reviewResult', validReviewResult)).toEqual({
      ok: true,
      errors: [],
    });
    expect(
      validateHostContract('reviewRequest', {
        ...validReviewRequest,
        files: [{ path: 'a.ts', text: 'x' }],
      }),
    ).toEqual({ ok: true, errors: [] });
    expect(validateHostContract('localizeRequest', validLocalizeRequest)).toEqual({
      ok: true,
      errors: [],
    });
    expect(validateHostContract('localizeResult', validLocalizeResult)).toEqual({
      ok: true,
      errors: [],
    });
    expect(validateHostContract('indexRequest', validIndexRequest)).toEqual({
      ok: true,
      errors: [],
    });
    expect(validateHostContract('indexResult', validIndexResult)).toEqual({
      ok: true,
      errors: [],
    });
  });
});

describe('the validator names the path and reason of each malformed field', () => {
  it('rejects an unknown target without throwing', () => {
    const result = validateHostContract('no-such-shape' as HostContractTarget, {});
    expect(result).toEqual({
      ok: false,
      errors: ['$: unknown contract target no-such-shape'],
    });
  });

  it('describes type mismatches including null, array and primitive values', () => {
    const nullProvider = validateHostContract('describe', { ...validDescribe, provider: null });
    expect(nullProvider.ok).toBe(false);
    expect(nullProvider.errors).toContain('$.provider: expected string, received null');

    const arrayDegraded = validateHostContract('describe', { ...validDescribe, degraded: [] });
    expect(arrayDegraded.errors).toContain('$.degraded: expected boolean, received array');

    const wrongDetection = validateHostContract('describe', { ...validDescribe, detection: 5 });
    expect(wrongDetection.errors).toContain('$.detection: expected object, received number');

    const numericRepository = validateHostContract('localizeRequest', { repository: 5 });
    expect(numericRepository.errors).toContain('$.repository: expected string, received number');

    const nullPrNumber = validateHostContract('reviewRequest', {
      ...validReviewRequest,
      prNumber: null,
    });
    expect(nullPrNumber.errors).toContain('$.prNumber: expected integer, received null');

    const arrayService = validateHostContract('localizeResult', {
      ...validLocalizeResult,
      service: [],
    });
    expect(arrayService.errors).toContain('$.service: expected string or null, received array');

    const arrayPackages = validateHostContract('describe', {
      ...validDescribe,
      detection: { ...(validDescribe['detection'] as SchemaNode), packages: ['core', 4] },
    });
    expect(arrayPackages.errors).toContain(
      '$.detection.packages[1]: expected string, received number',
    );
  });

  it('rejects a const mismatch, an enum mismatch and out-of-range numbers', () => {
    const version = validateHostContract('describe', {
      ...validDescribe,
      contractVersion: '9.9.9',
    });
    expect(version.errors).toContain('$.contractVersion: must equal "1.0.0"');

    const code = validateHostContract('describe', { ...validDescribe, code: 'E_UNKNOWN' });
    expect(code.errors.some((error) => error.startsWith('$.code: must be one of'))).toBe(true);

    const recommendation = validateHostContract('reviewResult', {
      ...validReviewResult,
      decision: 'maybe',
    });
    expect(recommendation.errors.some((error) => error.startsWith('$.decision:'))).toBe(true);

    const commentLine = validateHostContract('reviewResult', {
      ...validReviewResult,
      comments: [
        { ...((validReviewResult['comments'] as SchemaNode[])[0] as SchemaNode), line: 0 },
      ],
    });
    expect(commentLine.errors).toContain('$.comments[0].line: must be >= 1');

    const confidenceHigh = validateHostContract('localizeResult', {
      ...validLocalizeResult,
      confidence: 2,
    });
    expect(confidenceHigh.errors).toContain('$.confidence: must be <= 1');

    const confidenceLow = validateHostContract('localizeResult', {
      ...validLocalizeResult,
      confidence: -0.5,
    });
    expect(confidenceLow.errors).toContain('$.confidence: must be >= 0');

    const negativePr = validateHostContract('reviewRequest', {
      ...validReviewRequest,
      prNumber: 0,
    });
    expect(negativePr.errors).toContain('$.prNumber: must be >= 1');

    const indexSymbol = validateHostContract('indexResult', {
      ...validIndexResult,
      files: [
        {
          path: 'a.ts',
          symbols: [{ name: 'a', kind: 'function', startLine: 0, endLine: 1, exported: true }],
          imports: [],
        },
      ],
    });
    expect(indexSymbol.errors).toContain('$.files[0].symbols[0].startLine: must be >= 1');
  });

  it('requires a review request to carry a diff or files and enforces nested required fields', () => {
    const empty = validateHostContract('reviewRequest', { repository: 'acme/x' });
    expect(empty.errors).toContain('$: must match at least one of the required field sets');

    const missingSummary = validateHostContract('reviewResult', {
      ...validReviewResult,
      summary: { findings: 0, critical: 0, major: 0, filesReviewed: 0 },
    });
    expect(missingSummary.errors).toContain('$.summary.mergeRecommendation: is required');

    const missingDegraded = validateHostContract('describe', {
      provider: 'reference',
      contractVersion: '1.0.0',
      available: false,
      detection: { found: false, built: false, root: null, packages: [] },
    });
    expect(missingDegraded.errors).toContain('$.degraded: is required');

    const extraNested = validateHostContract('describe', {
      ...validDescribe,
      detection: { ...(validDescribe['detection'] as SchemaNode), host: 'nova' },
    });
    expect(extraNested.errors).toContain('$.detection.host: is not a declared field');

    const extraComment = validateHostContract('reviewResult', {
      ...validReviewResult,
      comments: [
        { ...((validReviewResult['comments'] as SchemaNode[])[0] as SchemaNode), host: 'x' },
      ],
    });
    expect(extraComment.errors).toContain('$.comments[0].host: is not a declared field');
  });

  it('enforces oneOf for exactly one branch and records how many matched', () => {
    withSchemaMutation(
      () => {
        const detection = defs()['HostDetection'] as SchemaNode;
        const properties = detection['properties'] as Record<string, SchemaNode>;
        properties['root'] = { oneOf: [{ type: 'string' }, { type: 'null' }] };
      },
      () => {
        expect(validateHostContract('describe', validDescribe).ok).toBe(true);
        const invalid = validateHostContract('describe', {
          ...validDescribe,
          detection: { ...(validDescribe['detection'] as SchemaNode), root: 5 },
        });
        expect(invalid.errors).toContain(
          '$.detection.root: must match exactly one of the allowed shapes (matched 0)',
        );
      },
    );

    withSchemaMutation(
      () => {
        const describeDef = defs()['HostDescribeResult'] as SchemaNode;
        const properties = describeDef['properties'] as Record<string, SchemaNode>;
        properties['available'] = {
          oneOf: [{ type: 'boolean' }, { type: 'boolean' }],
        };
      },
      () => {
        const ambiguous = validateHostContract('describe', validDescribe);
        expect(ambiguous.errors).toContain(
          '$.available: must match exactly one of the allowed shapes (matched 2)',
        );
      },
    );
  });

  it('reports unresolved schema references in each form the resolver can fail', () => {
    const replaceDetection = (replacement: unknown): void => {
      const describeDef = defs()['HostDescribeResult'];
      if (describeDef !== undefined) {
        (describeDef['properties'] as Record<string, unknown>)['detection'] = replacement;
      }
    };

    for (const ref of [42, 'https://example.invalid/schema', '#/$defs/NoSuchShape']) {
      withSchemaMutation(
        () => replaceDetection({ $ref: ref }),
        () => {
          const result = validateHostContract('describe', validDescribe);
          expect(result.errors).toContain(
            `$.detection: unresolved schema reference ${String(ref)}`,
          );
        },
      );
    }

    withSchemaMutation(
      () => replaceDetection({ $ref: '#/$defs/HostDescribeResult/required/0' }),
      () => {
        const result = validateHostContract('describe', validDescribe);
        expect(result.errors).toContain(
          '$.detection: unresolved schema reference #/$defs/HostDescribeResult/required/0',
        );
      },
    );

    withSchemaMutation(
      () =>
        replaceDetection({
          $ref: '#/$defs/HostDescribeResult/properties/degraded/type',
        }),
      () => {
        // The ref resolves to a string, not a schema node, so the resolver refuses it.
        const result = validateHostContract('describe', validDescribe);
        expect(result.errors).toContain(
          '$.detection: unresolved schema reference #/$defs/HostDescribeResult/properties/degraded/type',
        );
      },
    );
  });

  it('evaluates const against arrays and objects with structural equality', () => {
    withSchemaMutation(
      () => {
        const detection = defs()['HostDetection'] as SchemaNode;
        const properties = detection['properties'] as Record<string, SchemaNode>;
        properties['packages'] = { type: 'array', items: { type: 'string' }, const: ['a', 'b'] };
      },
      () => {
        const detection = (packages: string[]): SchemaNode => ({
          ...(validDescribe['detection'] as SchemaNode),
          packages,
        });
        expect(
          validateHostContract('describe', { ...validDescribe, detection: detection(['a', 'b']) })
            .ok,
        ).toBe(true);
        const different = validateHostContract('describe', {
          ...validDescribe,
          detection: detection(['a', 'c']),
        });
        expect(different.errors).toContain('$.detection.packages: must equal ["a","b"]');
        const shorter = validateHostContract('describe', {
          ...validDescribe,
          detection: detection(['a']),
        });
        expect(shorter.errors).toContain('$.detection.packages: must equal ["a","b"]');
      },
    );

    withSchemaMutation(
      () => {
        const detection = defs()['HostDetection'] as SchemaNode;
        detection['const'] = { found: true, built: true, root: null, packages: [] };
      },
      () => {
        const detection = { found: true, built: true, root: null, packages: [] };
        expect(validateHostContract('describe', { ...validDescribe, detection }).ok).toBe(true);
        const valueDiff = validateHostContract('describe', {
          ...validDescribe,
          detection: { ...detection, found: false },
        });
        expect(valueDiff.errors.some((error) => error.startsWith('$.detection: must equal'))).toBe(
          true,
        );
        const keyDiff = validateHostContract('describe', {
          ...validDescribe,
          detection: { found: true, built: true, root: null, extra: [] },
        });
        expect(keyDiff.errors.some((error) => error.startsWith('$.detection: must equal'))).toBe(
          true,
        );
        const keyCount = validateHostContract('describe', {
          ...validDescribe,
          detection: { ...detection, extra: true },
        });
        expect(keyCount.errors.some((error) => error.startsWith('$.detection: must equal'))).toBe(
          true,
        );
      },
    );
  });

  it('evaluates minItems, enforces items, and tolerates schemas without items or required', () => {
    withSchemaMutation(
      () => {
        const detection = defs()['HostDetection'] as SchemaNode;
        const properties = detection['properties'] as Record<string, SchemaNode>;
        properties['packages'] = {
          type: 'array',
          items: { type: 'string' },
          minItems: 2,
        };
      },
      () => {
        const tooFew = validateHostContract('describe', {
          ...validDescribe,
          detection: { ...(validDescribe['detection'] as SchemaNode), packages: [] },
        });
        expect(tooFew.errors).toContain('$.detection.packages: must contain at least 2 item(s)');
        const enough = validateHostContract('describe', {
          ...validDescribe,
          detection: { ...(validDescribe['detection'] as SchemaNode), packages: ['a', 'b'] },
        });
        expect(enough.ok).toBe(true);
      },
    );

    withSchemaMutation(
      () => {
        const detection = defs()['HostDetection'] as SchemaNode;
        const properties = detection['properties'] as Record<string, SchemaNode>;
        properties['packages'] = { type: 'array' };
      },
      () => {
        // An array schema without `items` accepts any entries.
        const result = validateHostContract('describe', {
          ...validDescribe,
          detection: { ...(validDescribe['detection'] as SchemaNode), packages: [1, 2] },
        });
        expect(result.ok).toBe(true);
      },
    );

    withSchemaMutation(
      () => {
        const detection = defs()['HostDetection'] as SchemaNode;
        delete detection['required'];
        const properties = detection['properties'] as Record<string, unknown>;
        properties['found'] = false;
      },
      () => {
        // Without `required` the object may omit fields, and a non-schema property is skipped.
        const empty = validateHostContract('describe', {
          ...validDescribe,
          detection: {},
        });
        expect(empty.ok).toBe(true);
        const skippedProperty = validateHostContract('describe', {
          ...validDescribe,
          detection: { found: true },
        });
        expect(skippedProperty.ok).toBe(true);
      },
    );
  });

  it('rejects a type keyword the validator does not implement rather than admitting it', () => {
    withSchemaMutation(
      () => {
        const detection = defs()['HostDetection'] as SchemaNode;
        const properties = detection['properties'] as Record<string, SchemaNode>;
        properties['found'] = { type: 'mystery' };
      },
      () => {
        const result = validateHostContract('describe', validDescribe);
        expect(result.errors).toContain('$.detection.found: expected mystery, received boolean');
      },
    );
  });

  it('reports every failing field together rather than stopping at the first', () => {
    const result = validateHostContract('describe', {
      provider: 'other',
      contractVersion: '0.0.1',
      available: 'yes',
      detection: { found: false },
      degraded: null,
    });
    expect(result.ok).toBe(false);
    expect(errorPaths(result)).toEqual(
      expect.arrayContaining([
        '$.provider',
        '$.contractVersion',
        '$.available',
        '$.detection.built',
        '$.detection.root',
        '$.detection.packages',
        '$.degraded',
      ]),
    );
  });
});
