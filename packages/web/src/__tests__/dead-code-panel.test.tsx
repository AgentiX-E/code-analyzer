// @code-analyzer/web — Dead Code panel tests
// Story: a maintainer opens the Dead Code tab, names an indexed project, chooses whether the published API and tests
// count as roots, and reads the unreachable symbols with their reasons beside the API that is public but never
// called from inside the repository.
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import DeadCodePanel, { parseDeadCodeReport } from '../components/DeadCodePanel';

import type { ToolCallResponse } from '../api/client';

const { callToolMock } = vi.hoisted(() => ({ callToolMock: vi.fn() }));

vi.mock('../api/client', () => ({ callTool: callToolMock }));

// The published-record section reads the server's record on mount; these cases are about the live scan, so the
// record answers the unconfigured state and the section stays quiet.
vi.mock('../api/benchmarks', () => ({
  getDeadCodeScorecard: vi.fn(() => new Promise(() => {})),
}));

const reply = (text: string, success = true): ToolCallResponse => ({
  tool: 'find_dead_code',
  success,
  content: [{ type: 'text', text }],
});

const fullReport = [
  '**2 symbols unreachable** — no path from an entry point, a test, a route, a decorator registration or a published name.',
  'Asked of 40 symbols over 120 call edges; 6 roots reach 18 by execution and 4 by publication.',
  '',
  '### Unreachable',
  '- `orphanHelper` — src/util/orphan.ts:12 (function)',
  '  never called from any root',
  '- `legacyFlag` — src/config/legacy.ts:3 (variable)',
  '  only referenced by orphanHelper',
  '',
  '### Not called here, but published',
  'These are the API of this repository: nothing inside it calls them and something outside it may.',
  '- `publicApi` — src/index.ts:8',
  '  exported from the package entry',
  '- `cacheKey` — src/cache/key.ts:1',
  '  exported from the package entry',
].join('\n');

const truncatedReport = [
  '**57 symbols unreachable** — no path from an entry point, a test, a route, a decorator registration or a published name.',
  'Asked of 100 symbols over 200 call edges; 4 roots reach 20 by execution and 10 by publication.',
  '',
  '### Unreachable',
  '- `a` — src/a.ts:1 (function)',
  '  no caller',
  '- … and 56 more',
  '',
  '### Not called here, but published',
  '- `b` — src/b.ts:2',
  '  exported',
  '- … and 9 more',
  '',
  '12 symbols ignored by name, as the caller asked.',
].join('\n');

const quietReport = [
  '**0 symbols unreachable** — no path from an entry point, a test, a route, a decorator registration or a published name.',
].join('\n');

const noEdgesReport = [
  'No use edges in this graph, so the question cannot be answered.',
  '',
  'A dead-code report over a graph without calls or references would name every symbol, which is a statement',
  'about the index rather than about the code. Re-index the project and ask again.',
].join('\n');

const loneReport = [
  '**1 symbol unreachable** — no path from an entry point, a test, a route, a decorator registration or a published name.',
  'Asked of 5 symbols over 6 call edges; 1 roots reach 5 by execution and 0 by publication.',
  '',
  '### Unreachable',
  '- `solo` — src/solo.ts:7',
  '',
  '### Not called here, but published',
  '- … and 3 more',
].join('\n');

beforeEach(() => {
  vi.clearAllMocks();
});

describe('the Dead Code panel', () => {
  it('renders the heading and keeps Scan disabled until a project id is typed', () => {
    render(<DeadCodePanel />);
    expect(screen.getByRole('heading', { name: 'Dead code' })).toBeInTheDocument();
    const button = screen.getByRole('button', { name: 'Scan' });
    expect(button).toBeDisabled();

    const input = screen.getByLabelText('Project ID');
    fireEvent.change(input, { target: { value: '   ' } });
    expect(screen.getByRole('button', { name: 'Scan' })).toBeDisabled();

    fireEvent.change(input, { target: { value: 'api' } });
    expect(screen.getByRole('button', { name: 'Scan' })).toBeEnabled();
  });

  it('sends find_dead_code with the project id and both switches and reads the report', async () => {
    callToolMock.mockResolvedValueOnce(reply(fullReport));
    render(<DeadCodePanel />);

    fireEvent.change(screen.getByLabelText('Project ID'), { target: { value: ' api ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Scan' }));

    await waitFor(() => {
      expect(callToolMock).toHaveBeenCalledWith('find_dead_code', {
        projectId: 'api',
        includePublished: true,
        includeTests: false,
      });
    });

    expect(await screen.findByText('2 unreachable')).toBeInTheDocument();
    expect(screen.getByText('2 published but not called here')).toBeInTheDocument();
    expect(screen.getByText('asked of 40 symbols over 120 call edges')).toBeInTheDocument();
    expect(
      screen.getByText('6 roots reach 18 by execution and 4 by publication.'),
    ).toBeInTheDocument();
    expect(screen.getByText('Unreachable (2)')).toBeInTheDocument();
    expect(screen.getByText('orphanHelper')).toBeInTheDocument();
    expect(screen.getByText('src/util/orphan.ts:12')).toBeInTheDocument();
    expect(screen.getByText('function')).toBeInTheDocument();
    expect(screen.getByText('never called from any root')).toBeInTheDocument();
    expect(screen.getByText('Not called here, but published (2)')).toBeInTheDocument();
    expect(screen.getByText('publicApi')).toBeInTheDocument();
    expect(screen.getAllByText('exported from the package entry')).toHaveLength(2);
  });

  it('sends the switches the reader flipped and hides the published section when published is off', async () => {
    callToolMock.mockResolvedValueOnce(reply(fullReport));
    render(<DeadCodePanel />);

    fireEvent.change(screen.getByLabelText('Project ID'), { target: { value: 'api' } });
    fireEvent.click(screen.getByLabelText('Include published API'));
    fireEvent.click(screen.getByLabelText('Count tests as roots'));
    fireEvent.click(screen.getByRole('button', { name: 'Scan' }));

    await waitFor(() => {
      expect(callToolMock).toHaveBeenCalledWith('find_dead_code', {
        projectId: 'api',
        includePublished: false,
        includeTests: true,
      });
    });

    expect(await screen.findByText('Unreachable (2)')).toBeInTheDocument();
    expect(screen.queryByText(/Not called here, but published/)).not.toBeInTheDocument();
    expect(screen.queryByText('publicApi')).not.toBeInTheDocument();
  });

  it('shows the truncation lines and the ignored-by-name note', async () => {
    callToolMock.mockResolvedValueOnce(reply(truncatedReport));
    render(<DeadCodePanel />);

    fireEvent.change(screen.getByLabelText('Project ID'), { target: { value: 'api' } });
    fireEvent.click(screen.getByRole('button', { name: 'Scan' }));

    expect(await screen.findByText('57 unreachable')).toBeInTheDocument();
    expect(screen.getByText('10 published but not called here')).toBeInTheDocument();
    expect(screen.getByText('… and 56 more not listed')).toBeInTheDocument();
    expect(screen.getByText('… and 9 more not listed')).toBeInTheDocument();
    expect(screen.getByText('12 ignored by name')).toBeInTheDocument();
  });

  it('says so in words when nothing is unreachable and no ask summary was written', async () => {
    callToolMock.mockResolvedValueOnce(reply(quietReport));
    render(<DeadCodePanel />);

    fireEvent.change(screen.getByLabelText('Project ID'), { target: { value: 'api' } });
    fireEvent.click(screen.getByRole('button', { name: 'Scan' }));

    expect(await screen.findByText('0 unreachable')).toBeInTheDocument();
    expect(screen.getByText('No unreachable symbols found.')).toBeInTheDocument();
    expect(screen.queryByText(/Asked of|asked of/)).not.toBeInTheDocument();
    expect(screen.queryByText(/roots reach/)).not.toBeInTheDocument();
  });

  it('explains a graph with no use edges instead of naming every symbol', async () => {
    callToolMock.mockResolvedValueOnce(reply(noEdgesReport));
    render(<DeadCodePanel />);

    fireEvent.change(screen.getByLabelText('Project ID'), { target: { value: 'api' } });
    fireEvent.click(screen.getByRole('button', { name: 'Scan' }));

    expect(await screen.findByRole('status')).toHaveTextContent(
      'This graph has no use edges yet — re-index the project and scan again.',
    );
    expect(screen.queryByRole('region', { name: 'Dead code report' })).not.toBeInTheDocument();
  });

  it('reads a report with a bare item, a published truncation without items and no reasons', async () => {
    callToolMock.mockResolvedValueOnce(reply(loneReport));
    render(<DeadCodePanel />);

    fireEvent.change(screen.getByLabelText('Project ID'), { target: { value: 'api' } });
    fireEvent.click(screen.getByRole('button', { name: 'Scan' }));

    expect(await screen.findByText('1 unreachable')).toBeInTheDocument();
    expect(screen.getByText('3 published but not called here')).toBeInTheDocument();
    expect(screen.getByText('solo')).toBeInTheDocument();
    expect(screen.getByText('Not called here, but published (3)')).toBeInTheDocument();
    expect(screen.getByText('… and 3 more not listed')).toBeInTheDocument();
    expect(screen.queryByText('function')).not.toBeInTheDocument();
  });

  it('shows the error field a failed tool reply carries', async () => {
    callToolMock.mockResolvedValueOnce(
      reply(JSON.stringify({ error: 'No graph found for project "api". Index it first.' }), false),
    );
    render(<DeadCodePanel />);

    fireEvent.change(screen.getByLabelText('Project ID'), { target: { value: 'api' } });
    fireEvent.click(screen.getByRole('button', { name: 'Scan' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'No graph found for project "api". Index it first.',
    );
  });

  it('shows the prose a failed tool reply carries when it wrote no error field', async () => {
    callToolMock.mockResolvedValueOnce(
      reply('No graph found for project "api". Index it first.', false),
    );
    render(<DeadCodePanel />);

    fireEvent.change(screen.getByLabelText('Project ID'), { target: { value: 'api' } });
    fireEvent.click(screen.getByRole('button', { name: 'Scan' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'No graph found for project "api". Index it first.',
    );
  });

  it('reports a thrown request failure and a thrown non-error as an alert', async () => {
    callToolMock.mockRejectedValueOnce(new Error('Network down'));
    render(<DeadCodePanel />);

    fireEvent.change(screen.getByLabelText('Project ID'), { target: { value: 'api' } });
    fireEvent.click(screen.getByRole('button', { name: 'Scan' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Network down');

    callToolMock.mockRejectedValueOnce('boom');
    fireEvent.click(screen.getByRole('button', { name: 'Scan' }));
    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent('The scan failed');
    });
  });

  it('shows Scanning… and disables the button while the scan is in flight', async () => {
    let settle: (response: ToolCallResponse) => void = () => undefined;
    callToolMock.mockReturnValueOnce(
      new Promise<ToolCallResponse>((resolve) => {
        settle = resolve;
      }),
    );
    render(<DeadCodePanel />);

    fireEvent.change(screen.getByLabelText('Project ID'), { target: { value: 'api' } });
    fireEvent.click(screen.getByRole('button', { name: 'Scan' }));

    const busy = await screen.findByRole('button', { name: 'Scanning…' });
    expect(busy).toBeDisabled();

    settle(reply(quietReport));
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Scan' })).toBeEnabled();
    });
    expect(await screen.findByText('No unreachable symbols found.')).toBeInTheDocument();
  });

  it('reports a successful reply that is not a dead-code report as an error', async () => {
    callToolMock.mockResolvedValueOnce({
      tool: 'find_dead_code',
      success: true,
      content: [],
    });
    render(<DeadCodePanel />);

    fireEvent.change(screen.getByLabelText('Project ID'), { target: { value: 'api' } });
    fireEvent.click(screen.getByRole('button', { name: 'Scan' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'the reply is not the find_dead_code report',
    );
  });
});

describe('parseDeadCodeReport', () => {
  it('reads a full report into counts, the ask summary, both sections and reasons', () => {
    expect(parseDeadCodeReport(fullReport)).toEqual({
      reachable: true,
      unreachableCount: 2,
      unreachable: [
        {
          name: 'orphanHelper',
          filePath: 'src/util/orphan.ts',
          line: 12,
          label: 'function',
          because: 'never called from any root',
        },
        {
          name: 'legacyFlag',
          filePath: 'src/config/legacy.ts',
          line: 3,
          label: 'variable',
          because: 'only referenced by orphanHelper',
        },
      ],
      truncatedUnreachable: 0,
      published: [
        {
          name: 'publicApi',
          filePath: 'src/index.ts',
          line: 8,
          label: null,
          because: 'exported from the package entry',
        },
        {
          name: 'cacheKey',
          filePath: 'src/cache/key.ts',
          line: 1,
          label: null,
          because: 'exported from the package entry',
        },
      ],
      truncatedPublished: 0,
      asked: {
        considered: 40,
        callEdges: 120,
        roots: 6,
        byExecution: 18,
        byPublication: 4,
      },
      ignored: 0,
    });
  });

  it('ignores a malformed item and a stray indented line, and reads a non-numeric truncation as zero', () => {
    const text = [
      '**1 symbol unreachable** — x',
      'Asked of 1 symbols over 2 call edges; 0 roots reach 1 by execution and 0 by publication.',
      '',
      '### Unreachable',
      '- not a symbol line',
      '- `badItem` — no-colon',
      '  stray after an invalid item',
      '- `ok` — src/ok.ts:3 (function)',
      '- … and lots more',
    ].join('\n');
    const report = parseDeadCodeReport(text);
    expect(report.unreachableCount).toBe(1);
    expect(report.asked).toEqual({
      considered: 1,
      callEdges: 2,
      roots: 0,
      byExecution: 1,
      byPublication: 0,
    });
    expect(report.unreachable).toEqual([
      { name: 'ok', filePath: 'src/ok.ts', line: 3, label: 'function', because: '' },
    ]);
    expect(report.truncatedUnreachable).toBe(0);
    expect(report.published).toEqual([]);
  });

  it('stops attaching a reason after a blank line and accepts a label-free unreachable item', () => {
    const text = [
      '**1 symbol unreachable** — x',
      '',
      '### Unreachable',
      '- `one` — src/one.ts:1',
      '  first reason',
      '',
      '  stray after blank',
    ].join('\n');
    const report = parseDeadCodeReport(text);
    expect(report.unreachable).toEqual([
      { name: 'one', filePath: 'src/one.ts', line: 1, label: null, because: 'first reason' },
    ]);
    expect(report.asked).toBeNull();
    expect(report.reachable).toBe(true);
  });

  it('recognises the no-use-edges reply and refuses text that is not a report at all', () => {
    const none = parseDeadCodeReport(noEdgesReport);
    expect(none.reachable).toBe(false);
    expect(none.unreachableCount).toBe(0);
    expect(none.asked).toBeNull();
    expect(() => parseDeadCodeReport('hello there')).toThrow(
      /the reply is not the find_dead_code report/,
    );
    expect(() => parseDeadCodeReport('')).toThrow(/the reply is not the find_dead_code report/);
  });
});
