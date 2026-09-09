import "server-only";
import { z } from "zod";
import { fetchJson } from "../providers/types";
import { OPENARCH_UA } from "../providers/openarch-client";
import { safeUrl } from "./search";

const Text = z.string().max(20000);
const Reference = z.object({
  nr: z.string(),
  title: Text,
  url: z.string().optional(),
});
const Page = z.object({
  id: z.string().max(300),
  uri: z.string(),
  source_archive: z.object({
    name: z.string(),
    archive_code: z.string().optional(),
    isil: z.string().optional(),
  }),
  archive_number: Reference.optional(),
  inventory_number: Reference.optional(),
  page: z.union([z.string(), z.number()]),
  source_url: z.string().optional(),
  thumb_url: z.string().optional(),
  project: z.string().optional(),
  transcript: z.string().max(200000),
});
export async function readTranscription(id: string) {
  if (!/^[A-Za-z0-9_.-]+$/.test(id) || id.length > 300)
    throw new Error("invalid_page_id");
  const qs = new URLSearchParams({ id, format: "json", lang: "nl" });
  const raw = await fetchJson(
    `https://api.openarchieven.nl/1.1/transcriptions/show.json?${qs}`,
    { headers: { "User-Agent": OPENARCH_UA } },
  );
  const page = Page.parse(raw);
  if (page.id !== id) throw new Error("wrong_transcription");
  return {
    ...page,
    uri: safeUrl(page.uri),
    source_url: safeUrl(page.source_url),
    thumb_url: safeUrl(page.thumb_url),
  };
}
export async function browseTranscriptions(
  archive: string,
  archiveNumber: string,
) {
  const qs = new URLSearchParams({ format: "json", lang: "nl" });
  if (archive) qs.set("archive_code", archive);
  if (archive && archiveNumber) qs.set("archive_number", archiveNumber);
  const raw = await fetchJson(
    `https://api.openarchieven.nl/1.1/transcriptions/browse.json?${qs}`,
    { headers: { "User-Agent": OPENARCH_UA } },
  );
  const parsed = z
    .object({
      response: z.object({
        level: z.number().int().min(1).max(3),
        docs: z
          .array(
            z.object({
              archive_code: z.string().optional(),
              name: z.string().optional(),
              nr: z.string().optional(),
              title: Text.optional(),
              count: z.number().optional(),
              url: z.string().optional(),
            }),
          )
          .max(10000),
      }),
    })
    .parse(raw);
  return {
    level: parsed.response.level,
    items: parsed.response.docs.map((d) => ({
      id: d.archive_code ?? d.nr ?? "",
      title: d.name ?? d.title ?? d.nr ?? "",
      count: d.count ?? null,
      url: safeUrl(d.url),
    })),
  };
}
