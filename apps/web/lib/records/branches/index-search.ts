import "server-only";
import { serviceSupabase } from "@/lib/supabase/service";
import { a2aToExtractedRecord } from "../providers/a2a";
import type { SearchQuery, SearchHit } from "../research/contracts";
export async function indexedHits(q: SearchQuery): Promise<SearchHit[]> {
  if (
    process.env.RECORDS_PUBLIC_INDEX_ENABLED !== "true" ||
    q.mode !== "records" ||
    q.start !== 0 ||
    q.archive ||
    q.sourceType ||
    q.birthPlace ||
    q.role ||
    q.country ||
    q.archiveNumber ||
    q.inventory ||
    !/^[\p{L}\p{M}\s'-]{3,120}$/u.test(q.text)
  )
    return [];
  const { data, error } = await serviceSupabase().rpc("archive_index_search", {
    p_text: q.text,
    p_from: q.yearFrom,
    p_to: q.yearTo,
    p_place: q.place,
    p_limit: q.size,
  });
  if (error) return []; // Optional index failure does not disable live search.
  return (data ?? []).flatMap(
    (row: { external_id: string; data: unknown; changed_at: string }) => {
      const mapped = a2aToExtractedRecord(row.data);
      if (!mapped) return [];
      const r = mapped.record;
      return [
        {
          key: `openarch:${row.external_id}`,
          provider: "openarch" as const,
          externalId: row.external_id,
          title: [r.recordType, r.placeText, r.recordDateRaw]
            .filter(Boolean)
            .join(", "),
          eventType: r.recordType,
          dateRaw: r.recordDateRaw,
          place: r.placeText,
          url: `https://www.openarchieven.nl/${row.external_id}`,
          snippet: r.persons.map((p) => p.name).join("; "),
          record: r,
          archive: r.archiveOrSource,
          origin: "index" as const,
          locator: row.external_id,
          indexedAt: row.changed_at,
        },
      ];
    },
  );
}
