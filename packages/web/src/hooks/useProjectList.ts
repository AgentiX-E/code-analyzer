// @code-analyzer/web — useProjectList hook
import { useState, useEffect, useCallback } from 'react';

import { listProjects, type ProjectInfo } from '../api/client';

export interface UseProjectListResult {
  data: ProjectInfo[];
  loading: boolean;
  error: string | null;
  refetch: () => void;
}

/**
 * Fetches the indexed projects (`list_projects`) with the counts the server reports beside each one.
 */
export function useProjectList(): UseProjectListResult {
  const [data, setData] = useState<ProjectInfo[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // **The load swallows its own failure into `error`**, so callers fire it without a promise to route: a mount
  // and a refetch both go through `void load()` and neither leaves an unhandled rejection behind.
  const load = useCallback(async (): Promise<void> => {
    setLoading(true);
    try {
      const projects = await listProjects();
      setData(projects);
      setError(null);
    } catch (err) {
      // The client layer only throws Error subclasses (ApiError, NetworkError, SyntaxError).
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const refetch = useCallback((): void => {
    void load();
  }, [load]);

  return { data, loading, error, refetch };
}
