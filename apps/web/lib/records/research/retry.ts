/** Retry a failed read once; never repeat a completed action or an invalid request. */
export async function retryArchiveRead<T>(read: () => Promise<T>): Promise<T> {
  try {
    return await read();
  } catch (error) {
    const status = (error as { status?: number })?.status;
    const code = error instanceof Error ? error.message : "";
    if (
      !(
        status === 429 ||
        (status !== undefined && status >= 500) ||
        ["archive_unavailable", "provider_unavailable"].includes(code) ||
        (error instanceof Error &&
          ["AbortError", "TimeoutError"].includes(error.name))
      )
    )
      throw error;
    return read();
  }
}
