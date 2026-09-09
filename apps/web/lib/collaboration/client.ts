export async function collaboration<T>(
  treeId: string,
  action: string,
  data: Record<string, unknown> = {},
): Promise<T> {
  const response = await fetch(`/api/trees/${treeId}/collaboration`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action, data }),
  });
  if (!response.ok)
    throw new Error(
      response.status === 403
        ? "unavailable"
        : response.status === 429
          ? "rateLimited"
          : "error",
    );
  return response.json() as Promise<T>;
}
