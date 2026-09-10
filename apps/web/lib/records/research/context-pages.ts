/** PostgREST can cap a response below the requested limit. Read every page,
 * keeping the existing size ceiling and refusing incomplete/changed counts. */
export async function readContextPages<T>(
  read: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: unknown; count: number | null }>,
  ceiling: number,
): Promise<T[]> {
  const rows: T[] = [];
  let total: number | undefined;
  do {
    const page = await read(rows.length, Math.min(rows.length + 999, ceiling - 1));
    if (page.error || page.count === null || page.count > ceiling)
      throw new Error("context_unavailable_or_too_large");
    if (total !== undefined && total !== page.count) throw new Error("context_incomplete");
    total = page.count;
    if (!page.data || (!page.data.length && rows.length < total)) throw new Error("context_incomplete");
    rows.push(...page.data);
    if (rows.length > total) throw new Error("context_incomplete");
  } while (rows.length < total);
  return rows;
}
