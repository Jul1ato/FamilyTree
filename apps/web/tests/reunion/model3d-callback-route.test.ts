// POST /api/trees/[treeId]/ai/reunion/model3d/callback — the one
// session-less write path in the 3D generation flow. Modal reports
// progress here with no cookies, so the HMAC token minted by the
// generate route is the entire authority; every write below it is
// additionally conditional on (id, storage_path) plus a status guard.
//
// The real model3dCallbackToken/verifyModel3dCallbackToken run
// unmocked (from @/lib/ai/model3d) so the tests mint tokens the same
// way the generate route does. Only the service Supabase client is
// mocked.

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { NextRequest } from "next/server";
import { model3dCallbackToken } from "@/lib/ai/model3d";

const TREE = "11111111-1111-1111-1111-111111111111";
const PERSON = "22222222-2222-2222-2222-222222222222";
const ROW_ID = "44444444-4444-4444-4444-444444444444";
const EPOCH = 1700000000000;
const STORAGE_PATH = `${TREE}/${PERSON}/model-${EPOCH}.zip`;
const FOLDER = `${TREE}/${PERSON}`;

let rowLookupResult: { data: unknown; error: unknown } = { data: null, error: null };
let readyFlipResult: { data: unknown; error: unknown } = { data: [{ id: ROW_ID }], error: null };
let listResult: { data: unknown; error: unknown } = { data: [], error: null };

interface UpdateCall {
  patch: Record<string, unknown>;
  filters: [string, unknown][];
}
let updateCalls: UpdateCall[] = [];

function personModelsFrom() {
  return {
    select: (_cols: string) => {
      const obj: any = {
        eq: () => obj,
        maybeSingle: () => Promise.resolve(rowLookupResult),
      };
      return obj;
    },
    update: (patch: Record<string, unknown>) => {
      const filters: [string, unknown][] = [];
      updateCalls.push({ patch, filters });
      const obj: any = {
        eq: (c: string, v: unknown) => {
          filters.push([c, v]);
          return obj;
        },
        in: (c: string, v: unknown) => {
          filters.push([c, v]);
          return obj;
        },
        select: () => obj,
        then: (resolve: any, reject?: any) => Promise.resolve(readyFlipResult).then(resolve, reject),
      };
      return obj;
    },
  };
}

const svFrom = vi.fn((table: string) => {
  if (table !== "person_models") throw new Error(`unexpected table ${table}`);
  return personModelsFrom();
});
const listMock = vi.fn(async () => listResult);
const removeMock = vi.fn(async (paths: string[]) => ({
  data: paths.map((p) => ({ name: p })),
  error: null,
}));
const storageFrom = vi.fn((bucket: string) => {
  if (bucket !== "person-models") throw new Error(`unexpected bucket ${bucket}`);
  return { list: listMock, remove: removeMock };
});
const serviceSupabaseFactory = vi.fn(() => ({
  from: svFrom,
  storage: { from: storageFrom },
}));

vi.mock("@/lib/supabase/service", () => ({
  serviceSupabase: () => serviceSupabaseFactory(),
}));
vi.mock("@/lib/logger", () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

let envBackup: string | undefined;

beforeEach(() => {
  vi.clearAllMocks();
  rowLookupResult = {
    data: {
      id: ROW_ID,
      tree_id: TREE,
      person_id: PERSON,
      status: "queued",
      storage_path: STORAGE_PATH,
    },
    error: null,
  };
  readyFlipResult = { data: [{ id: ROW_ID }], error: null };
  listResult = { data: [{ name: `model-${EPOCH}.zip` }], error: null };
  updateCalls = [];

  envBackup = process.env.MODEL3D_CALLBACK_SECRET;
  process.env.MODEL3D_CALLBACK_SECRET = "callback-hmac-secret";
});

afterEach(() => {
  if (envBackup === undefined) delete process.env.MODEL3D_CALLBACK_SECRET;
  else process.env.MODEL3D_CALLBACK_SECRET = envBackup;
});

function body(overrides: Record<string, unknown> = {}) {
  return {
    rowId: ROW_ID,
    storagePath: STORAGE_PATH,
    status: "ready",
    token: model3dCallbackToken(ROW_ID, STORAGE_PATH),
    ...overrides,
  };
}

async function call(b: Record<string, unknown>, treeId = TREE) {
  const { POST } = await import(
    "@/app/api/trees/[treeId]/ai/reunion/model3d/callback/route"
  );
  const req = new NextRequest(
    `https://app.stamboom.xyz/api/trees/${treeId}/ai/reunion/model3d/callback`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(b),
    }
  );
  return POST(req as never, { params: Promise.resolve({ treeId }) });
}

describe("POST model3d callback", () => {
  it("403s a bad token and never touches the database", async () => {
    const res = await call(body({ token: "not-the-right-token" }));
    expect(res.status).toBe(403);
    expect(serviceSupabaseFactory).not.toHaveBeenCalled();
  });

  it("404s an unknown row", async () => {
    rowLookupResult = { data: null, error: null };
    const res = await call(body());
    expect(res.status).toBe(404);
  });

  it("answers stale:true and makes no update when the row has moved to a different attempt", async () => {
    const newerPath = `${TREE}/${PERSON}/model-${EPOCH + 1}.zip`;
    rowLookupResult = {
      data: {
        id: ROW_ID,
        tree_id: TREE,
        person_id: PERSON,
        status: "queued",
        storage_path: newerPath, // the row has already moved on
      },
      error: null,
    };
    const res = await call(body()); // token/storagePath refer to the OLD attempt
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, stale: true });
    expect(updateCalls).toHaveLength(0);
    expect(listMock).not.toHaveBeenCalled();
  });

  it("flips queued -> processing with the right filters", async () => {
    const res = await call(body({ status: "processing" }));
    expect(res.status).toBe(200);
    expect(updateCalls).toHaveLength(1);
    const [{ patch, filters }] = updateCalls;
    expect(patch).toEqual({ status: "processing" });
    expect(filters).toContainEqual(["id", ROW_ID]);
    expect(filters).toContainEqual(["storage_path", STORAGE_PATH]);
    expect(filters).toContainEqual(["status", "queued"]);
  });

  describe("status: ready", () => {
    it("flips to ready with the preview path when the preview file is present, and removes older-epoch objects", async () => {
      listResult = {
        data: [
          { name: `model-${EPOCH}.zip` },
          { name: `preview-${EPOCH}.png` },
          { name: "model-1699999999999.zip" }, // orphaned older attempt
          { name: "preview-1699999999999.png" },
        ],
        error: null,
      };
      const res = await call(body({ status: "ready" }));
      expect(res.status).toBe(200);

      const flip = updateCalls.find((u) => u.patch.status === "ready");
      expect(flip?.patch).toEqual({
        status: "ready",
        error: null,
        preview_path: `${FOLDER}/preview-${EPOCH}.png`,
      });

      expect(removeMock).toHaveBeenCalledTimes(1);
      const removed = removeMock.mock.calls[0][0] as string[];
      expect(removed.sort()).toEqual(
        [
          `${FOLDER}/model-1699999999999.zip`,
          `${FOLDER}/preview-1699999999999.png`,
        ].sort()
      );
    });

    it("flips to ready with no preview_path when no preview file exists", async () => {
      listResult = { data: [{ name: `model-${EPOCH}.zip` }], error: null };
      await call(body({ status: "ready" }));
      const flip = updateCalls.find((u) => u.patch.status === "ready");
      expect(flip?.patch.preview_path).toBeNull();
      expect(removeMock).not.toHaveBeenCalled();
    });

    it("never flips ready when the model object is missing from storage", async () => {
      listResult = { data: [], error: null }; // the zip never landed
      const res = await call(body({ status: "ready" }));
      expect(res.status).toBe(200);
      expect(updateCalls).toHaveLength(1);
      const [{ patch, filters }] = updateCalls;
      expect(patch).toEqual({ status: "failed", error: "upload_missing" });
      expect(filters).toContainEqual(["id", ROW_ID]);
      expect(filters).toContainEqual(["storage_path", STORAGE_PATH]);
      expect(removeMock).not.toHaveBeenCalled();
    });

    it("is idempotent for a duplicate ready callback (status guard already matched 0 rows): 200, no crash, no cleanup", async () => {
      listResult = {
        data: [{ name: `model-${EPOCH}.zip` }, { name: `preview-${EPOCH}.png` }],
        error: null,
      };
      readyFlipResult = { data: [], error: null }; // already ready — the .in("status",[...]) guard matched nothing
      const res = await call(body({ status: "ready" }));
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ ok: true });
      expect(removeMock).not.toHaveBeenCalled();
    });
  });

  describe("status: failed", () => {
    it("coerces a junk error string to pipeline_error", async () => {
      listResult = { data: [{ name: `model-${EPOCH}.zip` }], error: null }; // no older zips to restore
      const res = await call(body({ status: "failed", error: "some garbage the model made up" }));
      expect(res.status).toBe(200);
      const failed = updateCalls.find((u) => u.patch.status === "failed");
      expect(failed?.patch.error).toBe("pipeline_error");
    });

    it("restores the previous head when an older model zip still exists", async () => {
      const olderZip = `model-${EPOCH - 100}.zip`;
      const olderPreview = `preview-${EPOCH - 100}.png`;
      listResult = {
        data: [{ name: `model-${EPOCH}.zip` }, { name: olderZip }, { name: olderPreview }],
        error: null,
      };
      const res = await call(body({ status: "failed", error: "no_face" }));
      expect(res.status).toBe(200);
      const restore = updateCalls.find((u) => u.patch.status === "ready");
      expect(restore).toBeTruthy();
      expect(restore?.patch.storage_path).toBe(`${FOLDER}/${olderZip}`);
      expect(restore?.patch.preview_path).toBe(`${FOLDER}/${olderPreview}`);
      expect(restore?.patch.error).toBe("no_face"); // kept, so the UI can say "regen failed"
    });

    it("ends up truly failed when no older zip exists to restore", async () => {
      listResult = { data: [], error: null };
      const res = await call(body({ status: "failed", error: "quality_gate" }));
      expect(res.status).toBe(200);
      expect(updateCalls).toHaveLength(1);
      const [{ patch }] = updateCalls;
      expect(patch).toEqual({ status: "failed", error: "quality_gate" });
    });
  });
});
