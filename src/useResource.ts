import { useCallback, useEffect, useState } from "react";
import { message } from "./prefs";

type Options = { version?: number; enabled?: boolean };

/** Pass a stable loader. Keep the current data while a new version loads. */
export function useResource<T>(load: () => Promise<T>, { version = 0, enabled = true }: Options = {}) {
  const [data, setData] = useState<T | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [request, setRequest] = useState(0);
  const reload = useCallback(() => setRequest((n) => n + 1), []);

  useEffect(() => {
    if (!enabled) {
      setData(null);
      setError("");
      setLoading(false);
      return;
    }
    let stale = false;
    async function read() {
      setLoading(true);
      setError("");
      try {
        const result = await load();
        if (!stale) setData(() => result);
      } catch (cause) {
        if (!stale) setError(message(cause));
      } finally {
        if (!stale) setLoading(false);
      }
    }
    void read();
    return () => {
      stale = true;
    };
  }, [load, version, request, enabled]);

  return {
    data: enabled ? data : null,
    loading: enabled && loading,
    error: enabled ? error : "",
    setData,
    reload,
  };
}

/** Store only the latest successful read for this key. Keep each view's cache local to its feature. */
export function useCachedResource<T>(
  load: () => Promise<T>,
  { cache, key, enabled = true, version }: Options & { cache: Map<string, T>; key: string },
) {
  const read = useCallback(async () => ({ cache, key, value: await load() }), [load, key, cache]);
  const { data, error, loading, reload } = useResource(read, { enabled, version });
  const current = data?.cache === cache && data.key === key ? data : null;
  useEffect(() => {
    if (current) cache.set(key, current.value);
  }, [cache, key, current]);
  const value = current ? current.value : cache.get(key);
  return { data: enabled ? (value ?? null) : null, error, loading, reload };
}
