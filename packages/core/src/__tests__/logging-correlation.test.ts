import { describe, it, expect } from 'vitest';

import { createLogger } from '../logging/index.js';

import type { LogEntry, LogTransport } from '../logging/index.js';

function collectingTransport(): { transport: LogTransport; entries: LogEntry[]; lines: string[] } {
  const entries: LogEntry[] = [];
  const lines: string[] = [];
  const transport: LogTransport = {
    write(formatted, entry) {
      lines.push(formatted);
      entries.push(entry);
    },
  };
  return { transport, entries, lines };
}

describe('logger trace correlation and observers', () => {
  it('stamps trace_id and span_id from the trace context on every accepted entry', () => {
    const { transport, entries, lines } = collectingTransport();
    const logger = createLogger('pipeline', {
      format: 'json',
      transports: [transport],
      traceContext: () => ({ traceId: 'trace-1', spanId: 'span-1' }),
    });
    logger.info('phase started', { phase: 'parse' });
    expect(entries[0]).toMatchObject({
      trace_id: 'trace-1',
      span_id: 'span-1',
      component: 'pipeline',
    });
    expect(JSON.parse(lines[0]!)).toMatchObject({
      trace_id: 'trace-1',
      span_id: 'span-1',
    });
  });

  it('adds only the ids the context provides and tolerates an empty context', () => {
    const { transport, entries } = collectingTransport();
    let context: { traceId?: string; spanId?: string } | undefined = { traceId: 'trace-2' };
    const logger = createLogger('pipeline', {
      format: 'json',
      transports: [transport],
      traceContext: () => context,
    });
    logger.warn('first');
    context = { spanId: 'span-3' };
    logger.warn('second');
    context = undefined;
    logger.warn('third');

    expect(entries[0]!.trace_id).toBe('trace-2');
    expect(entries[0]!.span_id).toBeUndefined();
    expect(entries[1]!.span_id).toBe('span-3');
    expect(entries[1]!.trace_id).toBeUndefined();
    expect(entries[2]!.trace_id).toBeUndefined();
    expect(entries[2]!.span_id).toBeUndefined();
  });

  it('does not consult the context for filtered entries', () => {
    const { transport, entries } = collectingTransport();
    let calls = 0;
    const logger = createLogger('pipeline', {
      minLevel: 'error',
      transports: [transport],
      traceContext: () => {
        calls += 1;
        return { traceId: 'trace-4' };
      },
    });
    logger.info('filtered out');
    expect(calls).toBe(0);
    expect(entries).toHaveLength(0);
    logger.error('kept');
    expect(calls).toBe(1);
  });

  it('notifies an observer for every accepted entry and isolates an observer failure', () => {
    const { transport, entries } = collectingTransport();
    const seen: string[] = [];
    const logger = createLogger('pipeline', {
      format: 'json',
      transports: [transport],
      onEntry: (entry) => {
        seen.push(entry.message);
        throw new Error('observer down');
      },
    });
    expect(() => logger.info('one')).not.toThrow();
    logger.error('two', new Error('bad'));
    expect(seen).toEqual(['one', 'two']);
    expect(entries.map((entry) => entry.message)).toEqual(['one', 'two']);
  });

  it('omits correlation fields entirely when no trace context is configured', () => {
    const { transport, entries } = collectingTransport();
    const logger = createLogger('pipeline', { format: 'json', transports: [transport] });
    logger.info('plain');
    expect('trace_id' in entries[0]!).toBe(false);
    expect('span_id' in entries[0]!).toBe(false);
  });
});
