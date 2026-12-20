import { useCallback, useEffect, useState } from "react";
import { api } from "../api";
import type { WorkspaceData } from "../types";

export function useWorkspace(planId: string) {
  const [data, setData] = useState<WorkspaceData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const reload = useCallback(async () => {
    if (!planId) return;
    try {
      setLoading(true);
      setError("");
      const res = await api.workspace(planId);
      setData(res);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Unable to load wedding workspace."
      );
    } finally {
      setLoading(false);
    }
  }, [planId]);

  useEffect(() => {
    void reload();
  }, [reload]);

  return { data, loading, error, reload };
}
