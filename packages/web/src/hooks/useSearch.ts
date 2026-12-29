// @code-analyzer/web — useSearch hook
import { useState, useEffect, useRef } from 'react';

import { searchCode, type SearchResult } from '../api/client';

export interface UseSearchResult {
  results: SearchResult[];
  total: number;
  loading: boolean;
  error: string | null;
  hasSearched: boolean;
}

/**
 * Debounced code search. Triggers API call when `query` changes
 * (after `debounceMs` delay).
 */
export function useSearch(
  query: string,
  options?: { limit?: number; projectId?: string; debounceMs?: number },
): UseSearchResult {
  const [results, setResults] = useState<SearchResult[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [hasSearched, setHasSearched] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const debounceMs = options?.debounceMs ?? 300;

  useEffect(() => {
    // Clear any pending debounce
    if (timerRef.current) clearTimeout(timerRef.current);

    // Don't search empty queries
    if (!query.trim()) {
      setResults([]);
      setTotal(0);
      setLoading(false);
      return;
    }

    setLoading(true);

    const timer = setTimeout(async () => {
      try {
        const data = await searchCode(query, {
          limit: options?.limit ?? 50,
          projectId: options?.projectId,
        });
        setResults(data.results);
        setTotal(data.total);
        setError(null);
        setHasSearched(true);
      } catch (err) {
        // The client layer only throws Error subclasses (ApiError, NetworkError, SyntaxError).
        setError((err as Error).message);
        setResults([]);
        setTotal(0);
      } finally {
        setLoading(false);
      }
    }, debounceMs);
    timerRef.current = timer;

    return () => {
      clearTimeout(timer);
    };
  }, [query, options?.limit, options?.projectId, debounceMs]);

  return { results, total, loading, error, hasSearched };
}
