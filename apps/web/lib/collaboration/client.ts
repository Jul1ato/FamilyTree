import { QueryError, retryAfterMs } from '@/lib/query/store';
export async function collaboration<T>(
  treeId: string,
  action: string,
  data: Record<string, unknown> = {},
  signal?: AbortSignal,
): Promise<T> {
  const response = await fetch(`/api/trees/${treeId}/collaboration`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action, data }),
    signal,
  });
  const retryDelay = retryAfterMs(response.headers.get("retry-after"));
  if (!response.ok)
    throw new QueryError(response.status,
      response.status === 403
        ? "unavailable"
        : response.status === 429
          ? "rateLimited"
          : "error", retryDelay,
    );
  return response.json() as Promise<T>;
}
