// @code-analyzer/web — Tool Workbench tests
// Story: an operator opens one tab, filters the tool catalog, edits JSON arguments and sees the tool's reply beside
// the history of what was run - no console, no curl, and no eval code in the product.
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import ToolWorkbench, { prettyText, replyText } from '../components/ToolWorkbench';

import type { ToolCallResponse, ToolInfo } from '../api/client';

const { callToolMock, useToolListMock, refetchMock } = vi.hoisted(() => ({
  callToolMock: vi.fn(),
  useToolListMock: vi.fn(),
  refetchMock: vi.fn(),
}));

vi.mock('../api/client', () => ({ callTool: callToolMock }));
vi.mock('../hooks', () => ({ useToolList: () => useToolListMock() }));

const TOOLS: ToolInfo[] = [
  { name: 'search_code', description: 'Search code by pattern', category: 'search' },
  { name: 'trace_call_path', description: 'Trace a call path in the graph', category: 'graph' },
  { name: 'verify_fsm', description: 'Verify a state machine', category: 'formal' },
];

function listState(overrides: Partial<ReturnType<typeof baseList>> = {}) {
  return { ...baseList(), ...overrides };
}

function baseList() {
  const byCategory: Record<string, ToolInfo[]> = {};
  for (const tool of TOOLS) (byCategory[tool.category] ??= []).push(tool);
  return {
    data: TOOLS,
    loading: false,
    error: null as string | null,
    byCategory,
    refetch: refetchMock,
  };
}

const reply = (tool: string, text: string): ToolCallResponse => ({
  tool,
  success: true,
  content: [{ type: 'text', text }],
});

beforeEach(() => {
  vi.clearAllMocks();
  useToolListMock.mockReturnValue(listState());
  callToolMock.mockResolvedValue(reply('search_code', '{"files":["a.ts"]}'));
});

describe('ToolWorkbench', () => {
  it('shows the loading and empty states before any catalog arrives', () => {
    useToolListMock.mockReturnValue(listState({ loading: true, data: [] }));
    const { rerender } = render(<ToolWorkbench />);
    expect(screen.getByText('Loading tools…')).toBeInTheDocument();
    useToolListMock.mockReturnValue(listState({ data: [], byCategory: {} }));
    rerender(<ToolWorkbench />);
    expect(screen.getByText('No tools available')).toBeInTheDocument();
  });

  it('shows a catalog error and retries through the hook', () => {
    useToolListMock.mockReturnValue(listState({ error: 'catalog unreachable', data: [] }));
    render(<ToolWorkbench />);
    expect(screen.getByRole('alert')).toHaveTextContent('catalog unreachable');
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(refetchMock).toHaveBeenCalledTimes(1);
  });

  it('groups tools by category and selects the first visible tool with its schema', () => {
    render(<ToolWorkbench />);
    expect(screen.getByRole('heading', { name: 'search' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'graph' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'formal' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'search_code' })).toBeInTheDocument();
    expect(screen.getByText('category: search')).toBeInTheDocument();
    expect(screen.getByLabelText('Tool arguments (JSON)')).toHaveValue('{}');
    expect(screen.getByRole('button', { name: /^search_code/ })).toHaveClass(
      'tool-workbench__tool--active',
    );
  });

  it('opens the tool a link names and falls back to the first tool for a bare tab', () => {
    const { rerender } = render(<ToolWorkbench initialTool="verify_fsm" />);
    expect(screen.getByRole('heading', { name: 'verify_fsm' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^verify_fsm/ })).toHaveClass(
      'tool-workbench__tool--active',
    );
    expect(screen.getByRole('button', { name: /^search_code/ })).not.toHaveClass(
      'tool-workbench__tool--active',
    );
    rerender(<ToolWorkbench initialTool={null} />);
    expect(screen.getByRole('heading', { name: 'search_code' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^search_code/ })).toHaveClass(
      'tool-workbench__tool--active',
    );
  });

  it('reports the picked tool once and follows a new link, clearing the previous arguments and reply', async () => {
    const onToolSelect = vi.fn();
    const { rerender } = render(<ToolWorkbench onToolSelect={onToolSelect} />);
    fireEvent.click(screen.getByRole('button', { name: 'Run tool' }));
    await waitFor(() => expect(screen.getByTestId('tool-result')).toBeInTheDocument());
    fireEvent.change(screen.getByLabelText('Tool arguments (JSON)'), {
      target: { value: '{"query":"x"}' },
    });
    fireEvent.click(screen.getByRole('button', { name: /trace_call_path/ }));
    expect(onToolSelect).toHaveBeenCalledTimes(1);
    expect(onToolSelect).toHaveBeenCalledWith('trace_call_path');

    fireEvent.change(screen.getByLabelText('Tool arguments (JSON)'), {
      target: { value: '{"n":1}' },
    });
    rerender(<ToolWorkbench initialTool="verify_fsm" onToolSelect={onToolSelect} />);
    expect(screen.getByRole('heading', { name: 'verify_fsm' })).toBeInTheDocument();
    expect(screen.getByLabelText('Tool arguments (JSON)')).toHaveValue('{}');
    expect(screen.queryByTestId('tool-result')).not.toBeInTheDocument();
    expect(onToolSelect).toHaveBeenCalledTimes(1);
  });

  it('switches tools and clears the previous arguments and reply', async () => {
    render(<ToolWorkbench />);
    fireEvent.click(screen.getByRole('button', { name: 'Run tool' }));
    await waitFor(() => expect(screen.getByTestId('tool-result')).toBeInTheDocument());
    const args = screen.getByLabelText('Tool arguments (JSON)');
    fireEvent.change(args, { target: { value: '{"query":"x"}' } });
    fireEvent.click(screen.getByRole('button', { name: /trace_call_path/ }));
    expect(screen.getByRole('heading', { name: 'trace_call_path' })).toBeInTheDocument();
    expect(args).toHaveValue('{}');
    expect(screen.queryByTestId('tool-result')).not.toBeInTheDocument();
  });

  it('reads the catalog filter a link names, reports each change and never runs a tool', () => {
    const onFilterChange = vi.fn();
    const onToolSelect = vi.fn();
    const { rerender } = render(
      <ToolWorkbench
        initialFilter="state"
        onFilterChange={onFilterChange}
        onToolSelect={onToolSelect}
      />,
    );
    const search = screen.getByLabelText('Search tools');
    expect(search).toHaveValue('state');
    expect(screen.getByRole('heading', { name: 'verify_fsm' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'search_code' })).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'trace_call_path' })).not.toBeInTheDocument();
    expect(callToolMock).not.toHaveBeenCalled();
    expect(screen.queryByTestId('tool-result')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Run history')).not.toBeInTheDocument();
    expect(onFilterChange).not.toHaveBeenCalled();

    fireEvent.change(search, { target: { value: 'trace' } });
    expect(onFilterChange).toHaveBeenCalledTimes(1);
    expect(onFilterChange).toHaveBeenCalledWith('trace');
    expect(screen.getByRole('heading', { name: 'trace_call_path' })).toBeInTheDocument();
    expect(callToolMock).not.toHaveBeenCalled();

    rerender(
      <ToolWorkbench
        initialTool={null}
        initialFilter="zzz"
        onFilterChange={onFilterChange}
        onToolSelect={onToolSelect}
      />,
    );
    expect(search).toHaveValue('zzz');
    expect(screen.getByText('No tools match “zzz”')).toBeInTheDocument();
    expect(
      screen.getByText('No tool matches the filter. Clear the search to choose one.'),
    ).toBeInTheDocument();
    expect(callToolMock).not.toHaveBeenCalled();
  });

  it('keeps the filter while a tool is picked and reports the picked tool', () => {
    const onToolSelect = vi.fn();
    render(<ToolWorkbench initialFilter="state" onToolSelect={onToolSelect} />);
    fireEvent.click(screen.getByRole('button', { name: /^verify_fsm/ }));
    expect(onToolSelect).toHaveBeenCalledTimes(1);
    expect(onToolSelect).toHaveBeenCalledWith('verify_fsm');
    expect(screen.getByLabelText('Search tools')).toHaveValue('state');
    expect(screen.getByRole('heading', { name: 'verify_fsm' })).toBeInTheDocument();
  });

  it('filters the catalog by name or description and says when nothing matches', () => {
    render(<ToolWorkbench />);
    const search = screen.getByLabelText('Search tools');
    fireEvent.change(search, { target: { value: 'STATE machine' } });
    expect(screen.queryByRole('heading', { name: 'search' })).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'verify_fsm' })).toBeInTheDocument();

    fireEvent.change(search, { target: { value: 'zzz-nothing' } });
    expect(screen.getByText('No tools match “zzz-nothing”')).toBeInTheDocument();
    expect(
      screen.getByText('No tool matches the filter. Clear the search to choose one.'),
    ).toBeInTheDocument();

    fireEvent.change(search, { target: { value: '  ' } });
    expect(screen.getByRole('heading', { name: 'search_code' })).toBeInTheDocument();
  });

  it('refuses invalid JSON and non-object arguments without calling the tool', async () => {
    render(<ToolWorkbench />);
    const args = screen.getByLabelText('Tool arguments (JSON)');
    const run = screen.getByRole('button', { name: 'Run tool' });

    fireEvent.change(args, { target: { value: '{not json' } });
    fireEvent.click(run);
    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent('Invalid JSON arguments'),
    );

    fireEvent.change(args, { target: { value: '[1,2]' } });
    fireEvent.click(run);
    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent('Arguments must be a JSON object'),
    );

    fireEvent.change(args, { target: { value: 'null' } });
    fireEvent.click(run);
    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent('Arguments must be a JSON object'),
    );
    expect(callToolMock).not.toHaveBeenCalled();
  });

  it('runs a tool with parsed arguments, shows its reply and appends history', async () => {
    render(<ToolWorkbench />);
    fireEvent.change(screen.getByLabelText('Tool arguments (JSON)'), {
      target: { value: '{"query":"parse"}' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Run tool' }));
    await waitFor(() => expect(screen.getByTestId('tool-result')).toBeInTheDocument());
    expect(callToolMock).toHaveBeenCalledWith('search_code', { query: 'parse' });
    expect(screen.getByTestId('tool-result').textContent).toContain('"files"');
    expect(screen.getByText('success')).toBeInTheDocument();
    expect(screen.getByLabelText('Run history')).toHaveTextContent('search_code');
    expect(screen.getByLabelText('Run history')).toHaveTextContent('1 item(s)');
  });

  it('disables the run button while a call is pending and reports failures in place', async () => {
    let settle: (value: ToolCallResponse) => void = () => {};
    callToolMock.mockReturnValueOnce(
      new Promise<ToolCallResponse>((resolve) => {
        settle = resolve;
      }),
    );
    render(<ToolWorkbench />);
    fireEvent.click(screen.getByRole('button', { name: 'Run tool' }));
    expect(screen.getByRole('button', { name: 'Running…' })).toBeDisabled();
    await act(async () => {
      settle({ tool: 'search_code', success: false, content: [] });
    });
    await waitFor(() => expect(screen.getByText('failure')).toBeInTheDocument());
    expect(screen.getByTestId('tool-result')).toHaveTextContent('(no content)');
    expect(screen.getByLabelText('Run history')).toHaveTextContent('tool reported a failure');
  });

  it('records a rejected Error and a rejected non-Error with their messages', async () => {
    render(<ToolWorkbench />);
    callToolMock.mockRejectedValueOnce(new Error('network down'));
    fireEvent.click(screen.getByRole('button', { name: 'Run tool' }));
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('network down'));
    expect(screen.queryByTestId('tool-result')).not.toBeInTheDocument();

    callToolMock.mockRejectedValueOnce('weird failure');
    fireEvent.click(screen.getByRole('button', { name: 'Run tool' }));
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Tool call failed'));
    expect(screen.getByLabelText('Run history')).toHaveTextContent('Tool call failed');
  });

  it('keeps only the five most recent runs and resets the arguments on request', async () => {
    render(<ToolWorkbench />);
    const args = screen.getByLabelText('Tool arguments (JSON)');
    fireEvent.change(args, { target: { value: '{"n":1}' } });
    for (let run = 0; run < 6; run += 1) {
      fireEvent.click(screen.getByRole('button', { name: 'Run tool' }));
      await waitFor(() => expect(callToolMock).toHaveBeenCalledTimes(run + 1));
    }
    await waitFor(() => expect(screen.getAllByRole('listitem')).toHaveLength(5));
    fireEvent.click(screen.getByRole('button', { name: 'Reset arguments' }));
    expect(args).toHaveValue('{}');
  });

  it('opens a linked recipe without running the tool and shows the recipe notice', () => {
    render(
      <ToolWorkbench
        initialTool="search_code"
        initialArgs='{"query":"order"}'
        onArgsChange={vi.fn()}
      />,
    );
    expect(screen.getByLabelText('Tool arguments (JSON)')).toHaveValue('{"query":"order"}');
    expect(
      screen.getByText(
        'Recipe is in the address bar — sharing this link opens the tool and its arguments without running it.',
      ),
    ).toBeInTheDocument();
    expect(screen.queryByTestId('tool-result')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Run history')).not.toBeInTheDocument();
    expect(callToolMock).not.toHaveBeenCalled();
  });

  it('reports every argument edit, drops blank recipes and never echoes its own change back', () => {
    const onArgsChange = vi.fn();
    const { rerender } = render(
      <ToolWorkbench initialTool="search_code" onArgsChange={onArgsChange} />,
    );
    const args = screen.getByLabelText('Tool arguments (JSON)');
    fireEvent.change(args, { target: { value: '{"query":"order"}' } });
    expect(onArgsChange).toHaveBeenLastCalledWith('{"query":"order"}');
    expect(args).toHaveValue('{"query":"order"}');

    // The shell drops a blank recipe; the textarea must not snap back to `{}` mid-edit.
    rerender(
      <ToolWorkbench initialTool="search_code" initialArgs={null} onArgsChange={onArgsChange} />,
    );
    fireEvent.change(args, { target: { value: '   ' } });
    expect(onArgsChange).toHaveBeenLastCalledWith(null);
    expect(args).toHaveValue('   ');
    expect(
      screen.queryByText(
        'Recipe is in the address bar — sharing this link opens the tool and its arguments without running it.',
      ),
    ).not.toBeInTheDocument();
  });

  it('follows a new linked recipe and clears the previous result', async () => {
    const { rerender } = render(
      <ToolWorkbench initialTool="search_code" initialArgs='{"query":"first"}' />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Run tool' }));
    await waitFor(() => expect(screen.getByTestId('tool-result')).toBeInTheDocument());

    rerender(<ToolWorkbench initialTool="search_code" initialArgs='{"query":"second"}' />);
    expect(screen.getByLabelText('Tool arguments (JSON)')).toHaveValue('{"query":"second"}');
    expect(screen.queryByTestId('tool-result')).not.toBeInTheDocument();
  });

  it('clears the recipe when the reader switches tools or resets arguments', () => {
    const onArgsChange = vi.fn();
    const onToolSelect = vi.fn();
    render(
      <ToolWorkbench
        initialTool="search_code"
        initialArgs='{"query":"order"}'
        onToolSelect={onToolSelect}
        onArgsChange={onArgsChange}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: /^trace_call_path/ }));
    expect(onToolSelect).toHaveBeenCalledWith('trace_call_path');
    expect(onArgsChange).not.toHaveBeenCalled();
    expect(screen.getByLabelText('Tool arguments (JSON)')).toHaveValue('{}');

    fireEvent.change(screen.getByLabelText('Tool arguments (JSON)'), {
      target: { value: '{"depth":2}' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Reset arguments' }));
    expect(onArgsChange).toHaveBeenLastCalledWith(null);
    expect(screen.getByLabelText('Tool arguments (JSON)')).toHaveValue('{}');
  });

  it('pretty-prints JSON replies and joins payloads, naming an empty reply', () => {
    expect(prettyText('{"a":1}')).toBe('{\n  "a": 1\n}');
    expect(prettyText('plain text')).toBe('plain text');
    expect(
      replyText({
        tool: 'x',
        success: true,
        content: [
          { type: 'text', text: 'one' },
          { type: 'resource', data: 'two' },
          { type: 'image' },
        ],
      }),
    ).toBe('one\n\ntwo');
    expect(replyText({ tool: 'x', success: true, content: [] })).toBe('(no content)');
  });
});
