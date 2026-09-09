import { afterEach, expect, it, vi } from "vitest";
import { browseTranscriptions, readTranscription } from "../transcriptions";
afterEach(() => vi.unstubAllGlobals());
it("reads the full page with its original locator and safe image links", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          id: "archive_12_3",
          uri: "https://example.test/page",
          source_archive: { name: "Archive" },
          archive_number: { nr: "12", title: "Register" },
          page: 3,
          transcript: "The entire page, beyond the search excerpt.",
          thumb_url: "javascript:alert(1)",
          source_url: "https://example.test/original",
        }),
      ),
    ),
  );
  const page = await readTranscription("archive_12_3");
  expect(page.transcript).toContain("beyond the search excerpt");
  expect(page.archive_number?.nr).toBe("12");
  expect(page.thumb_url).toBe("");
});
it("refuses a different page from the one requested", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          id: "other",
          uri: "",
          source_archive: { name: "Archive" },
          page: 1,
          transcript: "text",
        }),
      ),
    ),
  );
  await expect(readTranscription("wanted")).rejects.toThrow(
    "wrong_transcription",
  );
});
it("browses an accession's inventories using the documented hierarchy", async () => {
  const fetcher = vi.fn().mockResolvedValue(
    new Response(
      JSON.stringify({
        response: {
          level: 3,
          docs: [
            {
              nr: "4",
              title: "Register 1800",
              count: 200,
              url: "https://example.test/4",
            },
          ],
        },
      }),
    ),
  );
  vi.stubGlobal("fetch", fetcher);
  const result = await browseTranscriptions("NL-X", "12");
  const url = new URL(fetcher.mock.calls[0][0]);
  expect(url.searchParams.get("archive_code")).toBe("NL-X");
  expect(url.searchParams.get("archive_number")).toBe("12");
  expect(result).toMatchObject({ level: 3, items: [{ id: "4", count: 200 }] });
});
