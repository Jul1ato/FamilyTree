// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor, cleanup } from "@testing-library/react";

// The one behaviour that decides whether the import report is ever read.
//
// The HZB flow redirects to the tree 800ms after success, which is fine
// when there is nothing to say. A GEDCOM import has plenty to say — what
// was archived, what could not be decoded, which dates were kept verbatim
// — and bouncing away from it would throw all of that out at the single
// moment the user could still act on it.

const push = vi.fn();
const createTreeFromHzb = vi.fn();
const createTreeFromGedcom = vi.fn();

vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));
vi.mock("@/app/trees/import/actions", () => ({ createTreeFromHzb, createTreeFromGedcom }));
vi.mock("../../app/trees/import/actions", () => ({ createTreeFromHzb, createTreeFromGedcom }));
vi.mock("@/lib/i18n/context", () => ({
  // Return the key itself, so assertions do not depend on copy.
  useT: () => (key: string, vars?: Record<string, unknown>) =>
    vars ? `${key}:${JSON.stringify(vars)}` : key,
}));

const STATS = {
  version: 1 as const,
  format: "gedcom" as const,
  counts: {
    placesInserted: 2,
    personsInserted: 3,
    relationsInserted: 3,
    eventsInserted: 1,
    sourcesInserted: 0,
    personSourcesInserted: 0,
    relationsOrphaned: 0,
    relationsDeduped: 0,
    eventsOrphaned: 0,
    archivedFragments: 1,
  },
  warnings: [{ code: "notes_truncated", count: 2, samples: [{ line: 41, length: 20000 }] }],
  unknownTags: [{ tag: "_UID", count: 5 }],
  encoding: { declared: "ANSEL", detected: "utf-8", gedcomVersion: "5.5.1" },
  elapsedMs: 1234,
};

async function renderForm() {
  const { ImportForm } = await import("@/app/trees/import/ImportForm");
  render(<ImportForm />);
}

function fillIn(fileName: string) {
  const nameInput = document.querySelector("input[type=text], input:not([type])")!;
  fireEvent.change(nameInput, { target: { value: "Test tree" } });
  const fileInput = document.querySelector("input[type=file]") as HTMLInputElement;
  const file = new File(["0 HEAD\n0 TRLR\n"], fileName, { type: "text/plain" });
  fireEvent.change(fileInput, { target: { files: [file] } });
  fireEvent.submit(document.querySelector("form")!);
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers({ shouldAdvanceTime: true });
});
afterEach(() => {
  vi.useRealTimers();
  cleanup();
});

describe("ImportForm dispatch", () => {
  it("sends a .ged file to the GEDCOM action", async () => {
    createTreeFromGedcom.mockResolvedValue({
      ok: true,
      treeId: "t1",
      report: STATS.counts,
      stats: STATS,
      elapsedMs: 1234,
    });
    await renderForm();
    fillIn("family.ged");

    await waitFor(() => expect(createTreeFromGedcom).toHaveBeenCalledTimes(1));
    expect(createTreeFromHzb).not.toHaveBeenCalled();
  });

  it("sends a .hzb file to the HZB action", async () => {
    createTreeFromHzb.mockResolvedValue({
      ok: true,
      treeId: "t2",
      report: { placesInserted: 0, personsInserted: 1, relationsInserted: 0, relationsOrphaned: 0, collapsedSymmetric: 0 },
      elapsedMs: 10,
    });
    await renderForm();
    fillIn("backup.hzb");

    await waitFor(() => expect(createTreeFromHzb).toHaveBeenCalledTimes(1));
    expect(createTreeFromGedcom).not.toHaveBeenCalled();
  });

  it("treats .gedcom the same as .ged, case-insensitively", async () => {
    createTreeFromGedcom.mockResolvedValue({
      ok: true,
      treeId: "t3",
      report: STATS.counts,
      stats: STATS,
      elapsedMs: 1,
    });
    await renderForm();
    fillIn("FAMILY.GEDCOM");
    await waitFor(() => expect(createTreeFromGedcom).toHaveBeenCalledTimes(1));
  });
});

describe("the report survives", () => {
  it("does NOT redirect after a successful GEDCOM import", async () => {
    createTreeFromGedcom.mockResolvedValue({
      ok: true,
      treeId: "t1",
      report: STATS.counts,
      stats: STATS,
      elapsedMs: 1234,
    });
    await renderForm();
    fillIn("family.ged");

    await waitFor(() => expect(createTreeFromGedcom).toHaveBeenCalled());
    // Well past the HZB flow's 800ms redirect.
    await vi.advanceTimersByTimeAsync(5_000);
    expect(push).not.toHaveBeenCalled();
  });

  it("still redirects after a successful HZB import", async () => {
    createTreeFromHzb.mockResolvedValue({
      ok: true,
      treeId: "t2",
      report: { placesInserted: 0, personsInserted: 1, relationsInserted: 0, relationsOrphaned: 0, collapsedSymmetric: 0 },
      elapsedMs: 10,
    });
    await renderForm();
    fillIn("backup.hzb");

    await waitFor(() => expect(createTreeFromHzb).toHaveBeenCalled());
    await vi.advanceTimersByTimeAsync(1_000);
    expect(push).toHaveBeenCalledWith("/t/t2/tree-v6");
  });

  it("renders the report, including what was archived", async () => {
    createTreeFromGedcom.mockResolvedValue({
      ok: true,
      treeId: "t1",
      report: STATS.counts,
      stats: STATS,
      elapsedMs: 1234,
    });
    await renderForm();
    fillIn("family.ged");

    await waitFor(() => expect(screen.getByText("gedcomImportedTitle")).toBeTruthy());
    // The counts, the warning and the archive note all reach the screen.
    expect(document.body.textContent).toContain("gedcomCountsHeading");
    expect(document.body.textContent).toContain("gedcomWarn_notes_truncated");
    expect(document.body.textContent).toContain("gedcomArchivedLine");
    expect(document.body.textContent).toContain("_UID");
    // And there is a way onward that the user chooses.
    expect(screen.getByText("gedcomOpenTree").getAttribute("href")).toBe("/t/t1/tree-v6");
  });

  it("shows the failure message and no report when the import fails", async () => {
    createTreeFromGedcom.mockResolvedValue({
      ok: false,
      error: "timeout",
      message: "The import ran out of time and was rolled back — nothing was saved.",
    });
    await renderForm();
    fillIn("family.ged");

    await waitFor(() =>
      expect(document.body.textContent).toContain("ran out of time")
    );
    expect(document.body.textContent).not.toContain("gedcomImportedTitle");
    expect(push).not.toHaveBeenCalled();
  });
});
