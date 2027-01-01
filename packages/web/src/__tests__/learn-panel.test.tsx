// @code-analyzer/web — the Learn tab: cited tour, quiz, citation chips, diagram steps and the address bar
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../api/client', () => ({
  listProjects: vi.fn(),
}));

vi.mock('../api/tool-call', () => ({
  callToolJson: vi.fn(),
  describeError: (error: unknown) => (error instanceof Error ? error.message : String(error)),
}));

import { listProjects } from '../api/client';
import { callToolJson } from '../api/tool-call';
import LearnPanel, {
  PERSONAS,
  revealDiagramStep,
  toPersona,
  toStep,
  type LearnTourReply,
} from '../components/LearnPanel';

const REPLY: LearnTourReply = {
  tour: {
    id: 'tour:p1:junior',
    projectId: 'p1',
    persona: 'junior',
    graphVersion: '0123456789abcdef',
    steps: [
      {
        order: 1,
        title: 'Function: index',
        goal: 'Start where the program starts.',
        nodeIds: [1, 2],
        facts: [
          { filePath: 'src/index.ts', line: 1, symbol: 'index' },
          { filePath: 'src/orders.ts', line: 5 },
        ],
        whyHere: 'entry point · fan-out 2',
        quiz: {
          question: 'Which file contains `createOrder`?',
          options: ['src/orders.ts', 'src/index.ts'],
          correctIndex: 0,
          because: '`createOrder` starts at line 5 of src/orders.ts',
        },
        estimateSeconds: 60,
      },
      {
        order: 2,
        title: 'Function: createOrder',
        goal: 'Read the order path.',
        nodeIds: [2, 3],
        facts: [{ filePath: 'src/orders.ts', line: 5 }],
        whyHere: 'fan-in 1',
        estimateSeconds: 55,
      },
      {
        order: 3,
        title: 'Function: formatPrice',
        goal: 'Finish at the formatter.',
        nodeIds: [3],
        facts: [{ filePath: 'src/orders.ts', line: 22 }],
        whyHere: 'fan-in 1',
        estimateSeconds: 55,
      },
    ],
  },
  diagram: {
    svg: '<svg data-motion="reveal"><g class="node" data-id="n1"></g><g class="node" data-id="n2"></g><g class="node" data-id="n3"></g></svg>',
    elementStep: { n1: 1, n2: 1, n3: 2 },
    reducedMotion: '@media (prefers-reduced-motion: reduce){*{animation:none!important}}',
  },
  glossary: [
    {
      term: 'formatPrice',
      kind: 'Function',
      definition:
        '`formatPrice` is a function in src/orders.ts:22 with 1 recorded relation (1 in, 0 out), connected to `createOrder`.',
      whereInRepo: [{ filePath: 'src/orders.ts', line: 22, symbol: 'formatPrice' }],
    },
  ],
};

const onParamsChange = vi.fn();
const onOpenCitation = vi.fn();

function renderPanel(
  props: Partial<{
    initialProject: string | null;
    initialPersona: 'junior' | 'lead' | 'pm' | 'agent';
    initialStep: number | null;
  }> = {},
) {
  return render(
    <LearnPanel
      initialProject={props.initialProject ?? null}
      initialPersona={props.initialPersona ?? 'junior'}
      initialStep={props.initialStep ?? null}
      onParamsChange={onParamsChange}
      onOpenCitation={onOpenCitation}
    />,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(listProjects).mockResolvedValue([
    { id: 'p1', name: 'Project One', path: '/p1', status: 'ready' },
    { id: 'p2', name: 'Project Two', path: '/p2', status: 'ready' },
  ]);
  vi.mocked(callToolJson).mockResolvedValue(REPLY);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('helpers', () => {
  it('reads a persona and a step from the address bar, falling back safely', () => {
    expect(toPersona('lead')).toBe('lead');
    expect(toPersona('pm')).toBe('pm');
    expect(toPersona('agent')).toBe('agent');
    expect(toPersona(null)).toBe('junior');
    expect(toPersona('wizard')).toBe('junior');
    expect(PERSONAS).toEqual(['junior', 'lead', 'pm', 'agent']);
    expect(toStep('3')).toBe(3);
    expect(toStep(null)).toBeNull();
    expect(toStep('0')).toBeNull();
    expect(toStep('2.5')).toBeNull();
    expect(toStep('abc')).toBeNull();
  });

  it('reveals the elements a step has reached and hides the rest, tolerating a missing root', () => {
    const root = document.createElement('div');
    root.innerHTML =
      '<svg><g data-id="a"></g><g data-id="b"></g><g data-id="c"></g><g data-id="z"></g><g></g></svg>';
    revealDiagramStep(root, { a: 1, b: 2, c: 2 }, 1);
    const group = (id: string) => root.querySelector<SVGGElement>(`[data-id="${id}"]`)!;
    expect(group('a').style.opacity).toBe('1');
    expect(group('b').style.opacity).toBe('0');
    expect(group('c').style.opacity).toBe('0');
    expect(group('z').style.opacity).toBe('1'); // an element the map does not name is on from the first step
    expect(group('a').style.getPropertyValue('--step')).toBe('1');
    expect(() => revealDiagramStep(null, {}, 1)).not.toThrow();
  });
});

describe('the Learn tab', () => {
  it('plans a tour for the first project and draws step one with its citations and diagram', async () => {
    renderPanel();
    expect(await screen.findByRole('heading', { name: 'Learn this codebase' })).toBeInTheDocument();
    await waitFor(() => {
      expect(callToolJson).toHaveBeenCalledWith('learn_tour', {
        projectId: 'p1',
        persona: 'junior',
        diagram: true,
      });
    });
    expect(screen.getByText(/Function: index/u)).toBeInTheDocument();
    expect(screen.getByText('Start where the program starts.')).toBeInTheDocument();
    expect(screen.getByText('entry point · fan-out 2')).toBeInTheDocument();
    expect(screen.getByText('Step 1 of 3 · about 60s')).toBeInTheDocument();
    expect(screen.getByText('src/index.ts:1')).toBeInTheDocument();
    expect(screen.getByText('src/orders.ts:5')).toBeInTheDocument();
    expect(screen.getByText('The tour drawn step by step — step 1 of 3')).toBeInTheDocument();
    expect(screen.getByText(/3 steps · persona junior · graph 0123456789ab/)).toBeInTheDocument();
  });

  it('moves between steps with Next, Previous and the step buttons, writing each step to the address bar', async () => {
    renderPanel();
    await screen.findByText(/Function: index/u);
    expect(screen.getByRole('button', { name: 'Previous' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(screen.getByText(/Function: createOrder/u)).toBeInTheDocument();
    expect(onParamsChange).toHaveBeenCalledWith({ project: 'p1', persona: 'junior', step: 2 });
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(screen.getByText(/Function: formatPrice/u)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Next' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Previous' }));
    expect(screen.getByText(/Function: createOrder/u)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '1' }));
    expect(screen.getByText(/Function: index/u)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '1' })).toHaveAttribute('aria-current', 'step');
  });

  it('opens a citation chip at the step node in the graph', async () => {
    renderPanel();
    await screen.findByText(/Function: index/u);
    const chips = screen.getAllByRole('button', { name: /src\/orders\.ts:5/u });
    fireEvent.click(chips[0]!);
    expect(onOpenCitation).toHaveBeenCalledWith('p1', 1);
  });

  it('answers the quiz with its evidence and marks the chosen option', async () => {
    renderPanel();
    await screen.findByText(/Function: index/u);
    expect(screen.getByText('Which file contains `createOrder`?')).toBeInTheDocument();
    const wrong = screen.getByRole('button', { name: 'src/index.ts' });
    fireEvent.click(wrong);
    expect(screen.getByRole('status').textContent).toContain('Not quite —');
    expect(wrong).toHaveAttribute('aria-pressed', 'true');
    expect(wrong.className).toContain('wrong');
    const right = screen.getByRole('button', { name: 'src/orders.ts' });
    fireEvent.click(right);
    expect(screen.getByRole('status').textContent).toContain(
      'Correct — `createOrder` starts at line 5',
    );
    expect(right.className).toContain('correct');
  });

  it('reveals the diagram up to the open step', async () => {
    const { container } = renderPanel();
    await screen.findByText(/Function: index/u);
    const node = (id: string) => container.querySelector<SVGGElement>(`[data-id="${id}"]`)!;
    await waitFor(() => {
      expect(node('n3').style.opacity).toBe('0');
    });
    expect(node('n1').style.opacity).toBe('1');
    expect(node('n2').style.opacity).toBe('1');
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    await waitFor(() => {
      expect(node('n3').style.opacity).toBe('1');
    });
  });

  it('changes persona and project, resetting the step and asking again', async () => {
    renderPanel();
    await screen.findByText(/Function: index/u);
    fireEvent.change(screen.getByLabelText('Persona'), { target: { value: 'lead' } });
    expect(onParamsChange).toHaveBeenCalledWith({
      project: 'p1',
      persona: 'lead',
      step: null,
    });
    await waitFor(() => {
      expect(callToolJson).toHaveBeenCalledWith('learn_tour', {
        projectId: 'p1',
        persona: 'lead',
        diagram: true,
      });
    });
    callToolJson.mockClear();
    fireEvent.change(screen.getByLabelText('Project'), { target: { value: 'p2' } });
    expect(onParamsChange).toHaveBeenCalledWith({
      project: 'p2',
      persona: 'lead',
      step: null,
    });
    await waitFor(() => {
      expect(callToolJson).toHaveBeenCalledWith('learn_tour', {
        projectId: 'p2',
        persona: 'lead',
        diagram: true,
      });
    });
  });

  it('opens at the deep-linked step and project, clamped to the tour', async () => {
    renderPanel({ initialProject: 'p2', initialPersona: 'pm', initialStep: 2 });
    await screen.findByText(/Function: createOrder/u);
    expect(callToolJson).toHaveBeenCalledWith('learn_tour', {
      projectId: 'p2',
      persona: 'pm',
      diagram: true,
    });
    expect(screen.getByLabelText('Persona')).toHaveValue('pm');
  });

  it('clamps an out-of-range linked step to the last step and ignores an unknown initial project option', async () => {
    renderPanel({ initialProject: 'ghost', initialStep: 99 });
    await screen.findByText(/Function: formatPrice/u);
    expect(screen.getByLabelText('Project')).toHaveValue('ghost');
  });

  it('shows a tour without a diagram when the reply carries none', async () => {
    vi.mocked(callToolJson).mockResolvedValue({ tour: REPLY.tour });
    renderPanel();
    await screen.findByText(/Function: index/u);
    expect(screen.queryByText(/The tour drawn step by step/u)).not.toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Project glossary' })).not.toBeInTheDocument();
  });

  it('lists the project glossary with its citations under the steps', async () => {
    renderPanel();
    const glossary = await screen.findByRole('region', { name: 'Project glossary' });
    expect(within(glossary).getByText('formatPrice')).toBeInTheDocument();
    expect(within(glossary).getByText('Function')).toBeInTheDocument();
    expect(within(glossary).getByText(/1 recorded relation \(/u)).toBeInTheDocument();
    expect(within(glossary).getByText('src/orders.ts:22')).toBeInTheDocument();
  });

  it('plays the steps automatically and stops at the last one', async () => {
    vi.useFakeTimers();
    renderPanel();
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(screen.getByText(/Function: index/u)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Play' }));
    expect(screen.getByRole('button', { name: 'Pause' })).toBeInTheDocument();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1600);
    });
    expect(screen.getByText(/Function: createOrder/u)).toBeInTheDocument();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1600);
    });
    expect(screen.getByText(/Function: formatPrice/u)).toBeInTheDocument();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3200);
    });
    expect(screen.getByRole('button', { name: 'Play' })).toBeInTheDocument();
  });

  it('jumps straight to the end frame when the reader prefers reduced motion', async () => {
    vi.stubGlobal(
      'matchMedia',
      vi.fn(() => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() })),
    );
    renderPanel();
    await screen.findByText(/Function: index/u);
    fireEvent.click(screen.getByRole('button', { name: 'Play' }));
    await waitFor(() => {
      expect(screen.getByText(/Function: formatPrice/u)).toBeInTheDocument();
    });
    expect(screen.getByRole('button', { name: 'Play' })).toBeInTheDocument();
  });

  it('replays from the first step when Play is pressed on the last step', async () => {
    renderPanel({ initialStep: 3 });
    await screen.findByText(/Function: formatPrice/u);
    expect(screen.getByRole('button', { name: 'Play' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Play' }));
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Pause' })).toBeInTheDocument();
    });
    expect(screen.getByText(/Function: index/u)).toBeInTheDocument();
  });

  it('reports a tool error and a rejected project list in one sentence', async () => {
    vi.mocked(callToolJson).mockResolvedValue({ error: 'No graph found for project "p1"' });
    const { unmount } = renderPanel();
    expect(await screen.findByRole('alert')).toHaveTextContent('No graph found for project "p1"');
    unmount();

    vi.mocked(callToolJson).mockResolvedValue(null);
    const second = renderPanel({ initialProject: 'p1' });
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'The tour could not be planned for this project.',
    );
    second.unmount();

    vi.mocked(listProjects).mockRejectedValue(new Error('offline'));
    renderPanel();
    expect(await screen.findByRole('alert')).toHaveTextContent('offline');
  });

  it('ignores a tour answer that arrives after the panel has gone', async () => {
    let settle: (value: LearnTourReply) => void = () => {};
    vi.mocked(callToolJson).mockImplementation(
      () =>
        new Promise<LearnTourReply>((resolve) => {
          settle = resolve;
        }),
    );
    const { unmount } = renderPanel();
    await screen.findByRole('heading', { name: 'Learn this codebase' });
    unmount();
    await act(async () => {
      settle(REPLY);
      await Promise.resolve();
    });
    expect(screen.queryByText(/Function: index/u)).not.toBeInTheDocument();
  });

  it('says the store is empty rather than drawing an empty select', async () => {
    vi.mocked(listProjects).mockResolvedValue([]);
    renderPanel();
    expect(
      await screen.findByText('Index a repository and its tour will appear here.'),
    ).toBeInTheDocument();
  });
});
