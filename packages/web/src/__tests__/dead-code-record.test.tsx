// @code-analyzer/web — Dead Code panel's published-record section tests
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import DeadCodePanel, {
  filterScorecardRows,
  formatAssertionLoad,
  formatRate,
  unavailableRecordText,
} from '../components/DeadCodePanel';

import type { DeadCodeScorecard, DeadCodeScorecardRow } from '../api/benchmarks';

const { getDeadCodeScorecardMock, callToolMock } = vi.hoisted(() => ({
  getDeadCodeScorecardMock: vi.fn(),
  callToolMock: vi.fn(),
}));

vi.mock('../api/benchmarks', () => ({ getDeadCodeScorecard: getDeadCodeScorecardMock }));
vi.mock('../api/client', () => ({ callTool: callToolMock }));

const FLASK: DeadCodeScorecardRow = {
  repo: 'pallets/flask',
  language: 'python',
  package: 'src/flask',
  findings: 2,
  published: 5,
  oracleUniverse: 100,
  oracleDead: 2,
  precision: 1,
  recall: 1,
  competitor: 'vulture',
  competitorFindings: 12,
  competitorPrecision: 0.5,
  competitorRecall: 1,
};

const JODA: DeadCodeScorecardRow = {
  repo: 'JodaOrg/joda-time',
  language: 'java',
  package: 'src/main/java',
  findings: 0,
  published: 40,
  oracleUniverse: 187,
  oracleDead: 0,
  precision: null,
  recall: null,
  competitor: 'pmd',
  competitorFindings: 2,
  competitorPrecision: 1,
  competitorRecall: null,
};

const SERVED: DeadCodeScorecard = {
  available: true,
  reason: 'served',
  measuredAt: '2026-12-30T07:49:26.754Z',
  languages: ['java', 'python'],
  assertionLoad: { ours: 4, competitor: 372, ratio: 0.0108 },
  rows: [JODA, FLASK],
};

function unavailable(reason: DeadCodeScorecard['reason']): DeadCodeScorecard {
  return {
    available: false,
    reason,
    measuredAt: null,
    languages: [],
    assertionLoad: null,
    rows: [],
  };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('the Dead Code panel’s published record', () => {
  it('reads the record on mount and filters it by language', async () => {
    getDeadCodeScorecardMock.mockResolvedValueOnce(SERVED);
    render(<DeadCodePanel />);

    expect(await screen.findByText('2 corpora')).toBeInTheDocument();
    expect(screen.getByText('2 languages')).toBeInTheDocument();
    expect(screen.getByText('measured 2026-12-30')).toBeInTheDocument();
    expect(screen.getByText('4 claims against 372 (1.1 %)')).toBeInTheDocument();
    expect(screen.getByText('pallets/flask')).toBeInTheDocument();
    expect(screen.getByText('vulture (12)')).toBeInTheDocument();
    expect(screen.getByText('100.0% / 50.0%')).toBeInTheDocument();
    expect(screen.getByText('JodaOrg/joda-time')).toBeInTheDocument();
    expect(screen.getByText('pmd (2)')).toBeInTheDocument();
    expect(screen.getByText('— / 100.0%')).toBeInTheDocument();

    const all = screen.getByRole('button', { name: 'All languages' });
    const python = screen.getByRole('button', { name: 'python' });
    expect(all).toHaveAttribute('aria-pressed', 'true');
    expect(python).toHaveAttribute('aria-pressed', 'false');

    fireEvent.click(python);
    expect(python).toHaveAttribute('aria-pressed', 'true');
    expect(all).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByText('pallets/flask')).toBeInTheDocument();
    expect(screen.queryByText('JodaOrg/joda-time')).not.toBeInTheDocument();

    fireEvent.click(all);
    expect(screen.getByText('JodaOrg/joda-time')).toBeInTheDocument();
  });

  it('omits the date and load chips and dashes an unnamed reference tool', async () => {
    getDeadCodeScorecardMock.mockResolvedValueOnce({
      available: true,
      reason: 'served',
      measuredAt: null,
      languages: ['java'],
      assertionLoad: null,
      rows: [{ ...JODA, competitor: '' }],
    });
    render(<DeadCodePanel />);

    expect(await screen.findByText('JodaOrg/joda-time')).toBeInTheDocument();
    expect(screen.queryByText(/measured /u)).not.toBeInTheDocument();
    expect(screen.queryByText(/claims against/u)).not.toBeInTheDocument();
    expect(screen.getAllByText('—').length).toBeGreaterThan(0);
    expect(screen.getByText('— / 100.0%')).toBeInTheDocument();
  });

  it('names why no record is shown in every unavailable state', async () => {
    const expectations: [DeadCodeScorecard['reason'], string][] = [
      ['not-configured', 'No dead-code record is configured for this server.'],
      ['unreadable', 'The configured dead-code record could not be read.'],
      ['malformed', 'The configured dead-code record is not a dead-code record.'],
    ];
    for (const [reason, text] of expectations) {
      getDeadCodeScorecardMock.mockResolvedValueOnce(unavailable(reason));
      const { unmount } = render(<DeadCodePanel />);
      expect(await screen.findByText(text)).toBeInTheDocument();
      unmount();
    }
  });

  it('shows the loading state until the record answers', () => {
    getDeadCodeScorecardMock.mockReturnValueOnce(new Promise(() => {}));
    render(<DeadCodePanel />);
    expect(screen.getByText('Reading the record…')).toBeInTheDocument();
  });

  it('shows the error message of a failed read, and a fallback for a non-Error rejection', async () => {
    getDeadCodeScorecardMock.mockRejectedValueOnce(new Error('record route offline'));
    const first = render(<DeadCodePanel />);
    expect(await screen.findByRole('alert')).toHaveTextContent('record route offline');
    first.unmount();

    getDeadCodeScorecardMock.mockRejectedValueOnce('not an error');
    render(<DeadCodePanel />);
    expect(await screen.findByRole('alert')).toHaveTextContent('The record could not be read');
  });

  it('ignores an answer that arrives after unmount, resolved or rejected', async () => {
    let resolveRead: (value: DeadCodeScorecard) => void = () => {};
    getDeadCodeScorecardMock.mockReturnValueOnce(
      new Promise<DeadCodeScorecard>((resolve) => {
        resolveRead = resolve;
      }),
    );
    const first = render(<DeadCodePanel />);
    first.unmount();
    await act(async () => {
      resolveRead(SERVED);
      await Promise.resolve();
    });

    let rejectRead: (error: Error) => void = () => {};
    getDeadCodeScorecardMock.mockReturnValueOnce(
      new Promise<DeadCodeScorecard>((_resolve, reject) => {
        rejectRead = reject;
      }),
    );
    const second = render(<DeadCodePanel />);
    second.unmount();
    await act(async () => {
      rejectRead(new Error('late failure'));
      await Promise.resolve();
    });
    await waitFor(() => {
      expect(getDeadCodeScorecardMock).toHaveBeenCalledTimes(2);
    });
  });

  it('starts from the language a shared link names and reports a pick to the shell', async () => {
    getDeadCodeScorecardMock.mockResolvedValueOnce(SERVED);
    const onLanguageChange = vi.fn();
    const { rerender } = render(
      <DeadCodePanel initialLanguage="java" onLanguageChange={onLanguageChange} />,
    );

    expect(await screen.findByText('JodaOrg/joda-time')).toBeInTheDocument();
    expect(screen.queryByText('pallets/flask')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'java' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'python' })).toHaveAttribute('aria-pressed', 'false');

    fireEvent.click(screen.getByRole('button', { name: 'python' }));
    expect(onLanguageChange).toHaveBeenCalledWith('python');
    expect(screen.getByText('pallets/flask')).toBeInTheDocument();
    expect(screen.queryByText('JodaOrg/joda-time')).not.toBeInTheDocument();

    // A link that names no language shows every corpus again.
    rerender(<DeadCodePanel initialLanguage={null} onLanguageChange={onLanguageChange} />);
    expect(screen.getByText('JodaOrg/joda-time')).toBeInTheDocument();
    expect(screen.getByText('pallets/flask')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'All languages' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );

    fireEvent.click(screen.getByRole('button', { name: 'All languages' }));
    expect(onLanguageChange).toHaveBeenLastCalledWith('all');
  });

  it('formats rates, filters rows and names the visual reasons', () => {
    expect(formatRate(null)).toBe('—');
    expect(formatRate(1)).toBe('100.0%');
    expect(formatRate(0.7333)).toBe('73.3%');
    const rows = [FLASK, JODA];
    expect(filterScorecardRows(rows, 'all')).toEqual(rows);
    expect(filterScorecardRows(rows, 'python')).toEqual([FLASK]);
    expect(filterScorecardRows(rows, 'ruby')).toEqual([]);
    expect(formatAssertionLoad(SERVED)).toBe('4 claims against 372 (1.1 %)');
    expect(formatAssertionLoad(unavailable('served'))).toBeNull();
    expect(unavailableRecordText('not-configured')).toBe(
      'No dead-code record is configured for this server.',
    );
    expect(unavailableRecordText('unreadable')).toBe(
      'The configured dead-code record could not be read.',
    );
    expect(unavailableRecordText('malformed')).toBe(
      'The configured dead-code record is not a dead-code record.',
    );
    expect(unavailableRecordText('served')).toBe(
      'The configured dead-code record is not a dead-code record.',
    );
  });
});
