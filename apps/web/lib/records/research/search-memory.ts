import type { ResearchState, SearchPage, SearchQuery } from "./contracts";

/** Keep prior findings and make capacity limits visible; never evict reviewed leads. */
export function rememberSearch(
  state: ResearchState,
  query: SearchQuery,
  page: SearchPage,
) {
  const hits = [
    ...new Map(
      [...state.hits, ...page.hits].map((hit) => [hit.key, hit]),
    ).values(),
  ];
  const capacityReached = hits.length > 500;
  state.hits = hits.slice(0, 500);
  state.searches.push({
    query,
    count: page.hits.length,
    next: page.next,
    status: capacityReached ? "partial" : page.status,
    warnings: [
      ...page.warnings,
      ...(capacityReached
        ? [
            "This investigation has reached 500 saved leads. Narrow the query or start another investigation; additional results were not saved.",
          ]
        : []),
    ],
  });
  if (capacityReached)
    state.outcome =
      "This investigation has reached 500 saved leads. Additional results were not saved; continue in a new investigation.";
  return capacityReached;
}
