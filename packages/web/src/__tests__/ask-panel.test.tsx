// @code-analyzer/web — Ask console tests
// Story: a reader types a question (or picks a sample), chooses whether to generate prose or read the evidence
// alone, and sees the answer, its citations, the blocks behind it, the file ranking and the grounding status -
// then re-asks any recent question from the history.
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import AskPanel, {
  abstainNote,
  abstainSummary,
  askErrorText,
  askReplyText,
  parseAskAnswer,
  SAMPLE_QUESTIONS,
  toAskEvidenceOnly,
  toAskProject,
  toAskWorkspace,
} from '../components/AskPanel';

import type { ProjectInfo, ToolCallResponse } from '../api/client';

const { callToolMock, listProjectsMock } = vi.hoisted(() => ({
  callToolMock: vi.fn(),
  listProjectsMock: vi.fn(),
}));

vi.mock('../api/client', () => ({ callTool: callToolMock, listProjects: listProjectsMock }));

const fullAnswer = {
  question: 'How is the session token parsed?',
  answer: 'The token is parsed in `parseSession` and verified before every protected route.',
  abstained: null,
  citations: [
    { id: 1, filePath: 'src/auth/session.ts', startLine: 42, name: 'parseSession' },
    { id: 2, filePath: 'src/auth/guard.ts', startLine: null, name: 'requireSession' },
  ],
  files: ['src/auth/session.ts', 'src/auth/guard.ts'],
  scope: { projectId: 'api', because: 'the question names the api repository' },
  grounding: { unknownIds: [], uncited: [7], allCitationsResolve: true },
  context: [
    {
      id: 1,
      name: 'parseSession',
      qualifiedName: 'auth.parseSession',
      label: 'function',
      filePath: 'src/auth/session.ts',
      startLine: 42,
      origin: 'lexical',
      reachedBy: 'calls from [requireSession]',
    },
    {
      id: 7,
      name: 'GuardOptions',
      qualifiedName: 'auth.GuardOptions',
      label: 'interface',
      filePath: 'src/auth/guard.ts',
      startLine: null,
      origin: 'semantic',
      reachedBy: null,
    },
  ],
  notes: ['two blocks were reachable through the call graph'],
  rankedPool: Array.from({ length: 7 }, (_, at) => ({
    filePath: `src/auth/file-${String(at)}.ts`,
    score: (7 - at) / 10,
  })),
};

const abstainedAnswer = {
  question: 'what does the payment gateway do?',
  answer: '',
  abstained: 'no-blocks-retrieved',
  citations: [],
  files: [],
  scope: null,
  grounding: { unknownIds: [4, 5], uncited: [], allCitationsResolve: false },
  context: [],
  notes: [],
  rankedPool: [],
};

const evidenceAnswer = {
  question: 'where is the quota counted?',
  answer: '',
  abstained: null,
  citations: [],
  files: [],
  scope: { projectId: 'worker', because: 'it was the only indexed repository' },
  grounding: { unknownIds: [], uncited: [], allCitationsResolve: true },
  context: [],
  notes: [],
  rankedPool: [{ filePath: 'src/quota.ts', score: 0 }],
};

const okReply = (answer: unknown): ToolCallResponse => ({
  tool: 'ask_codebase',
  success: true,
  content: [{ type: 'text', text: JSON.stringify(answer) }],
});

const failedReply = (text: string): ToolCallResponse => ({
  tool: 'ask_codebase',
  success: false,
  isError: true,
  content: [{ type: 'text', text }],
});

const answerOf = (name: string): HTMLElement => screen.getByRole('region', { name });

const project = (id: string): ProjectInfo => ({
  id,
  name: id,
  path: `/repos/${id}`,
  status: 'ready',
});

beforeEach(() => {
  vi.clearAllMocks();
  callToolMock.mockResolvedValue(okReply(fullAnswer));
  listProjectsMock.mockResolvedValue([]);
});

describe('AskPanel helpers', () => {
  it('joins the reply text payloads and names an empty reply', () => {
    expect(askReplyText(okReply(fullAnswer))).toContain('"answer"');
    expect(
      askReplyText({
        tool: 'ask_codebase',
        success: true,
        content: [{ type: 'resource', data: 'raw' }],
      }),
    ).toBe('raw');
    expect(askReplyText({ tool: 'ask_codebase', success: true, content: [] })).toBe('(no content)');
    expect(
      askReplyText({ tool: 'ask_codebase', success: true, content: [{ type: 'image' }] }),
    ).toBe('(no content)');
  });

  it('parses only the ask_codebase answer shape and refuses anything else', () => {
    expect(parseAskAnswer(JSON.stringify(fullAnswer))).toEqual(fullAnswer);
    expect(() => parseAskAnswer('null')).toThrow(/not the ask_codebase answer shape/);
    expect(() => parseAskAnswer('[]')).toThrow(/not the ask_codebase answer shape/);
    expect(() => parseAskAnswer('{"answer":5}')).toThrow(/not the ask_codebase answer shape/);
    expect(() => parseAskAnswer('not json')).toThrow(SyntaxError);
  });

  it('reads the error field of a failed reply or falls back to its text', () => {
    expect(askErrorText(failedReply('{"error":"question is required"}'))).toBe(
      'question is required',
    );
    expect(askErrorText(failedReply('{"code":5}'))).toBe('{"code":5}');
    expect(askErrorText(failedReply('[]'))).toBe('[]');
    expect(askErrorText(failedReply('null'))).toBe('null');
    expect(askErrorText(failedReply('plain failure'))).toBe('plain failure');
    expect(askErrorText(failedReply('{"error":""}'))).toBe('{"error":""}');
  });

  it('turns an abstain token into a sentence a reader can act on', () => {
    expect(abstainNote('no-provider')).toContain('No answer model is configured');
    expect(abstainNote('no-blocks-retrieved')).toBe(
      'Nothing in the indexed code matched this question.',
    );
    expect(abstainNote('some-new-token')).toBe('some-new-token');
    expect(abstainSummary('no-provider')).toBe('evidence only: no answer model');
    expect(abstainSummary('no-blocks-retrieved')).toBe('abstained: nothing matched');
    expect(abstainSummary('some-new-token')).toBe('abstained: some-new-token');
  });

  it('reads the two switches from a link: only scope=workspace and evidence=1 turn them on', () => {
    expect(toAskWorkspace('workspace')).toBe(true);
    expect(toAskWorkspace('WORKSPACE')).toBe(false);
    expect(toAskWorkspace('')).toBe(false);
    expect(toAskWorkspace(null)).toBe(false);
    expect(toAskWorkspace(undefined)).toBe(false);
    expect(toAskEvidenceOnly('1')).toBe(true);
    expect(toAskEvidenceOnly('true')).toBe(false);
    expect(toAskEvidenceOnly('')).toBe(false);
    expect(toAskEvidenceOnly(null)).toBe(false);
    expect(toAskEvidenceOnly(undefined)).toBe(false);
  });

  it('reads the pinned repository from a link and treats a blank value as none', () => {
    expect(toAskProject('landing')).toBe('landing');
    expect(toAskProject('  ')).toBeNull();
    expect(toAskProject('')).toBeNull();
    expect(toAskProject(null)).toBeNull();
    expect(toAskProject(undefined)).toBeNull();
  });
});

describe('AskPanel', () => {
  it('keeps Ask disabled until a question is typed and fills the question from a sample chip', () => {
    render(<AskPanel />);
    const askButton = screen.getByRole('button', { name: 'Ask' });
    expect(askButton).toBeDisabled();
    expect(SAMPLE_QUESTIONS).toHaveLength(3);
    fireEvent.click(screen.getByRole('button', { name: SAMPLE_QUESTIONS[0]! }));
    expect(screen.getByLabelText('Question')).toHaveValue(SAMPLE_QUESTIONS[0]);
    expect(askButton).toBeEnabled();
  });

  it('sends the question, then the two switches, and shows Asking… while the call is pending', async () => {
    let resolve: (value: ToolCallResponse) => void = () => {};
    callToolMock.mockImplementationOnce(
      () =>
        new Promise((settle) => {
          resolve = settle;
        }),
    );
    render(<AskPanel />);
    fireEvent.change(screen.getByLabelText('Question'), {
      target: { value: '  where is the token?  ' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Ask' }));
    expect(screen.getByRole('button', { name: 'Asking…' })).toBeDisabled();
    expect(callToolMock).toHaveBeenCalledWith('ask_codebase', { question: 'where is the token?' });
    await act(async () => {
      resolve(okReply(fullAnswer));
    });
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Ask' })).toBeEnabled();
    });

    fireEvent.click(screen.getByLabelText('Evidence only'));
    fireEvent.click(screen.getByLabelText('Search every repository'));
    callToolMock.mockResolvedValueOnce(okReply(evidenceAnswer));
    fireEvent.click(screen.getByRole('button', { name: 'Ask' }));
    await waitFor(() => {
      expect(callToolMock).toHaveBeenLastCalledWith('ask_codebase', {
        question: 'where is the token?',
        generate: false,
        scope: 'workspace',
      });
    });
  });

  it('draws the prose, scope, grounding, citations, blocks, ranking and notes of a full answer', async () => {
    render(<AskPanel />);
    fireEvent.change(screen.getByLabelText('Question'), {
      target: { value: 'how is the token parsed?' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Ask' }));
    await waitFor(() => {
      expect(screen.getByText('Ask the codebase')).toBeInTheDocument();
      expect(answerOf('Answer')).toBeInTheDocument();
    });
    const region = answerOf('Answer');
    expect(region).toHaveTextContent('scope: api');
    expect(region).toHaveTextContent('because the question names the api repository');
    expect(region).toHaveTextContent('every citation resolves');
    expect(region).toHaveTextContent('1 uncited block(s)');
    expect(region).toHaveTextContent('The token is parsed in `parseSession`');
    expect(region).toHaveTextContent('Citations (2)');
    expect(region).toHaveTextContent('src/auth/session.ts');
    expect(region).toHaveTextContent(':42');
    expect(region).toHaveTextContent('requireSession');
    expect(region).toHaveTextContent('Evidence blocks (2)');
    expect(region).toHaveTextContent('calls from [requireSession]');
    expect(region).toHaveTextContent('src/auth/guard.ts');
    expect(region).toHaveTextContent('Why these files');
    // Seven ranked entries, six drawn, with the score on the bar's own scale.
    expect(screen.getByText('src/auth/file-0.ts')).toBeInTheDocument();
    expect(screen.queryByText('src/auth/file-6.ts')).not.toBeInTheDocument();
    expect(region).toHaveTextContent('0.700');
    expect(screen.getByLabelText('Notes')).toHaveTextContent(
      'two blocks were reachable through the call graph',
    );
    const history = screen.getByLabelText('Question history');
    expect(history).toHaveTextContent('✓');
    expect(history).toHaveTextContent('how is the token parsed?');
    expect(history).toHaveTextContent('2 citation(s) over 2 file(s)');
    // A citation is a door; a panel mounted without a shell keeps working when it has nowhere to go.
    fireEvent.click(screen.getByRole('button', { name: 'Search for parseSession' }));
    expect(answerOf('Answer')).toBeInTheDocument();
  });

  it('flags a citation that does not resolve and names how many ids are unknown', async () => {
    callToolMock.mockResolvedValue(
      okReply({
        ...fullAnswer,
        grounding: { unknownIds: [9, 11], uncited: [], allCitationsResolve: false },
      }),
    );
    render(<AskPanel />);
    fireEvent.change(screen.getByLabelText('Question'), {
      target: { value: 'which guard checks the token?' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Ask' }));
    await waitFor(() => {
      expect(answerOf('Answer')).toBeInTheDocument();
    });
    const region = answerOf('Answer');
    expect(region).toHaveTextContent('2 unknown citation id(s)');
    expect(region.querySelector('.ask-panel__grounding')).toHaveClass('is-warn');
  });

  it('shows an abstained answer with its reason and no citations yet', async () => {
    callToolMock.mockResolvedValue(okReply(abstainedAnswer));
    render(<AskPanel />);
    fireEvent.change(screen.getByLabelText('Question'), {
      target: { value: abstainedAnswer.question },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Ask' }));
    await waitFor(() => {
      expect(answerOf('Answer')).toBeInTheDocument();
    });
    const region = answerOf('Answer');
    expect(region).toHaveTextContent('scope: whole workspace');
    expect(region).toHaveTextContent('no citations yet');
    expect(region).toHaveTextContent('Nothing in the indexed code matched this question.');
    expect(region).not.toHaveTextContent('Evidence only');
    expect(region).not.toHaveTextContent('Citations (');
    expect(screen.getByLabelText('Question history')).toHaveTextContent(
      'abstained: nothing matched',
    );
  });

  it('shows the evidence-only notice and a zero-score ranking without dividing by zero', async () => {
    callToolMock.mockResolvedValue(okReply(evidenceAnswer));
    render(<AskPanel />);
    fireEvent.change(screen.getByLabelText('Question'), {
      target: { value: evidenceAnswer.question },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Ask' }));
    await waitFor(() => {
      expect(answerOf('Answer')).toBeInTheDocument();
    });
    const region = answerOf('Answer');
    expect(region).toHaveTextContent('scope: worker');
    expect(region).toHaveTextContent('Evidence only: no prose was generated');
    expect(region).toHaveTextContent('src/quota.ts');
    expect(region).toHaveTextContent('0.000');
    expect(region).not.toHaveTextContent('Notes');
  });

  it('reports a tool failure in the tool’s own words and lets the history re-ask it', async () => {
    callToolMock.mockResolvedValueOnce(failedReply('{"error":"invoice unpaid"}'));
    callToolMock.mockResolvedValueOnce(okReply(evidenceAnswer));
    render(<AskPanel />);
    fireEvent.change(screen.getByLabelText('Question'), {
      target: { value: 'why is the invoice unpaid?' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Ask' }));
    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent('invoice unpaid');
    });
    expect(screen.queryByRole('region', { name: 'Answer' })).not.toBeInTheDocument();
    const history = screen.getByLabelText('Question history');
    expect(history).toHaveTextContent('✗');
    expect(history.firstElementChild).toHaveClass('is-fail');
    fireEvent.change(screen.getByLabelText('Question'), { target: { value: 'something else' } });
    fireEvent.click(screen.getByRole('button', { name: 'why is the invoice unpaid?' }));
    expect(screen.getByLabelText('Question')).toHaveValue('why is the invoice unpaid?');
    fireEvent.click(screen.getByRole('button', { name: 'Ask' }));
    await waitFor(() => {
      expect(answerOf('Answer')).toBeInTheDocument();
    });
  });

  it('reports a failure that is not JSON, a reply that is not an answer, and a rejected call', async () => {
    render(<AskPanel />);
    fireEvent.change(screen.getByLabelText('Question'), { target: { value: 'first' } });
    callToolMock.mockResolvedValueOnce(failedReply('plain failure'));
    fireEvent.click(screen.getByRole('button', { name: 'Ask' }));
    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent('plain failure');
    });

    callToolMock.mockResolvedValueOnce({
      tool: 'ask_codebase',
      success: true,
      content: [{ type: 'text', text: 'not json' }],
    });
    fireEvent.change(screen.getByLabelText('Question'), { target: { value: 'second' } });
    fireEvent.click(screen.getByRole('button', { name: 'Ask' }));
    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(/JSON/);
    });

    callToolMock.mockRejectedValueOnce(new Error('network down'));
    fireEvent.change(screen.getByLabelText('Question'), { target: { value: 'third' } });
    fireEvent.click(screen.getByRole('button', { name: 'Ask' }));
    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent('network down');
    });

    callToolMock.mockRejectedValueOnce('raw failure');
    fireEvent.change(screen.getByLabelText('Question'), { target: { value: 'fourth' } });
    fireEvent.click(screen.getByRole('button', { name: 'Ask' }));
    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent('The question failed');
    });
    expect(screen.getByLabelText('Question history').children).toHaveLength(4);
  });

  it('takes its two switches from a link and reports the question or a switch as it changes', () => {
    const onParamsChange = vi.fn();
    const { rerender } = render(
      <AskPanel initialWorkspace initialEvidenceOnly onParamsChange={onParamsChange} />,
    );
    expect(screen.getByLabelText('Search every repository')).toBeChecked();
    expect(screen.getByLabelText('Evidence only')).toBeChecked();

    fireEvent.change(screen.getByLabelText('Question'), {
      target: { value: 'where is the token?' },
    });
    expect(onParamsChange).toHaveBeenLastCalledWith({
      question: 'where is the token?',
      workspace: true,
      evidenceOnly: true,
      project: null,
    });

    fireEvent.click(screen.getByLabelText('Search every repository'));
    expect(onParamsChange).toHaveBeenLastCalledWith({
      question: 'where is the token?',
      workspace: false,
      evidenceOnly: true,
      project: null,
    });

    fireEvent.click(screen.getByLabelText('Evidence only'));
    expect(onParamsChange).toHaveBeenLastCalledWith({
      question: 'where is the token?',
      workspace: false,
      evidenceOnly: false,
      project: null,
    });

    fireEvent.click(screen.getByRole('button', { name: SAMPLE_QUESTIONS[0]! }));
    expect(onParamsChange).toHaveBeenLastCalledWith({
      question: SAMPLE_QUESTIONS[0],
      workspace: false,
      evidenceOnly: false,
      project: null,
    });

    rerender(<AskPanel initialWorkspace={false} initialEvidenceOnly={false} />);
    expect(screen.getByLabelText('Search every repository')).not.toBeChecked();
    expect(screen.getByLabelText('Evidence only')).not.toBeChecked();
    // A second link arrives with both switches on: the panel follows the new link.
    rerender(
      <AskPanel initialWorkspace initialEvidenceOnly={false} onParamsChange={onParamsChange} />,
    );
    expect(screen.getByLabelText('Search every repository')).toBeChecked();
    expect(screen.getByLabelText('Evidence only')).not.toBeChecked();
    rerender(
      <AskPanel initialWorkspace={false} initialEvidenceOnly onParamsChange={onParamsChange} />,
    );
    expect(screen.getByLabelText('Evidence only')).toBeChecked();
  });

  it('turns each citation name into a door to Search and reports the symbol', async () => {
    const onOpenCitation = vi.fn();
    render(<AskPanel onOpenCitation={onOpenCitation} />);
    fireEvent.change(screen.getByLabelText('Question'), {
      target: { value: 'how is the token parsed?' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Ask' }));
    await waitFor(() => {
      expect(answerOf('Answer')).toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole('button', { name: 'Search for parseSession' }));
    expect(onOpenCitation).toHaveBeenCalledTimes(1);
    expect(onOpenCitation).toHaveBeenCalledWith('parseSession');
    fireEvent.click(screen.getByRole('button', { name: 'Search for requireSession' }));
    expect(onOpenCitation).toHaveBeenLastCalledWith('requireSession');
  });

  it('lists the repositories the server indexes and pinning one reports it and turns the workspace switch off', async () => {
    listProjectsMock.mockResolvedValue([project('landing'), project('shop')]);
    const onParamsChange = vi.fn();
    render(<AskPanel initialWorkspace onParamsChange={onParamsChange} />);
    expect(screen.getByLabelText('Search every repository')).toBeChecked();
    await waitFor(() => {
      expect(screen.getAllByRole('option')).toHaveLength(3);
    });
    const select = screen.getByLabelText('Repository');
    expect(select).toHaveValue('');

    fireEvent.change(select, { target: { value: 'landing' } });
    expect(select).toHaveValue('landing');
    expect(screen.getByLabelText('Search every repository')).toBeDisabled();
    expect(screen.getByLabelText('Search every repository')).not.toBeChecked();
    expect(onParamsChange).toHaveBeenLastCalledWith({
      question: '',
      workspace: false,
      evidenceOnly: false,
      project: 'landing',
    });

    // Pinning with the workspace switch already off reports the same narrowed view.
    fireEvent.change(select, { target: { value: 'shop' } });
    expect(onParamsChange).toHaveBeenLastCalledWith({
      question: '',
      workspace: false,
      evidenceOnly: false,
      project: 'shop',
    });

    fireEvent.change(select, { target: { value: '' } });
    expect(select).toHaveValue('');
    expect(screen.getByLabelText('Search every repository')).toBeEnabled();
    expect(onParamsChange).toHaveBeenLastCalledWith({
      question: '',
      workspace: false,
      evidenceOnly: false,
      project: null,
    });
  });

  it('takes the pinned repository from a link, follows a second link, and names one the list does not hold', async () => {
    listProjectsMock.mockResolvedValue([project('landing')]);
    const onParamsChange = vi.fn();
    const { rerender } = render(
      <AskPanel initialProject="ghost" onParamsChange={onParamsChange} />,
    );
    await waitFor(() => {
      expect(screen.getByRole('option', { name: 'landing' })).toBeInTheDocument();
    });
    expect(screen.getByLabelText('Repository')).toHaveValue('ghost');
    expect(screen.getAllByRole('option').map((option) => option.textContent)).toEqual([
      'All indexed repositories',
      'ghost',
      'landing',
    ]);
    expect(document.querySelector('.ask-panel__project-note')?.textContent).toContain(
      'No indexed repository named',
    );

    fireEvent.click(screen.getByRole('button', { name: 'Clear repository' }));
    expect(screen.getByLabelText('Repository')).toHaveValue('');
    expect(document.querySelector('.ask-panel__project-note')).toBeNull();
    expect(onParamsChange).toHaveBeenLastCalledWith({
      question: '',
      workspace: false,
      evidenceOnly: false,
      project: null,
    });

    rerender(<AskPanel initialProject="landing" onParamsChange={onParamsChange} />);
    expect(screen.getByLabelText('Repository')).toHaveValue('landing');
    expect(document.querySelector('.ask-panel__project-note')).toBeNull();
    rerender(<AskPanel initialProject={null} onParamsChange={onParamsChange} />);
    expect(screen.getByLabelText('Repository')).toHaveValue('');
  });

  it('asks the pinned repository and turns the answer scope into a door to the Graph', async () => {
    const onOpenProject = vi.fn();
    render(<AskPanel initialProject="landing" onOpenProject={onOpenProject} />);
    fireEvent.change(screen.getByLabelText('Question'), {
      target: { value: 'where is the token?' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Ask' }));
    await waitFor(() => {
      expect(answerOf('Answer')).toBeInTheDocument();
    });
    expect(callToolMock).toHaveBeenLastCalledWith('ask_codebase', {
      question: 'where is the token?',
      projectId: 'landing',
    });
    fireEvent.click(screen.getByRole('button', { name: 'scope: api' }));
    expect(onOpenProject).toHaveBeenCalledTimes(1);
    expect(onOpenProject).toHaveBeenCalledWith('api');
  });

  it('names a repository list the server refused without blocking the question', async () => {
    listProjectsMock.mockRejectedValue(new Error('offline'));
    render(<AskPanel />);
    await waitFor(() => {
      expect(document.querySelector('.ask-panel__project-note')?.textContent).toContain(
        'could not be read',
      );
    });
    expect(screen.getByLabelText('Repository')).toHaveValue('');
    expect(screen.getAllByRole('option')).toHaveLength(1);
  });
});
