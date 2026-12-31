import { describe, it, expect } from 'vitest';

import {
  parseTraceParent,
  sanitizeAttributes,
  mergeAttributes,
  describeError,
} from '../attributes.js';
import { createTelemetry } from '../factory.js';
import {
  ATTRIBUTE_KEY_PATTERN,
  FORBIDDEN_METRIC_KEYS,
  MAX_CONTENT_LENGTH,
  MAX_METRIC_ATTRIBUTES,
  MAX_METRIC_VALUE_LENGTH,
  MAX_SPAN_ATTRIBUTES,
  MAX_SPAN_VALUE_LENGTH,
  NOOP_SPAN,
  NOOP_TELEMETRY,
  NoopTelemetry,
  RecordingTelemetry,
  createDiagnostics,
  isAttributeKey,
  isReservedAttributeKey,
  isTelemetryMode,
  qualifyMetricName,
  signalFlagsFor,
} from '../index.js';
import { LiveSpan } from '../live-span.js';
import { CoreTelemetry } from '../port.js';

import type { SpanInit, TelemetryBackend } from '../port.js';
import type { TelemetrySpan } from '../types.js';

const VALID_TRACE = '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01';

describe('telemetry no-op implementation', () => {
  it('answers every call without recording and shares one frozen no-op span', async () => {
    expect(NOOP_TELEMETRY.enabled).toBe(false);
    expect(NOOP_TELEMETRY.attributes).toEqual({});
    expect(NOOP_TELEMETRY.capturesContent).toBe(false);
    expect(NOOP_TELEMETRY).toBeInstanceOf(NoopTelemetry);

    const span = NOOP_TELEMETRY.startSpan('anything', { kind: 'client' });
    expect(span).toBe(NOOP_SPAN);
    expect(span.traceId).toBe('');
    expect(span.spanId).toBe('');
    expect(() => {
      span.setAttribute('a', 1);
      span.setAttributes({ b: true });
      span.addEvent('e', { c: 'd' });
      span.recordError(new Error('ignored'));
      span.setStatus('error', 'ignored');
      span.end();
    }).not.toThrow();

    expect(() => {
      NOOP_TELEMETRY.counter('c', 1);
      NOOP_TELEMETRY.histogram('h', 1);
      NOOP_TELEMETRY.gauge('g', 1);
      NOOP_TELEMETRY.event('ev');
      NOOP_TELEMETRY.validation({
        feature: 'f',
        stage: 's',
        validator: 'v',
        outcome: 'rejected',
      });
    }).not.toThrow();

    expect(NOOP_TELEMETRY.child({})).toBe(NOOP_TELEMETRY);
    await expect(NOOP_TELEMETRY.flush()).resolves.toBeUndefined();
    expect(NOOP_TELEMETRY.diagnostics?.()).toEqual({
      droppedAttributes: 0,
      truncatedValues: 0,
      droppedPoints: 0,
      sinkErrors: 0,
    });
  });
});

describe('telemetry mode helpers', () => {
  it('maps every mode to its signal flags', () => {
    expect(signalFlagsFor('off')).toEqual({ traces: false, metrics: false, logs: false });
    expect(signalFlagsFor('metrics')).toEqual({ traces: false, metrics: true, logs: false });
    expect(signalFlagsFor('traces')).toEqual({ traces: true, metrics: false, logs: false });
    expect(signalFlagsFor('logs')).toEqual({ traces: false, metrics: false, logs: true });
    expect(signalFlagsFor('all')).toEqual({ traces: true, metrics: true, logs: true });
  });

  it('recognises only the five documented mode strings', () => {
    expect(isTelemetryMode('all')).toBe(true);
    expect(isTelemetryMode('off')).toBe(true);
    expect(isTelemetryMode('ALL')).toBe(false);
    expect(isTelemetryMode('debug')).toBe(false);
    expect(isTelemetryMode(undefined)).toBe(false);
  });
});

describe('telemetry attribute rules', () => {
  it('validates keys and reserved prefixes', () => {
    expect(isAttributeKey('tenant.id')).toBe(true);
    expect(isAttributeKey('a')).toBe(true);
    expect(isAttributeKey('Tenant')).toBe(false);
    expect(isAttributeKey('1tenant')).toBe(false);
    expect(isAttributeKey('')).toBe(false);
    expect(isAttributeKey(`a${'b'.repeat(64)}`)).toBe(false);
    expect(ATTRIBUTE_KEY_PATTERN.test('phase')).toBe(true);

    expect(isReservedAttributeKey('code_analyzer.phase')).toBe(true);
    expect(isReservedAttributeKey('gen_ai.request.model')).toBe(true);
    expect(isReservedAttributeKey('mcp.tool')).toBe(true);
    expect(isReservedAttributeKey('http.method')).toBe(true);
    expect(isReservedAttributeKey('error.type')).toBe(true);
    expect(isReservedAttributeKey('tenant.id')).toBe(false);
  });

  it('qualifies metric names once', () => {
    expect(qualifyMetricName('pipeline.duration')).toBe('code_analyzer.pipeline.duration');
    expect(qualifyMetricName('code_analyzer.llm.calls')).toBe('code_analyzer.llm.calls');
  });

  it('drops invalid keys, reserved host keys, non-finite values and unsupported types', () => {
    const diagnostics = createDiagnostics();
    const result = sanitizeAttributes(
      {
        'Good.Key': 'value',
        x: 1.5,
        y: Number.NaN,
        z: Number.POSITIVE_INFINITY,
        flag: false,
        obj: { nested: 1 },
        nil: null,
        'code_analyzer.phase': 'read',
      },
      {
        layer: 'span',
        allowReserved: false,
        maxAttributes: MAX_SPAN_ATTRIBUTES,
        diagnostics,
      },
    );
    expect(result).toEqual({ x: 1.5, flag: false });
    expect(diagnostics.droppedAttributes).toBe(6);
  });

  it('accepts reserved call-site keys and refuses forbidden metric keys', () => {
    const diagnostics = createDiagnostics();
    const span = sanitizeAttributes(
      { 'code_analyzer.phase': 'parse', 'gen_ai.request.model': 'deepseek-chat' },
      { layer: 'span', allowReserved: true, maxAttributes: MAX_SPAN_ATTRIBUTES, diagnostics },
    );
    expect(span).toEqual({
      'code_analyzer.phase': 'parse',
      'gen_ai.request.model': 'deepseek-chat',
    });

    const metric = sanitizeAttributes(
      { 'trace.id': 'abc', 'finding.id': '1', ok: 'yes' },
      { layer: 'metric', allowReserved: true, maxAttributes: MAX_METRIC_ATTRIBUTES, diagnostics },
    );
    expect(metric).toEqual({ ok: 'yes' });
    expect(diagnostics.droppedAttributes).toBe(2);
    expect(FORBIDDEN_METRIC_KEYS.has('trace.id')).toBe(true);
  });

  it('keeps the first value for a key and enforces the attribute cap', () => {
    const diagnostics = createDiagnostics();
    const target: Record<string, string | number | boolean> = {};
    mergeAttributes(target, null, {
      layer: 'span',
      allowReserved: true,
      maxAttributes: 2,
      diagnostics,
    });
    mergeAttributes(target, ['not', 'an', 'object'], {
      layer: 'span',
      allowReserved: true,
      maxAttributes: 2,
      diagnostics,
    });
    mergeAttributes(
      target,
      { a: 'first', b: 2, c: 'overflow' },
      {
        layer: 'span',
        allowReserved: true,
        maxAttributes: 2,
        diagnostics,
      },
    );
    mergeAttributes(
      target,
      { a: 'second' },
      {
        layer: 'span',
        allowReserved: true,
        maxAttributes: 2,
        diagnostics,
      },
    );
    expect(target).toEqual({ a: 'first', b: 2 });
    expect(diagnostics.droppedAttributes).toBe(1);
  });

  it('truncates values at the layer limit and counts each truncation', () => {
    const diagnostics = createDiagnostics();
    const longMetric = 'm'.repeat(MAX_METRIC_VALUE_LENGTH + 10);
    const metric = sanitizeAttributes(
      { long: longMetric },
      { layer: 'metric', allowReserved: true, maxAttributes: 4, diagnostics },
    );
    expect(metric['long']).toBe(longMetric.slice(0, MAX_METRIC_VALUE_LENGTH));
    expect(diagnostics.truncatedValues).toBe(1);

    const longSpan = 's'.repeat(MAX_SPAN_VALUE_LENGTH + 1);
    const span = sanitizeAttributes(
      { long: longSpan },
      { layer: 'span', allowReserved: true, maxAttributes: 4, diagnostics },
    );
    expect((span['long'] as string).length).toBe(MAX_SPAN_VALUE_LENGTH);
    expect(diagnostics.truncatedValues).toBe(2);
  });

  it('drops content attributes by default and redacts/truncates them when captured', () => {
    const off = createDiagnostics();
    const dropped = sanitizeAttributes(
      { 'gen_ai.input.messages': 'prompt text' },
      {
        layer: 'span',
        allowReserved: true,
        maxAttributes: 4,
        diagnostics: off,
        captureContent: false,
      },
    );
    expect(dropped).toEqual({});
    expect(off.droppedAttributes).toBe(1);

    const on = createDiagnostics();
    const captured = sanitizeAttributes(
      { 'gen_ai.input.messages': 'secret value', 'gen_ai.output.messages': 42 },
      {
        layer: 'span',
        allowReserved: true,
        maxAttributes: 4,
        diagnostics: on,
        captureContent: true,
      },
    );
    expect(captured).toEqual({ 'gen_ai.input.messages': 'secret value' });
    expect(on.droppedAttributes).toBe(1);

    const redacted = sanitizeAttributes(
      { 'gen_ai.output.messages': 'a very secret phrase' },
      {
        layer: 'span',
        allowReserved: true,
        maxAttributes: 4,
        diagnostics: createDiagnostics(),
        captureContent: true,
        redact: (text) => text.replace('secret', '[redacted]'),
      },
    );
    expect(redacted['gen_ai.output.messages']).toBe('a very [redacted] phrase');

    const truncDiagnostics = createDiagnostics();
    const huge = 'x'.repeat(MAX_CONTENT_LENGTH + 5);
    const truncated = sanitizeAttributes(
      { 'gen_ai.input.messages': huge },
      {
        layer: 'span',
        allowReserved: true,
        maxAttributes: 4,
        diagnostics: truncDiagnostics,
        captureContent: true,
      },
    );
    expect((truncated['gen_ai.input.messages'] as string).endsWith('…[truncated]')).toBe(true);
    expect(truncDiagnostics.truncatedValues).toBe(1);
  });

  it('parses only well-formed non-zero W3C traceparents', () => {
    expect(parseTraceParent(VALID_TRACE)).toEqual({
      traceId: '4bf92f3577b34da6a3ce929d0e0e4736',
      spanId: '00f067aa0ba902b7',
      flags: '01',
    });
    expect(parseTraceParent(`  ${VALID_TRACE.toUpperCase()}  `)).toBeDefined();
    expect(parseTraceParent(undefined)).toBeUndefined();
    expect(parseTraceParent(42)).toBeUndefined();
    expect(parseTraceParent('00-short-00f067aa0ba902b7-01')).toBeUndefined();
    expect(
      parseTraceParent('00-00000000000000000000000000000000-00f067aa0ba902b7-01'),
    ).toBeUndefined();
    expect(
      parseTraceParent('00-4bf92f3577b34da6a3ce929d0e0e4736-0000000000000000-01'),
    ).toBeUndefined();
  });

  it('describes errors without throwing on unserialisable values', () => {
    expect(describeError(new TypeError('bad'))).toBe('TypeError: bad');
    expect(describeError('plain')).toBe('plain');
    expect(describeError({ code: 7 })).toBe('{"code":7}');
    const circular: Record<string, unknown> = {};
    circular['self'] = circular;
    expect(describeError(circular)).toBe('[object Object]');
    expect(describeError(undefined)).toBe('undefined');
  });
});

describe('RecordingTelemetry', () => {
  it('records spans, metrics and events with resolved host dimensions', async () => {
    const telemetry = new RecordingTelemetry({
      attributes: { 'tenant.id': 'acme', env: 'prod', 'Bad Key': 'dropped' },
      metricDimensions: ['tenant.id'],
    });
    expect(telemetry.enabled).toBe(true);
    expect(telemetry.capturesContent).toBe(false);
    expect(telemetry.attributes).toEqual({ 'tenant.id': 'acme', env: 'prod' });
    expect(telemetry.diagnostics().droppedAttributes).toBe(1);

    const span = telemetry.startSpan('review.pass', {
      kind: 'client',
      attributes: { phase: 'review', 'tenant.id': 'call-wins' },
    });
    expect(span.traceId).toMatch(/^[0-9a-f]{32}$/);
    expect(span.spanId).toMatch(/^[0-9a-f]{16}$/);
    span.setAttribute('outcome', 'ok');
    span.setAttributes({ 'extra.one': 1, Bad: 2 });
    span.addEvent('note', { detail: 'x' });
    span.addEvent('bare');
    span.recordError(new Error('boom'));
    span.setStatus('error', 'failed');
    span.end();
    span.setAttribute('after.end', 'ignored');
    span.addEvent('after.end');
    span.recordError('ignored');
    span.setStatus('ok');
    span.end();

    expect(telemetry.spans).toHaveLength(1);
    const recorded = telemetry.spans[0]!;
    expect(recorded.name).toBe('review.pass');
    expect(recorded.kind).toBe('client');
    expect(recorded.attributes).toEqual({
      phase: 'review',
      'tenant.id': 'call-wins',
      env: 'prod',
      outcome: 'ok',
      'extra.one': 1,
    });
    expect(recorded.events.map((e) => e.name)).toEqual(['note', 'bare']);
    expect(recorded.errors).toEqual(['Error: boom']);
    expect(recorded.status).toBe('error');
    expect(recorded.statusMessage).toBe('failed');
    expect(recorded.durationMs).toBeGreaterThanOrEqual(0);

    telemetry.counter('llm.calls', 2, { outcome: 'ok' }, '{call}');
    telemetry.counter('llm.calls', 1);
    telemetry.histogram('llm.duration', 0.25, { outcome: 'ok' }, 's');
    telemetry.gauge('queue.depth', 3);
    telemetry.counter('llm.calls', Number.NaN);
    telemetry.counter('llm.calls', 'x' as unknown as number);

    const failure = telemetry.points.find((p) => p.name === 'code_analyzer.llm.calls');
    expect(failure).toMatchObject({
      kind: 'counter',
      name: 'code_analyzer.llm.calls',
      value: 2,
      unit: '{call}',
      attributes: { outcome: 'ok', 'tenant.id': 'acme' },
    });
    const unprefixed = telemetry.points.filter(
      (p) => p.name === 'code_analyzer.llm.calls' && p.value === 1,
    );
    expect(unprefixed).toHaveLength(1);
    expect(unprefixed[0]!.attributes).toEqual({ 'tenant.id': 'acme' });
    expect(telemetry.points.find((p) => p.name === 'code_analyzer.queue.depth')).toEqual({
      kind: 'gauge',
      name: 'code_analyzer.queue.depth',
      value: 3,
      attributes: { 'tenant.id': 'acme' },
      time: expect.any(Number),
    });
    expect(telemetry.diagnostics().droppedPoints).toBe(2);

    telemetry.event('pipeline.phase.failed', { phase: 'parse' }, 'error');
    telemetry.event('plain.event');
    expect(telemetry.events).toEqual([
      {
        name: 'pipeline.phase.failed',
        level: 'error',
        attributes: { phase: 'parse', 'tenant.id': 'acme', env: 'prod' },
        time: expect.any(Number),
      },
      {
        name: 'plain.event',
        level: 'info',
        attributes: { 'tenant.id': 'acme', env: 'prod' },
        time: expect.any(Number),
      },
    ]);

    await expect(telemetry.flush()).resolves.toBeUndefined();
    const snapshot = telemetry.snapshot();
    expect(snapshot.spans).toHaveLength(1);
    expect(snapshot.points.length).toBeGreaterThan(0);
    expect(snapshot.events).toHaveLength(2);
    telemetry.reset();
    expect(telemetry.spans).toHaveLength(0);
    expect(telemetry.points).toHaveLength(0);
    expect(telemetry.events).toHaveLength(0);
  });

  it('keeps only the newest entries once a ring buffer is full', () => {
    const telemetry = new RecordingTelemetry({ maxSpans: 2, maxPoints: 2, maxEvents: 1 });
    for (let i = 0; i < 3; i++) {
      const span = telemetry.startSpan(`span.${i}`);
      span.end();
    }
    telemetry.counter('c', 1);
    telemetry.counter('c', 2);
    telemetry.counter('c', 3);
    telemetry.event('e.1');
    telemetry.event('e.2');
    expect(telemetry.spans.map((s) => s.name)).toEqual(['span.1', 'span.2']);
    expect(telemetry.points.map((p) => p.value)).toEqual([2, 3]);
    expect(telemetry.events.map((e) => e.name)).toEqual(['e.2']);
  });

  it('gates every signal family by mode', () => {
    const metricsOnly = new RecordingTelemetry({ mode: 'metrics' });
    expect(metricsOnly.startSpan('s')).toBe(NOOP_SPAN);
    metricsOnly.counter('c', 1);
    metricsOnly.event('e');
    expect(metricsOnly.spans).toHaveLength(0);
    expect(metricsOnly.points).toHaveLength(1);
    expect(metricsOnly.events).toHaveLength(0);

    const tracesOnly = new RecordingTelemetry({ mode: 'traces' });
    tracesOnly.counter('c', 1);
    tracesOnly.event('e');
    const span = tracesOnly.startSpan('s');
    span.end();
    expect(tracesOnly.spans).toHaveLength(1);
    expect(tracesOnly.points).toHaveLength(0);
    expect(tracesOnly.events).toHaveLength(0);

    const logsOnly = new RecordingTelemetry({ mode: 'logs' });
    logsOnly.counter('c', 1);
    logsOnly.event('e');
    logsOnly.startSpan('s');
    expect(logsOnly.points).toHaveLength(0);
    expect(logsOnly.events).toHaveLength(1);
    expect(logsOnly.spans).toHaveLength(0);

    const off = new RecordingTelemetry({ mode: 'off' });
    expect(off.enabled).toBe(false);
    off.counter('c', 1);
    off.event('e');
    expect(off.points).toHaveLength(0);
    expect(off.events).toHaveLength(0);
  });

  it('records validation outcomes as bounded metrics and events', () => {
    const telemetry = new RecordingTelemetry({
      attributes: { 'tenant.id': 'acme' },
      metricDimensions: ['tenant.id'],
    });
    telemetry.validation({
      feature: 'review.lane',
      stage: 'parse',
      validator: 'json',
      outcome: 'rejected',
      reason: 'invalid-json',
    });
    telemetry.validation({
      feature: 'review.lane',
      stage: 'parse',
      validator: 'json',
      outcome: 'repaired',
      count: 3,
    });
    telemetry.validation({
      feature: 'review.lane',
      stage: 'field',
      validator: 'finding-fields',
      outcome: 'accepted',
    });

    const failures = telemetry.points.filter(
      (p) => p.name === 'code_analyzer.llm.validation.failures',
    );
    expect(failures).toHaveLength(1);
    expect(failures[0]).toMatchObject({
      kind: 'counter',
      value: 1,
      attributes: {
        feature: 'review.lane',
        stage: 'parse',
        validator: 'json',
        outcome: 'rejected',
        reason: 'invalid-json',
        'tenant.id': 'acme',
      },
    });
    const repairs = telemetry.points.filter(
      (p) => p.name === 'code_analyzer.llm.validation.repairs',
    );
    expect(repairs).toHaveLength(1);
    expect(repairs[0]!.value).toBe(3);
    expect('reason' in repairs[0]!.attributes).toBe(false);
    expect(telemetry.points.filter((p) => p.name.endsWith('validation.failures'))).toHaveLength(1);
    expect(telemetry.events.map((e) => [e.name, e.level])).toEqual([
      ['llm.validation.failed', 'warn'],
      ['llm.validation.repaired', 'warn'],
    ]);
  });

  it('merges child scopes in precedence order without mutating the parent', () => {
    const parent = new RecordingTelemetry({
      attributes: { 'tenant.id': 'parent', env: 'prod' },
      metricDimensions: ['tenant.id', 'env'],
    });
    const child = parent.child({ 'tenant.id': 'child', 'repo.name': 'code-analyzer' });
    const grandchild = child.child({ 'repo.name': 'override', Bad: 'drop' });
    expect(child.attributes).toEqual({
      'tenant.id': 'child',
      env: 'prod',
      'repo.name': 'code-analyzer',
    });
    expect(grandchild.attributes['repo.name']).toBe('override');
    expect(parent.attributes['tenant.id']).toBe('parent');

    child.counter('c', 1);
    const point = parent.points[0]!;
    expect(point.attributes).toEqual({ 'tenant.id': 'child', env: 'prod' });
    const span = grandchild.startSpan('s');
    span.end();
    expect(parent.spans[0]!.attributes['repo.name']).toBe('override');
  });

  it('continues the same trace when given a valid traceparent', () => {
    const telemetry = new RecordingTelemetry();
    const span = telemetry.startSpan('server.child', { parent: VALID_TRACE });
    span.end();
    const recorded = telemetry.spans[0]!;
    expect(recorded.traceId).toBe('4bf92f3577b34da6a3ce929d0e0e4736');
    expect(recorded.parentSpanId).toBe('00f067aa0ba902b7');
    expect(recorded.spanId).not.toBe('00f067aa0ba902b7');

    const malformed = telemetry.startSpan('server.other', { parent: 'nonsense' });
    malformed.end();
    const other = telemetry.spans[1]!;
    expect(other.traceId).toMatch(/^[0-9a-f]{32}$/);
    expect(other.parentSpanId).toBeUndefined();
  });

  it('drops overflow attributes on a live span and counts them', () => {
    const telemetry = new RecordingTelemetry();
    const span = telemetry.startSpan('wide');
    for (let i = 0; i < MAX_SPAN_ATTRIBUTES + 2; i++) {
      span.setAttribute(`k${i}`, i);
    }
    span.setAttribute('k0', 'updated');
    span.setAttribute('INVALID', 'x');
    span.setAttributes({ extra: 'over' });
    span.end();
    span.setAttributes({ afterEnd: 'ignored' });
    expect(Object.keys(telemetry.spans[0]!.attributes)).toHaveLength(MAX_SPAN_ATTRIBUTES);
    expect(telemetry.spans[0]!.attributes['k0']).toBe('updated');
    expect(telemetry.diagnostics().droppedAttributes).toBe(4);
  });

  it('ignores invalid values and cap overflow passed through setAttributes', () => {
    const telemetry = new RecordingTelemetry();
    const span = telemetry.startSpan('batch');
    span.setAttributes({
      ok: 'yes',
      INVALID: 'dropped',
      badValue: null as unknown as string,
      'gen_ai.input.messages': 'content dropped by default',
    });
    const many: Record<string, number> = {};
    for (let i = 0; i < MAX_SPAN_ATTRIBUTES + 1; i++) many[`m${i}`] = i;
    span.setAttributes(many);
    span.end();
    expect(telemetry.spans[0]!.attributes['ok']).toBe('yes');
    expect(Object.keys(telemetry.spans[0]!.attributes)).toHaveLength(MAX_SPAN_ATTRIBUTES);
    expect(telemetry.diagnostics().droppedAttributes).toBe(5);
  });

  it('counts overflow metric attributes from allowlisted host dimensions', () => {
    const allowlist = Array.from({ length: MAX_METRIC_ATTRIBUTES + 2 }, (_, i) => `dim${i}`);
    const attributes = Object.fromEntries(allowlist.map((key) => [key, 'host-value']));
    const telemetry = new RecordingTelemetry({ attributes, metricDimensions: allowlist });
    telemetry.counter('c', 1, { call: 'site' });
    const point = telemetry.points[0]!;
    const keys = Object.keys(point.attributes);
    expect(keys).toHaveLength(MAX_METRIC_ATTRIBUTES);
    expect(point.attributes['call']).toBe('site');
    expect(telemetry.diagnostics().droppedAttributes).toBe(3);
  });

  it('ignores malformed metric-dimension allowlist entries', () => {
    const telemetry = new RecordingTelemetry({
      attributes: { 'tenant.id': 'acme', env: 'prod' },
      metricDimensions: ['tenant.id', 'Bad Key', 7] as unknown as string[],
    });
    telemetry.counter('c', 1);
    expect(telemetry.points[0]!.attributes).toEqual({ 'tenant.id': 'acme' });
  });

  it('truncates oversized allowlisted host dimensions on metrics', () => {
    const telemetry = new RecordingTelemetry({
      attributes: { 'tenant.id': 't'.repeat(400) },
      metricDimensions: ['tenant.id'],
    });
    telemetry.counter('c', 1);
    expect((telemetry.points[0]!.attributes['tenant.id'] as string).length).toBe(
      MAX_METRIC_VALUE_LENGTH,
    );
    expect(telemetry.diagnostics().truncatedValues).toBeGreaterThanOrEqual(1);
  });

  it('applies host defaults under child and call-site layers with the span cap', () => {
    const host: Record<string, string> = {};
    for (let i = 0; i < MAX_SPAN_ATTRIBUTES; i++) host[`h${i}`] = 'v';
    const telemetry = new RecordingTelemetry({ attributes: host });
    const span = telemetry.startSpan('s', { attributes: { call: 'one' } });
    span.end();
    const keys = Object.keys(telemetry.spans[0]!.attributes);
    expect(keys).toHaveLength(MAX_SPAN_ATTRIBUTES);
    expect(keys[0]).toBe('call');
    expect(telemetry.diagnostics().droppedAttributes).toBe(1);
  });

  it('exposes content capture only when asked and redacts before truncation', () => {
    const off = new RecordingTelemetry();
    expect(off.capturesContent).toBe(false);
    const span = off.startSpan('llm.complete', {
      attributes: { 'gen_ai.input.messages': 'prompt' },
    });
    span.end();
    expect(off.spans[0]!.attributes).toEqual({});

    const on = new RecordingTelemetry({
      captureContent: true,
      redact: (text) => text.replace('key', '***'),
    });
    expect(on.capturesContent).toBe(true);
    const captured = on.startSpan('llm.complete', {
      attributes: { 'gen_ai.input.messages': 'api key here' },
    });
    captured.setAttribute('gen_ai.output.messages', 'out'.repeat(MAX_CONTENT_LENGTH));
    captured.addEvent('e', { 'gen_ai.input.messages': 'event key' });
    captured.end();
    expect(on.spans[0]!.attributes['gen_ai.input.messages']).toBe('api *** here');
    expect((on.spans[0]!.attributes['gen_ai.output.messages'] as string).length).toBeGreaterThan(
      MAX_CONTENT_LENGTH,
    );
    expect(on.spans[0]!.events[0]!.attributes['gen_ai.input.messages']).toBe('event ***');
    expect(on.diagnostics().truncatedValues).toBe(1);
  });
});

describe('CoreTelemetry with a bare backend', () => {
  function setup(
    backend: TelemetryBackend,
    mode: 'all' | 'metrics' | 'traces' | 'logs' | 'off' = 'all',
  ) {
    const diagnostics = createDiagnostics();
    const telemetry = new CoreTelemetry({
      hostAttributes: {},
      metricDimensions: new Set<string>(),
      flags: signalFlagsFor(mode),
      backend,
      diagnostics,
    });
    return { telemetry, diagnostics };
  }

  it('falls back to the no-op span when the backend has no span factory or throws', () => {
    const { telemetry } = setup({ metric: () => undefined });
    expect(telemetry.startSpan('s')).toBe(NOOP_SPAN);

    const diagnostics = createDiagnostics();
    const throwing = new CoreTelemetry({
      hostAttributes: {},
      metricDimensions: new Set<string>(),
      flags: signalFlagsFor('all'),
      backend: {
        startSpan: () => {
          throw new Error('sdk exploded');
        },
      },
      diagnostics,
    });
    expect(throwing.startSpan('s')).toBe(NOOP_SPAN);
    expect(diagnostics.sinkErrors).toBe(1);
  });

  it('isolates backend errors from metrics, events, spans and flush', async () => {
    const diagnostics = createDiagnostics();
    const throwing = new CoreTelemetry({
      hostAttributes: {},
      metricDimensions: new Set<string>(),
      flags: signalFlagsFor('all'),
      backend: {
        startSpan: (init) => {
          const span: TelemetrySpan = {
            traceId: init.traceId,
            spanId: init.spanId,
            setAttribute: () => {
              throw new Error('set');
            },
            setAttributes: () => undefined,
            addEvent: () => {
              throw new Error('event');
            },
            recordError: () => {
              throw new Error('record');
            },
            setStatus: () => {
              throw new Error('status');
            },
            end: () => {
              throw new Error('end');
            },
          };
          return span;
        },
        metric: () => {
          throw new Error('metric');
        },
        event: () => {
          throw new Error('event');
        },
        flush: async () => {
          await Promise.resolve();
          throw new Error('flush');
        },
      },
      diagnostics,
    });

    const span = throwing.startSpan('s');
    expect(span.traceId).not.toBe('');
    expect(span.spanId).not.toBe('');
    span.setAttributes({ a: 1 });
    span.setAttribute('b', 2);
    span.addEvent('e', { x: 'y' });
    span.addEvent('bare');
    span.recordError(new Error('x'));
    span.setStatus('error', 'why');
    span.end();
    throwing.counter('c', 1);
    throwing.histogram('h', 1);
    throwing.gauge('g', 1);
    throwing.event('ev');
    await throwing.flush();

    expect(diagnostics.sinkErrors).toBe(11);
    expect(throwing.diagnostics()).toEqual({
      droppedAttributes: 0,
      truncatedValues: 0,
      droppedPoints: 0,
      sinkErrors: 11,
    });
  });

  it('counts points and events that have no backend method', () => {
    const { telemetry, diagnostics } = setup({});
    telemetry.counter('c', 1);
    telemetry.event('e');
    expect(diagnostics.droppedPoints).toBe(2);
    expect(telemetry.diagnostics()).toEqual({
      droppedAttributes: 0,
      truncatedValues: 0,
      droppedPoints: 2,
      sinkErrors: 0,
    });
  });

  it('passes parsed traceparent through to the backend and ignores malformed ones', () => {
    const seen: SpanInit[] = [];
    const backend: TelemetryBackend = {
      startSpan: (init) => {
        seen.push(init);
        return new LiveSpan(init, () => undefined);
      },
    };
    const { telemetry } = setup(backend);
    const parented = telemetry.startSpan('child', { kind: 'server', parent: VALID_TRACE });
    parented.end();
    expect(seen[0]).toMatchObject({
      name: 'child',
      kind: 'server',
      traceId: '4bf92f3577b34da6a3ce929d0e0e4736',
      parentSpanId: '00f067aa0ba902b7',
      parent: {
        traceId: '4bf92f3577b34da6a3ce929d0e0e4736',
        spanId: '00f067aa0ba902b7',
        flags: '01',
      },
    });

    const bare = telemetry.startSpan('root', { parent: 'not-a-traceparent' });
    bare.end();
    expect(seen[1]!.parent).toBeUndefined();
    expect(seen[1]!.parentSpanId).toBeUndefined();
    expect(seen[1]!.kind).toBe('internal');
  });

  it('resolves span attributes with call site over child over host and freezes them', () => {
    const seen: SpanInit[] = [];
    const diagnostics = createDiagnostics();
    const base = new CoreTelemetry({
      hostAttributes: { 'host.only': 'h', shared: 'host' },
      metricDimensions: new Set<string>(),
      flags: signalFlagsFor('traces'),
      backend: {
        startSpan: (init) => {
          seen.push(init);
          return new LiveSpan(init, () => undefined);
        },
      },
      diagnostics,
      childAttributes: { 'child.only': 'c', shared: 'child' },
    });
    const telemetry = base.child({ shared: 'grandchild' });
    const span = telemetry.startSpan('s', { attributes: { call: 'x', shared: 'call' } });
    span.end();
    expect(seen[0]!.attributes).toEqual({
      call: 'x',
      shared: 'call',
      'child.only': 'c',
      'host.only': 'h',
    });
    expect(Object.isFrozen(seen[0]!.attributes)).toBe(true);
    expect(diagnostics.droppedAttributes).toBe(0);
  });

  it('skips backend span work entirely when traces are off', () => {
    const { telemetry } = setup({ metric: () => undefined }, 'metrics');
    expect(telemetry.enabled).toBe(true);
    expect(telemetry.startSpan('s')).toBe(NOOP_SPAN);
  });

  it('honours the off mode as disabled', () => {
    const { telemetry } = setup({}, 'off');
    expect(telemetry.enabled).toBe(false);
  });
});

describe('LiveSpan direct guards', () => {
  it('ignores every mutator after end and reports once', () => {
    const observed: unknown[] = [];
    const span = new LiveSpan(
      { name: 's', traceId: 't', spanId: 'i', kind: 'internal', attributes: {} },
      (recorded) => observed.push(recorded),
      () => 100,
    );
    span.setAttribute('a', 1);
    span.setAttributes({ b: 2 });
    span.addEvent('e');
    span.recordError('oops');
    span.setStatus('ok');
    span.end();
    span.end();
    span.setAttribute('late', 1);
    span.setAttributes({ late: 2 });
    span.addEvent('late');
    span.recordError('late');
    span.setStatus('error', 'late');
    expect(observed).toHaveLength(1);
    const recorded = observed[0] as Record<string, unknown>;
    expect(recorded['durationMs']).toBe(0);
    expect(recorded['status']).toBe('ok');
    expect(recorded['events']).toHaveLength(1);
    expect(recorded['errors']).toEqual(['oops']);
  });
});

describe('createTelemetry factory', () => {
  it('returns the no-op singleton for absent, null or malformed options', () => {
    expect(createTelemetry()).toBe(NOOP_TELEMETRY);
    expect(createTelemetry(null as unknown as Parameters<typeof createTelemetry>[0])).toBe(
      NOOP_TELEMETRY,
    );
    expect(createTelemetry('off' as unknown as Parameters<typeof createTelemetry>[0])).toBe(
      NOOP_TELEMETRY,
    );
    expect(createTelemetry({ mode: 'off' })).toBe(NOOP_TELEMETRY);
    expect(createTelemetry({ enabled: false })).toBe(NOOP_TELEMETRY);
    expect(createTelemetry({ mode: 'bogus' as never })).toBe(NOOP_TELEMETRY);
  });

  it('enables all signals from enabled: true and forwards to the sink', async () => {
    const spans: unknown[] = [];
    const points: unknown[] = [];
    const events: unknown[] = [];
    let flushed = 0;
    const telemetry = createTelemetry({
      enabled: true,
      sink: {
        span: (s) => spans.push(s),
        metric: (p) => points.push(p),
        event: (e) => events.push(e),
        flush: () => {
          flushed += 1;
        },
      },
    });
    expect(telemetry.enabled).toBe(true);
    const span = telemetry.startSpan('s');
    span.end();
    telemetry.counter('c', 1);
    telemetry.event('e');
    await telemetry.flush();
    expect(spans).toHaveLength(1);
    expect(points).toHaveLength(1);
    expect(events).toHaveLength(1);
    expect(flushed).toBe(1);
  });

  it('accepts a mode with a partial sink and counts missing deliveries', () => {
    const telemetry = createTelemetry({ mode: 'all' });
    const span = telemetry.startSpan('s');
    span.end();
    telemetry.counter('c', 1);
    telemetry.event('e');
    expect(telemetry.diagnostics?.().droppedPoints).toBe(2);

    const bare = createTelemetry({ mode: 'metrics', sink: { span: () => undefined } });
    expect(bare.enabled).toBe(true);
    bare.counter('c', 1);
    expect(bare.diagnostics?.().droppedPoints).toBe(1);
  });

  it('isolates a throwing sink and flush from the caller', async () => {
    const telemetry = createTelemetry({
      mode: 'all',
      sink: {
        span: () => {
          throw new Error('span sink');
        },
        metric: () => {
          throw new Error('metric sink');
        },
        event: () => {
          throw new Error('event sink');
        },
        flush: async () => {
          await Promise.resolve();
          throw new Error('flush sink');
        },
      },
    });
    const span = telemetry.startSpan('s');
    span.end();
    telemetry.counter('c', 1);
    telemetry.event('e');
    await telemetry.flush();
    expect(telemetry.diagnostics?.().sinkErrors).toBe(4);
  });

  it('treats a non-object sink as absent', () => {
    const telemetry = createTelemetry({
      mode: 'metrics',
      sink: 'nope' as unknown as Record<string, never>,
    });
    telemetry.counter('c', 1);
    expect(telemetry.diagnostics?.().droppedPoints).toBe(1);
  });
});
