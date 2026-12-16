// @code-analyzer/web — Architecture panel tests
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, beforeEach, vi } from 'vitest';

import ArchitecturePanel, { SAMPLE_TOPOLOGY } from '../components/ArchitecturePanel';

const mockFetch = vi.fn();
global.fetch = mockFetch;

function okResponse(payload: unknown) {
  return { ok: true, status: 200, statusText: 'OK', json: () => Promise.resolve(payload) };
}

const SUMMARY = {
  title: 'Acme architecture',
  root: 'system.acme',
  commit: null,
  nodes: 12,
  relations: 3,
  scopes: 12,
  levels: 5,
  issues: 0,
  rootChildren: 2,
};

beforeEach(() => {
  vi.clearAllMocks();
});

describe('ArchitecturePanel', () => {
  it('compiles the prefilled sample and embeds the returned explorer page', async () => {
    mockFetch.mockResolvedValueOnce(
      okResponse({ html: '<!DOCTYPE html><html><body>explorer</body></html>', summary: SUMMARY }),
    );
    render(<ArchitecturePanel />);
    expect(screen.getByText('Architecture explorer')).toBeInTheDocument();
    const textarea = screen.getByLabelText<HTMLTextAreaElement>('Topology JSON');
    expect(JSON.parse(textarea.value)).toEqual(SAMPLE_TOPOLOGY);

    fireEvent.click(screen.getByText('Compile explorer'));

    await waitFor(() => {
      expect(screen.getByText('Acme architecture')).toBeInTheDocument();
    });
    expect(screen.getByText('12 nodes')).toBeInTheDocument();
    expect(screen.getByText('3 relations')).toBeInTheDocument();
    expect(screen.getByText('12 scopes')).toBeInTheDocument();
    expect(screen.getByText('5 levels')).toBeInTheDocument();
    expect(screen.getByText('0 issues')).toBeInTheDocument();
    const frame = screen.getByTitle<HTMLIFrameElement>('Architecture explorer');
    expect(frame.getAttribute('srcDoc')).toContain('explorer');

    const [url, init] = mockFetch.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('/api/v1/architecture/explore');
    expect(init.method).toBe('POST');
    const body = JSON.parse(String(init.body)) as Record<string, unknown>;
    expect(body['topology']).toEqual(SAMPLE_TOPOLOGY);
    expect(body['title']).toBeUndefined();
  });

  it('sends a trimmed custom title', async () => {
    mockFetch.mockResolvedValueOnce(okResponse({ html: '<html></html>', summary: SUMMARY }));
    render(<ArchitecturePanel />);
    fireEvent.change(screen.getByLabelText('Title (optional)'), {
      target: { value: '  Orders  ' },
    });
    fireEvent.click(screen.getByText('Compile explorer'));
    await waitFor(() => {
      expect(mockFetch).toHaveBeenCalledTimes(1);
    });
    const [, init] = mockFetch.mock.calls[0] as [string, RequestInit];
    expect((JSON.parse(String(init.body)) as Record<string, unknown>)['title']).toBe('Orders');
  });

  it('shows a named error for invalid JSON without calling the server', async () => {
    render(<ArchitecturePanel />);
    fireEvent.change(screen.getByLabelText('Topology JSON'), { target: { value: '{not json' } });
    fireEvent.click(screen.getByText('Compile explorer'));
    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(/Topology is not valid JSON/);
    });
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('clears a previous result and shows the server refusal', async () => {
    mockFetch.mockResolvedValueOnce(okResponse({ html: '<html></html>', summary: SUMMARY }));
    render(<ArchitecturePanel />);
    fireEvent.click(screen.getByText('Compile explorer'));
    await waitFor(() => {
      expect(screen.getByText('Acme architecture')).toBeInTheDocument();
    });

    mockFetch.mockResolvedValueOnce({
      ok: false,
      status: 400,
      statusText: 'Bad Request',
      json: () => Promise.resolve({ message: 'topology must contain an "edges" array' }),
    });
    fireEvent.click(screen.getByText('Compile explorer'));
    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent('topology must contain an "edges" array');
    });
    expect(screen.queryByText('Acme architecture')).not.toBeInTheDocument();
    expect(screen.queryByTitle('Architecture explorer')).not.toBeInTheDocument();
  });

  it('shows the compiling state while the request is pending', async () => {
    let resolveFetch: ((value: unknown) => void) | undefined;
    const pending = new Promise((resolve) => {
      resolveFetch = resolve;
    });
    mockFetch.mockReturnValueOnce(pending);
    render(<ArchitecturePanel />);
    fireEvent.click(screen.getByText('Compile explorer'));
    await waitFor(() => {
      expect(screen.getByText('Compiling…')).toBeInTheDocument();
    });
    expect(screen.getByText('Compiling…')).toBeDisabled();
    resolveFetch?.(okResponse({ html: '<html></html>', summary: SUMMARY }));
    await waitFor(() => {
      expect(screen.getByText('Compile explorer')).toBeInTheDocument();
    });
  });

  it('restores the sample and clears the title and previous error', async () => {
    render(<ArchitecturePanel />);
    const textarea = screen.getByLabelText<HTMLTextAreaElement>('Topology JSON');
    fireEvent.change(textarea, { target: { value: 'broken' } });
    fireEvent.change(screen.getByLabelText('Title (optional)'), { target: { value: 'X' } });
    fireEvent.click(screen.getByText('Compile explorer'));
    await waitFor(() => {
      expect(screen.getByRole('alert')).toBeInTheDocument();
    });
    fireEvent.click(screen.getByText('Load sample topology'));
    expect(JSON.parse(textarea.value)).toEqual(SAMPLE_TOPOLOGY);
    expect(screen.getByLabelText<HTMLInputElement>('Title (optional)').value).toBe('');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});
