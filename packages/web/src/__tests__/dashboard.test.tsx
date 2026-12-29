// @code-analyzer/web — Dashboard panel tests
// Story: the Dashboard answers the questions a platform owner asks of the running server — is it healthy, what is
// it holding, how has the reading moved since the last one — and every control on it does what its label says.
// The numbers come from the hooks' payloads; a trend only appears once a second reading differs from the first.
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import Dashboard from '../components/Dashboard';

import type { HealthResponse } from '../api/client';
import type { UseAnalyzeResult } from '../hooks/useAnalyze';
import type { UseApiHealthResult } from '../hooks/useApiHealth';
import type { UseGraphStatsResult } from '../hooks/useGraphStats';

const { useApiHealthMock, useGraphStatsMock, useAnalyzeMock } = vi.hoisted(() => ({
  useApiHealthMock: vi.fn(),
  useGraphStatsMock: vi.fn(),
  useAnalyzeMock: vi.fn(),
}));

vi.mock('../hooks', () => ({
  useApiHealth: useApiHealthMock,
  useGraphStats: useGraphStatsMock,
  useAnalyze: useAnalyzeMock,
}));

function health(overrides: Partial<HealthResponse> = {}): HealthResponse {
  return {
    status: 'ok',
    timestamp: '2026-12-29T00:00:00Z',
    uptime: 3600000,
    version: '0.1.0',
    name: 'code-analyzer',
    environment: 'production',
    checks: {
      server: { status: 'ok', uptime: 3600000 },
      memory: { status: 'ok', heapUsedMB: 45, heapTotalMB: 200, rssMB: 128 },
    },
    ...overrides,
  };
}

let refetchHealth: ReturnType<typeof vi.fn>;
let refetchStats: ReturnType<typeof vi.fn>;
let analyze: ReturnType<typeof vi.fn>;

function setHealth(result: Partial<UseApiHealthResult> = {}): void {
  useApiHealthMock.mockReturnValue({
    data: health(),
    loading: false,
    error: null,
    refetch: refetchHealth,
    ...result,
  } satisfies UseApiHealthResult);
}

function setStats(result: Partial<UseGraphStatsResult> = {}): void {
  useGraphStatsMock.mockReturnValue({
    data: { nodes: 1247, edges: 3892, files: 215 },
    loading: false,
    error: null,
    refetch: refetchStats,
    ...result,
  } satisfies UseGraphStatsResult);
}

function setAnalyze(result: Partial<UseAnalyzeResult> = {}): void {
  useAnalyzeMock.mockReturnValue({
    data: null,
    loading: false,
    error: null,
    analyze,
    ...result,
  } satisfies UseAnalyzeResult);
}

beforeEach(() => {
  vi.clearAllMocks();
  refetchHealth = vi.fn();
  refetchStats = vi.fn();
  analyze = vi.fn().mockResolvedValue(null);
  setHealth();
  setStats();
  setAnalyze();
});

describe('the Dashboard controls', () => {
  it('refreshes both the health reading and the graph statistics', async () => {
    render(<Dashboard />);
    fireEvent.click(screen.getByRole('button', { name: /Refresh/ }));
    expect(refetchHealth).toHaveBeenCalledTimes(1);
    expect(refetchStats).toHaveBeenCalledTimes(1);
    expect(screen.getByText(/^Updated /)).toBeInTheDocument();
  });

  it('sends the prompt path to analyze and leaves analyze alone when the prompt is cancelled', async () => {
    const prompt = vi.spyOn(window, 'prompt').mockReturnValueOnce('/repo/checkout');
    const { unmount } = render(<Dashboard />);
    fireEvent.click(screen.getByRole('button', { name: 'New Analysis' }));
    await waitFor(() => {
      expect(analyze).toHaveBeenCalledWith('/repo/checkout');
    });
    unmount();

    analyze.mockClear();
    prompt.mockReturnValueOnce(null);
    render(<Dashboard />);
    fireEvent.click(screen.getByRole('button', { name: 'New Analysis' }));
    expect(analyze).not.toHaveBeenCalled();
    prompt.mockRestore();
  });

  it('shows the running analysis state and disables the button until it ends', async () => {
    setAnalyze({ loading: true });
    render(<Dashboard />);
    const button = screen.getByRole('button', { name: 'Analyzing...' });
    expect(button).toBeDisabled();
  });

  it('counts a search click on the Total Searches card', async () => {
    render(<Dashboard />);
    fireEvent.click(screen.getByRole('button', { name: 'Search Codebase' }));
    await waitFor(() => {
      expect(screen.getByText('Total Searches')).toBeInTheDocument();
      expect(screen.getByText('1')).toBeInTheDocument();
    });
  });
});

describe('the Dashboard readings', () => {
  it('formats memory in gigabytes and uptime in minutes, hours and days', async () => {
    setHealth({
      data: health({
        uptime: 125000,
        checks: {
          server: { status: 'ok', uptime: 125000 },
          memory: { status: 'ok', heapUsedMB: 45, heapTotalMB: 200, rssMB: 2048 },
        },
      }),
    });
    const { rerender } = render(<Dashboard />);
    expect(screen.getByText('2.0 GB')).toBeInTheDocument();
    expect(screen.getByText('2m')).toBeInTheDocument();

    setHealth({
      data: health({
        uptime: 3_900_000,
        checks: {
          server: { status: 'ok', uptime: 3_900_000 },
          memory: { status: 'ok', heapUsedMB: 45, heapTotalMB: 200, rssMB: 512 },
        },
      }),
    });
    rerender(<Dashboard />);
    expect(screen.getByText('1h 5m')).toBeInTheDocument();

    setHealth({
      data: health({
        uptime: 90_000_000,
        checks: {
          server: { status: 'ok', uptime: 90_000_000 },
          memory: { status: 'ok', heapUsedMB: 45, heapTotalMB: 200, rssMB: 512 },
        },
      }),
    });
    rerender(<Dashboard />);
    expect(screen.getByText('1d 1h')).toBeInTheDocument();
  });

  it('points the node trend up and the edge trend down when the next reading moves', async () => {
    const { container, rerender } = render(<Dashboard />);
    const trendOf = (label: string): string => {
      const labelNode = [...container.querySelectorAll('.metric-card__label')].find(
        (node) => node.textContent === label,
      );
      return (
        labelNode?.closest('.metric-card')?.querySelector('.metric-card__trend')?.textContent ?? ''
      );
    };
    expect(trendOf('Nodes')).toBe('◆');
    expect(trendOf('Edges')).toBe('◆');

    setStats({ data: { nodes: 1500, edges: 3000, files: 215 } });
    rerender(<Dashboard />);
    await waitFor(() => {
      expect(trendOf('Nodes')).toBe('▲');
    });
    expect(trendOf('Edges')).toBe('▼');

    setStats({ data: { nodes: 1500, edges: 3000, files: 215 } });
    rerender(<Dashboard />);
    await waitFor(() => {
      expect(trendOf('Nodes')).toBe('◆');
    });
    expect(trendOf('Edges')).toBe('◆');
  });

  it('shows zero counts and N/A rows when neither reading has arrived', async () => {
    setHealth({ data: null });
    setStats({ data: null });
    render(<Dashboard />);
    expect(screen.getAllByText('0').length).toBeGreaterThanOrEqual(3);
    expect(screen.getAllByText('N/A').length).toBeGreaterThanOrEqual(3);
    expect(screen.queryByText(/^Updated /)).not.toBeInTheDocument();
  });
});
