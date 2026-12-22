// @code-analyzer/intelligence — the contract as a machine-checkable JSON Schema
//
// **A TypeScript interface is documentation for TypeScript hosts.** A host written in Python, Go or Java reads the
// JSON Schema, and a host that wants to refuse a malformed response before touching its own database validates against
// this document. The same definitions are exported by `contracts/code-intelligence/1.0.0/schema.json` and the standalone
// declarations by `contracts/code-intelligence/1.0.0/contract.d.ts`; a test asserts the committed schema equals this
// object so the two cannot drift.
//
// **The validator evaluates the subset of JSON Schema this document uses** (`$ref`, `type`, `required`, `properties`,
// `additionalProperties`, `items`, `enum`, `const`, `minimum`, `maximum`, `oneOf`, `anyOf`) and says nothing about
// keywords it does not implement. It is shipped so a host can self-check in-process without pulling a validator
// dependency, and it is tested against both valid and deliberately malformed documents.

import { HOST_CONTRACT_VERSION } from './contract.js';

export type HostContractTarget =
  | 'describe'
  | 'reviewRequest'
  | 'reviewResult'
  | 'localizeRequest'
  | 'localizeResult'
  | 'indexRequest'
  | 'indexResult';

export interface HostContractValidation {
  ok: boolean;
  errors: string[];
}

type SchemaNode = Record<string, unknown>;

const severity = { type: 'string', enum: ['critical', 'high', 'medium', 'low', 'info'] };

/** The published contract, as a JSON Schema document. */
export const HOST_CONTRACT_SCHEMA: SchemaNode = {
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  $id: 'https://raw.githubusercontent.com/AgentiX-E/code-analyzer/main/contracts/code-intelligence/1.0.0/schema.json',
  title: 'Code Analyzer host code-intelligence contract',
  description:
    'Boundary shapes for reviewPullRequest, localizeFault, indexRepository and describe. No field names a host, database or workflow product.',
  oneOf: [
    { $ref: '#/$defs/HostDescribeResult' },
    { $ref: '#/$defs/HostReviewResult' },
    { $ref: '#/$defs/HostLocalizeResult' },
    { $ref: '#/$defs/HostIndexResult' },
  ],
  $defs: {
    HostDetectionCode: {
      type: 'string',
      enum: [
        'E_CODE_ANALYZER_ROOT_UNSET',
        'E_CODE_ANALYZER_PACKAGES_MISSING',
        'E_CODE_ANALYZER_NOT_BUILT',
      ],
    },
    HostSeverity: severity,
    HostDecision: { type: 'string', enum: ['request-changes', 'comment', 'approve'] },
    HostMergeRecommendation: {
      type: 'string',
      enum: ['approve', 'approve-with-comments', 'request-changes', 'block'],
    },
    HostDetection: {
      type: 'object',
      additionalProperties: false,
      required: ['found', 'built', 'root', 'packages'],
      properties: {
        found: { type: 'boolean' },
        built: { type: 'boolean' },
        root: { type: ['string', 'null'] },
        packages: { type: 'array', items: { type: 'string' } },
      },
    },
    HostSourceFile: {
      type: 'object',
      additionalProperties: false,
      required: ['path', 'text'],
      properties: {
        path: { type: 'string' },
        text: { type: 'string' },
      },
    },
    HostDescribeResult: {
      type: 'object',
      additionalProperties: false,
      required: ['provider', 'contractVersion', 'available', 'detection', 'degraded'],
      properties: {
        provider: { type: 'string', enum: ['code-analyzer', 'reference'] },
        contractVersion: { type: 'string', const: HOST_CONTRACT_VERSION },
        available: { type: 'boolean' },
        detection: { $ref: '#/$defs/HostDetection' },
        degraded: { type: 'boolean' },
        code: { $ref: '#/$defs/HostDetectionCode' },
        reason: { type: 'string' },
      },
    },
    HostReviewRequest: {
      type: 'object',
      additionalProperties: false,
      required: ['repository'],
      anyOf: [{ required: ['diff'] }, { required: ['files'] }],
      properties: {
        repository: { type: 'string' },
        prNumber: { type: 'integer', minimum: 1 },
        title: { type: 'string' },
        commit: { type: 'string' },
        diff: { type: 'string' },
        files: { type: 'array', items: { $ref: '#/$defs/HostSourceFile' } },
      },
    },
    HostReviewComment: {
      type: 'object',
      additionalProperties: false,
      required: ['file', 'line', 'severity', 'rule', 'message', 'excerpt'],
      properties: {
        file: { type: 'string' },
        line: { type: 'integer', minimum: 1 },
        severity: severity,
        rule: { type: 'string' },
        message: { type: 'string' },
        excerpt: { type: 'string' },
      },
    },
    HostReviewResult: {
      type: 'object',
      additionalProperties: false,
      required: [
        'provider',
        'upstream',
        'repository',
        'prNumber',
        'commit',
        'decision',
        'summary',
        'comments',
        'reviewId',
        'degraded',
      ],
      properties: {
        provider: { type: 'string', enum: ['code-analyzer', 'reference'] },
        upstream: { type: 'string' },
        repository: { type: 'string' },
        prNumber: { type: ['integer', 'null'] },
        commit: { type: ['string', 'null'] },
        decision: { $ref: '#/$defs/HostDecision' },
        summary: {
          type: 'object',
          additionalProperties: false,
          required: ['findings', 'critical', 'major', 'mergeRecommendation', 'filesReviewed'],
          properties: {
            findings: { type: 'integer', minimum: 0 },
            critical: { type: 'integer', minimum: 0 },
            major: { type: 'integer', minimum: 0 },
            mergeRecommendation: { $ref: '#/$defs/HostMergeRecommendation' },
            filesReviewed: { type: 'integer', minimum: 0 },
          },
        },
        comments: { type: 'array', items: { $ref: '#/$defs/HostReviewComment' } },
        reviewId: { type: 'string' },
        degraded: { type: 'boolean' },
      },
    },
    HostLocalizeRequest: {
      type: 'object',
      additionalProperties: false,
      required: ['repository'],
      properties: {
        repository: { type: 'string' },
        service: { type: 'string' },
        symptom: { type: 'string' },
        stackFrame: { type: 'string' },
        alertName: { type: 'string' },
        files: { type: 'array', items: { $ref: '#/$defs/HostSourceFile' } },
      },
    },
    HostLocalizeResult: {
      type: 'object',
      additionalProperties: false,
      required: [
        'provider',
        'upstream',
        'repository',
        'service',
        'file',
        'line',
        'symbol',
        'confidence',
        'reason',
        'symptom',
        'relatedTests',
        'degraded',
      ],
      properties: {
        provider: { type: 'string', enum: ['code-analyzer', 'reference'] },
        upstream: { type: 'string' },
        repository: { type: 'string' },
        service: { type: ['string', 'null'] },
        file: { type: ['string', 'null'] },
        line: { type: ['integer', 'null'], minimum: 1 },
        symbol: { type: ['string', 'null'] },
        confidence: { type: 'number', minimum: 0, maximum: 1 },
        reason: { type: 'string' },
        symptom: { type: ['string', 'null'] },
        relatedTests: { type: 'array', items: { type: 'string' } },
        degraded: { type: 'boolean' },
      },
    },
    HostIndexRequest: {
      type: 'object',
      additionalProperties: false,
      required: ['repository', 'files'],
      properties: {
        repository: { type: 'string' },
        commit: { type: 'string' },
        files: { type: 'array', items: { $ref: '#/$defs/HostSourceFile' } },
      },
    },
    HostIndexSymbol: {
      type: 'object',
      additionalProperties: false,
      required: ['name', 'kind', 'startLine', 'endLine', 'exported'],
      properties: {
        name: { type: 'string' },
        kind: { type: 'string' },
        startLine: { type: 'integer', minimum: 1 },
        endLine: { type: 'integer', minimum: 1 },
        exported: { type: 'boolean' },
      },
    },
    HostIndexImport: {
      type: 'object',
      additionalProperties: false,
      required: ['specifier', 'line', 'target', 'why'],
      properties: {
        specifier: { type: 'string' },
        line: { type: 'integer', minimum: 1 },
        target: { type: ['string', 'null'] },
        why: {
          type: 'string',
          enum: ['resolved', 'package', 'external', 'missing', 'ambiguous'],
        },
      },
    },
    HostIndexFile: {
      type: 'object',
      additionalProperties: false,
      required: ['path', 'symbols', 'imports'],
      properties: {
        path: { type: 'string' },
        symbols: { type: 'array', items: { $ref: '#/$defs/HostIndexSymbol' } },
        imports: { type: 'array', items: { $ref: '#/$defs/HostIndexImport' } },
      },
    },
    HostIndexEdge: {
      type: 'object',
      additionalProperties: false,
      required: ['from', 'to'],
      properties: {
        from: { type: 'string' },
        to: { type: 'string' },
      },
    },
    HostIndexResult: {
      type: 'object',
      additionalProperties: false,
      required: [
        'provider',
        'upstream',
        'repository',
        'commit',
        'files',
        'edges',
        'digest',
        'degraded',
      ],
      properties: {
        provider: { type: 'string', enum: ['code-analyzer', 'reference'] },
        upstream: { type: 'string' },
        repository: { type: 'string' },
        commit: { type: ['string', 'null'] },
        files: { type: 'array', items: { $ref: '#/$defs/HostIndexFile' } },
        edges: { type: 'array', items: { $ref: '#/$defs/HostIndexEdge' } },
        digest: { type: 'string' },
        degraded: { type: 'boolean' },
      },
    },
  },
};

const TARGET_DEFINITIONS: Readonly<Record<HostContractTarget, string>> = {
  describe: 'HostDescribeResult',
  reviewRequest: 'HostReviewRequest',
  reviewResult: 'HostReviewResult',
  localizeRequest: 'HostLocalizeRequest',
  localizeResult: 'HostLocalizeResult',
  indexRequest: 'HostIndexRequest',
  indexResult: 'HostIndexResult',
};

function isSchemaNode(value: unknown): value is SchemaNode {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function resolveRef(root: SchemaNode, ref: unknown): SchemaNode | null {
  if (typeof ref !== 'string' || !ref.startsWith('#/')) return null;
  let current: unknown = root;
  for (const part of ref.slice(2).split('/')) {
    if (!isSchemaNode(current) || !(part in current)) return null;
    current = current[part];
  }
  return isSchemaNode(current) ? current : null;
}

function matchesType(value: unknown, type: string): boolean {
  switch (type) {
    case 'object':
      return value !== null && typeof value === 'object' && !Array.isArray(value);
    case 'array':
      return Array.isArray(value);
    case 'integer':
      return typeof value === 'number' && Number.isInteger(value);
    case 'number':
      return typeof value === 'number' && Number.isFinite(value);
    case 'null':
      return value === null;
    case 'string':
      return typeof value === 'string';
    case 'boolean':
      return typeof value === 'boolean';
    default:
      return false;
  }
}

function deepEqual(left: unknown, right: unknown): boolean {
  if (left === right) return true;
  if (Array.isArray(left) && Array.isArray(right)) {
    return left.length === right.length && left.every((entry, at) => deepEqual(entry, right[at]));
  }
  if (isSchemaNode(left) && isSchemaNode(right)) {
    const leftKeys = Object.keys(left).sort();
    const rightKeys = Object.keys(right).sort();
    return (
      leftKeys.length === rightKeys.length &&
      leftKeys.every((key, at) => key === rightKeys[at] && deepEqual(left[key], right[key]))
    );
  }
  return false;
}

function validateNode(
  schema: SchemaNode,
  value: unknown,
  path: string,
  root: SchemaNode,
  errors: string[],
): void {
  if (schema['$ref'] !== undefined) {
    const target = resolveRef(root, schema['$ref']);
    if (target === null) {
      errors.push(`${path}: unresolved schema reference ${describeSchemaValue(schema['$ref'])}`);
      return;
    }
    validateNode(target, value, path, root, errors);
    return;
  }

  if (Array.isArray(schema['oneOf'])) {
    const branches = schema['oneOf'].filter(isSchemaNode);
    let passing = 0;
    for (const branch of branches) {
      const branchErrors: string[] = [];
      validateNode(branch, value, path, root, branchErrors);
      if (branchErrors.length === 0) passing += 1;
    }
    if (passing !== 1) {
      errors.push(`${path}: must match exactly one of the allowed shapes (matched ${passing})`);
    }
  }

  if (Array.isArray(schema['anyOf'])) {
    const branches = schema['anyOf'].filter(isSchemaNode);
    const anyPasses = branches.some((branch) => {
      const branchErrors: string[] = [];
      validateNode(branch, value, path, root, branchErrors);
      return branchErrors.length === 0;
    });
    if (!anyPasses) errors.push(`${path}: must match at least one of the required field sets`);
  }

  const declaredType = schema['type'];
  if (declaredType !== undefined) {
    const types = Array.isArray(declaredType)
      ? declaredType.filter((entry): entry is string => typeof entry === 'string')
      : [describeSchemaValue(declaredType)];
    if (!types.some((type) => matchesType(value, type))) {
      errors.push(`${path}: expected ${types.join(' or ')}, received ${describeValue(value)}`);
      return;
    }
  }

  if (schema['const'] !== undefined && !deepEqual(value, schema['const'])) {
    errors.push(`${path}: must equal ${JSON.stringify(schema['const'])}`);
  }
  if (Array.isArray(schema['enum']) && !schema['enum'].some((entry) => deepEqual(value, entry))) {
    errors.push(
      `${path}: must be one of ${schema['enum'].map((entry) => JSON.stringify(entry)).join(', ')}`,
    );
  }

  if (typeof value === 'number') {
    if (typeof schema['minimum'] === 'number' && value < schema['minimum']) {
      errors.push(`${path}: must be >= ${schema['minimum']}`);
    }
    if (typeof schema['maximum'] === 'number' && value > schema['maximum']) {
      errors.push(`${path}: must be <= ${schema['maximum']}`);
    }
  }

  if (Array.isArray(value)) {
    if (typeof schema['minItems'] === 'number' && value.length < schema['minItems']) {
      errors.push(`${path}: must contain at least ${schema['minItems']} item(s)`);
    }
    const itemSchema = schema['items'];
    if (isSchemaNode(itemSchema)) {
      value.forEach((entry, at) => validateNode(itemSchema, entry, `${path}[${at}]`, root, errors));
    }
  }

  if (isSchemaNode(value)) {
    const required = Array.isArray(schema['required'])
      ? schema['required'].filter((entry): entry is string => typeof entry === 'string')
      : [];
    for (const key of required) {
      if (!(key in value)) errors.push(`${path}.${key}: is required`);
    }
    const properties = isSchemaNode(schema['properties']) ? schema['properties'] : {};
    for (const [key, propertySchema] of Object.entries(properties)) {
      if (!(key in value)) continue;
      if (isSchemaNode(propertySchema)) {
        validateNode(propertySchema, value[key], `${path}.${key}`, root, errors);
      }
    }
    if (schema['additionalProperties'] === false) {
      for (const key of Object.keys(value)) {
        if (!(key in properties)) errors.push(`${path}.${key}: is not a declared field`);
      }
    }
  }
}

function describeSchemaValue(value: unknown): string {
  return typeof value === 'string' ? value : JSON.stringify(value);
}

function describeValue(value: unknown): string {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  return typeof value;
}

/**
 * Validate a value against one named shape of the published contract.
 *
 * The result is `{ ok: true, errors: [] }` or `{ ok: false, errors }` where every error names the path that failed.
 */
export function validateHostContract(
  target: HostContractTarget,
  value: unknown,
): HostContractValidation {
  const definition = TARGET_DEFINITIONS[target];
  const node = resolveRef(HOST_CONTRACT_SCHEMA, `#/$defs/${definition}`);
  if (node === null) {
    return { ok: false, errors: [`$: unknown contract target ${String(target)}`] };
  }
  const errors: string[] = [];
  validateNode(node, value, '$', HOST_CONTRACT_SCHEMA, errors);
  return { ok: errors.length === 0, errors };
}
