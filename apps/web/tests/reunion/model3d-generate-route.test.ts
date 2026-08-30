// POST /api/trees/[treeId]/ai/reunion/model3d/generate — queues a 3D
// head generation job on Modal (Weerzien Phase E, generation tier).
//
// The colorize route's shape (trigger and never wait) with Modal in
// Replicate's seat: mint a source read URL + two upload URLs + an
// HMAC(row, path) callback token, hand them to Modal, and never let the
// service-role key itself leave this process. Everything external is
// mocked; @/lib/ai/model3d, @/lib/ai/reunion and @/lib/api/csrf run for
// real since they are pure/cheap and this route's contract depends on
// their exact behaviour (the token shape, the eligibility rule, and the
// same-origin check).

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { NextRequest } from "next/server";

const TREE = "11111111-1111-1111-1111-111111111111";
const PERSON = "22222222-2222-2222-2222-222222222222";
const OTHER_PERSON = "99999999-9999-9999-9999-999999999999";
const USER = "33333333-3333-3333-3333-333333333333";
const ROW_ID = "44444444-4444-4444-4444-444444444444";
const PHOTO_ID = "55555555-5555-5555-5555-555555555555";

// ── auth / rpc ──────────────────────────────────────────────────────
const getUser = vi.fn();
const rpc = vi.fn();

// ── person_models / person_photos chains ───────────────────────────
let existingRowResult: { data: unknown; error: unknown } = { data: null, error: null };
let concurrencyUpdateResult: { data: unknown; error: unknown } = {
  data: [{ id: ROW_ID }],
  error: null,
};
let insertResult: { data: unknown; error: unknown } = {
  data: { id: ROW_ID },
  error: null,
};
let photoResult: { data: unknown; error: unknown } = {
  data: { id: PHOTO_ID, storage_path: "person-photos/anchor.jpg" },
  error: null,
};

interface UpdateCall {
  patch: Record<string, unknown>;
  filters: [string, unknown][];
}
let updateCalls: UpdateCall[] = [];
let insertCalls: Record<string, unknown>[] = [];

function personModelsFrom() {
  return {
    select: (_cols: string) => {
      const obj: any = {
        eq: () => obj,
        maybeSingle: () => Promise.resolve(existingRowResult),
      };
      return obj;
    },
    update: (patch: Record<string, unknown>) => {
      const filters: [string, unknown][] = [];
      updateCalls.push({ patch, filters });
      const resolveValue = patch.status === "queued" ? concurrencyUpdateResult : { data: null, error: null };
      const obj: any = {
        eq: (c: string, v: unknown) => {
          filters.push([c, v]);
          return obj;
        },
        select: () => obj,
        then: (resolve: any, reject?: any) => Promise.resolve(resolveValue).then(resolve, reject),
      };
      return obj;
    },
    insert: (row: Record<string, unknown>) => {
      insertCalls.push(row);
      const obj: any = {
        select: () => obj,
        maybeSingle: () => Promise.resolve(insertResult),
      };
      return obj;
    },
  };
}

// Tracks the .eq()/.order() calls the route chains onto the person_photos
// query — the mock doesn't actually filter photoResult by them (there is
// only ever one candidate row to hand back), so this is how a test tells
// the photoId branch apart from the ordered-first-photo one.
let photoFilterCalls: [string, unknown][] = [];
let photoOrderCalls: string[] = [];

function personPhotosFrom() {
  const obj: any = {
    select: () => obj,
    eq: (col: string, val: unknown) => {
      photoFilterCalls.push([col, val]);
      return obj;
    },
    order: (col: string) => {
      photoOrderCalls.push(col);
      return obj;
    },
    limit: () => obj,
    maybeSingle: () => Promise.resolve(photoResult),
  };
  return obj;
}

function dbFrom(table: string) {
  if (table === "person_models") return personModelsFrom();
  if (table === "person_photos") return personPhotosFrom();
  throw new Error(`unexpected table ${table}`);
}

vi.mock("@/lib/supabase/server", () => ({
  createSupabaseServerClient: async () => ({
    auth: { getUser: () => getUser() },
    rpc: (...args: unknown[]) => rpc(...args),
    from: (table: string) => dbFrom(table),
  }),
}));
vi.mock("@/lib/supabase/ensure-session", () => ({
  ensureFreshSession: vi.fn(async () => {}),
}));

// ── service client: signs, never queries rows ──────────────────────
const createSignedUrl = vi.fn();
const createSignedUploadUrl = vi.fn();
vi.mock("@/lib/supabase/service", () => ({
  serviceSupabase: () => ({
    storage: {
      from: (bucket: string) => {
        if (bucket === "person-photos") return { createSignedUrl };
        if (bucket === "person-models") return { createSignedUploadUrl };
        throw new Error(`unexpected bucket ${bucket}`);
      },
    },
  }),
}));

// ── payload / eligibility ───────────────────────────────────────────
const fetchRawPayload = vi.fn();
vi.mock("@/lib/tree/fetch", () => ({ fetchRawPayload: (...args: unknown[]) => fetchRawPayload(...args) }));

const buildIndexesImpl = vi.fn();
vi.mock("@/lib/tree/indexes", () => ({ buildIndexes: (payload: unknown) => buildIndexesImpl(payload) }));

// reunionEligible is real — see @/lib/ai/reunion; not mocked.

const fetchTreeAiSettings = vi.fn();
vi.mock("@/lib/records/ai-settings", () => ({
  fetchTreeAiSettings: (...args: unknown[]) => fetchTreeAiSettings(...args),
}));

const perMinuteLimit = vi.fn();
const perDayLimit = vi.fn();
vi.mock("@/lib/ratelimit", () => ({
  model3dGenerateRateLimit: { limit: (...args: unknown[]) => perMinuteLimit(...args) },
  model3dGenerateDailyRateLimit: { limit: (...args: unknown[]) => perDayLimit(...args) },
}));

vi.mock("@/lib/app-origin", () => ({
  appOrigin: async () => "https://app.stamboom.xyz",
}));

vi.mock("@/lib/logger", () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

// ── fixtures ─────────────────────────────────────────────────────────

const ELIGIBLE_PERSON = {
  id: PERSON,
  name: "Oma",
  alive: false,
  isPlaceholder: false,
  hidden: false,
};

function reset() {
  existingRowResult = { data: null, error: null };
  concurrencyUpdateResult = { data: [{ id: ROW_ID }], error: null };
  insertResult = { data: { id: ROW_ID }, error: null };
  photoResult = { data: { id: PHOTO_ID, storage_path: "person-photos/anchor.jpg" }, error: null };
  updateCalls = [];
  insertCalls = [];
  photoFilterCalls = [];
  photoOrderCalls = [];

  getUser.mockResolvedValue({ data: { user: { id: USER } } });
  rpc.mockResolvedValue({ data: true, error: null });
  fetchTreeAiSettings.mockResolvedValue({ reunionEnabled: true });
  fetchRawPayload.mockResolvedValue({ persons: [ELIGIBLE_PERSON], relations: [] });
  buildIndexesImpl.mockReturnValue({
    personById: new Map([[PERSON, ELIGIBLE_PERSON]]),
  });
  perMinuteLimit.mockResolvedValue({ success: true });
  perDayLimit.mockResolvedValue({ success: true });
  createSignedUrl.mockResolvedValue({
    data: { signedUrl: "https://storage.example/source-signed" },
    error: null,
  });
  createSignedUploadUrl.mockImplementation((path: string) =>
    Promise.resolve({ data: { signedUrl: `https://storage.example/upload-signed/${path}` }, error: null })
  );
}

let envBackup: Record<string, string | undefined>;
const ENV_KEYS = ["MODAL_MODEL3D_URL", "MODAL_MODEL3D_TOKEN", "MODEL3D_CALLBACK_SECRET"];

let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  vi.clearAllMocks();
  reset();
  envBackup = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));
  process.env.MODAL_MODEL3D_URL = "https://modal.example/generate";
  process.env.MODAL_MODEL3D_TOKEN = "modal-secret-token";
  process.env.MODEL3D_CALLBACK_SECRET = "callback-hmac-secret";

  fetchMock = vi.fn(async () => ({
    ok: true,
    status: 202,
    json: async () => ({ callId: "call-123" }),
    text: async () => "",
  }));
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  for (const k of ENV_KEYS) {
    if (envBackup[k] === undefined) delete process.env[k];
    else process.env[k] = envBackup[k];
  }
  vi.unstubAllGlobals();
});

function request(body: unknown = { personId: PERSON }, headers: Record<string, string> = {}) {
  return new NextRequest(
    `https://app.stamboom.xyz/api/trees/${TREE}/ai/reunion/model3d/generate`,
    {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify(body),
    }
  );
}

async function call(body: unknown = { personId: PERSON }, treeId = TREE) {
  const { POST } = await import(
    "@/app/api/trees/[treeId]/ai/reunion/model3d/generate/route"
  );
  return POST(request(body) as never, { params: Promise.resolve({ treeId }) });
}

describe("POST model3d generate", () => {
  it("401s a signed-out caller", async () => {
    getUser.mockResolvedValue({ data: { user: null } });
    const res = await call();
    expect(res.status).toBe(401);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("403s when can_manage_privacy denies", async () => {
    rpc.mockResolvedValue({ data: false, error: null });
    const res = await call();
    expect(res.status).toBe(403);
    expect((await res.json()).error).toBe("forbidden");
  });

  it("403s 'disabled' when the tree has reunion turned off", async () => {
    fetchTreeAiSettings.mockResolvedValue({ reunionEnabled: false });
    const res = await call();
    expect(res.status).toBe(403);
    expect((await res.json()).error).toBe("disabled");
  });

  it("404s when the person isn't in the payload (hidden-person doctrine)", async () => {
    const res = await call({ personId: OTHER_PERSON });
    expect(res.status).toBe(404);
    expect((await res.json()).error).toBe("not_found");
  });

  it("422s 'not_eligible' for a living person", async () => {
    buildIndexesImpl.mockReturnValue({
      personById: new Map([[PERSON, { ...ELIGIBLE_PERSON, alive: true }]]),
    });
    const res = await call();
    expect(res.status).toBe(422);
    expect((await res.json()).error).toBe("not_eligible");
  });

  it("422s 'no_photo' when the person has no photo row", async () => {
    photoResult = { data: null, error: null };
    const res = await call();
    expect(res.status).toBe(422);
    expect((await res.json()).error).toBe("no_photo");
  });

  it("filters person_photos by a valid photoId and threads it into source_photo_ids", async () => {
    const res = await call({ personId: PERSON, photoId: PHOTO_ID });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, status: "queued" });

    // Filtered by id, not the ordered-first-photo path.
    expect(photoFilterCalls).toContainEqual(["id", PHOTO_ID]);
    expect(photoOrderCalls).toHaveLength(0);

    expect(insertCalls).toHaveLength(1);
    expect(insertCalls[0].source_photo_ids).toEqual([PHOTO_ID]);
  });

  it("422s 'no_photo' when photoId doesn't resolve to a visible row (another person's photo)", async () => {
    photoResult = { data: null, error: null };
    const res = await call({ personId: PERSON, photoId: OTHER_PERSON });
    expect(res.status).toBe(422);
    expect((await res.json()).error).toBe("no_photo");
    expect(photoFilterCalls).toContainEqual(["id", OTHER_PERSON]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("ignores a non-UUID photoId and falls back to the ordered-first-photo lookup", async () => {
    const res = await call({ personId: PERSON, photoId: "abc" });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, status: "queued" });

    // No id filter — the ordered branch ran instead.
    expect(photoFilterCalls.some(([col]) => col === "id")).toBe(false);
    expect(photoOrderCalls).toEqual(["sort_order", "created_at", "id"]);

    expect(insertCalls).toHaveLength(1);
    expect(insertCalls[0].source_photo_ids).toEqual([PHOTO_ID]);
  });

  it("409s 'already_running' for a fresh in-flight row, without spending a rate-limit slot or calling Modal", async () => {
    existingRowResult = {
      data: { id: ROW_ID, status: "queued", updated_at: new Date().toISOString() },
      error: null,
    };
    const res = await call();
    expect(res.status).toBe(409);
    expect((await res.json()).error).toBe("already_running");
    expect(fetchMock).not.toHaveBeenCalled();
    expect(perMinuteLimit).not.toHaveBeenCalled();
    expect(perDayLimit).not.toHaveBeenCalled();
  });

  it("allows re-queueing a stale queued row (updated 31+ minutes ago)", async () => {
    existingRowResult = {
      data: {
        id: ROW_ID,
        status: "queued",
        updated_at: new Date(Date.now() - 31 * 60_000).toISOString(),
      },
      error: null,
    };
    const res = await call();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, status: "queued" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("429s when either rate limiter denies", async () => {
    perMinuteLimit.mockResolvedValue({ success: false });
    const res = await call();
    expect(res.status).toBe(429);
    expect(res.headers.get("Retry-After")).toBe("60");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("503s 'not_configured' when MODAL_MODEL3D_URL is unset", async () => {
    delete process.env.MODAL_MODEL3D_URL;
    const res = await call();
    expect(res.status).toBe(503);
    expect((await res.json()).error).toBe("not_configured");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  describe("happy path (no existing row → insert)", () => {
    it("upserts the row, mints both upload URLs, and never leaks the service key to Modal", async () => {
      const res = await call();
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ ok: true, status: "queued" });

      expect(insertCalls).toHaveLength(1);
      const inserted = insertCalls[0];
      expect(inserted.status).toBe("queued"); // explicit — the column DEFAULTs to 'ready'
      expect(inserted.tree_id).toBe(TREE);
      expect(inserted.person_id).toBe(PERSON);
      expect(inserted.storage_path).toMatch(
        new RegExp(`^${TREE}/${PERSON}/model-\\d+\\.zip$`)
      );

      // Both artifact upload URLs were minted (zip + preview png).
      expect(createSignedUploadUrl).toHaveBeenCalledTimes(2);
      const uploadPaths = createSignedUploadUrl.mock.calls.map((c) => c[0]);
      expect(uploadPaths.some((p) => /model-\d+\.zip$/.test(p))).toBe(true);
      expect(uploadPaths.some((p) => /preview-\d+\.png$/.test(p))).toBe(true);

      // The Modal call: right shape, no secrets.
      expect(fetchMock).toHaveBeenCalledTimes(1);
      const [modalUrl, init] = fetchMock.mock.calls[0];
      expect(modalUrl).toBe("https://modal.example/generate");
      expect(init.headers.Authorization).toBe("Bearer modal-secret-token");
      const bodyText = init.body as string;
      expect(bodyText).not.toContain("SUPABASE_SERVICE_ROLE");
      expect(bodyText).not.toContain("callback-hmac-secret"); // the raw HMAC secret itself
      const payload = JSON.parse(bodyText);
      expect(payload.job).toEqual({ rowId: ROW_ID, treeId: TREE, personId: PERSON });
      expect(payload.source.url).toBe("https://storage.example/source-signed");
      expect(payload.uploads.model.path).toMatch(/model-\d+\.zip$/);
      expect(payload.uploads.preview.path).toMatch(/preview-\d+\.png$/);
      expect(payload.callback.url).toBe(
        `https://app.stamboom.xyz/api/trees/${TREE}/ai/reunion/model3d/callback`
      );
      expect(typeof payload.callback.token).toBe("string");
      expect(payload.callback.token.length).toBeGreaterThan(0);

      // prediction_id bookkeeping after Modal's 202.
      const predictionUpdate = updateCalls.find((u) => "prediction_id" in u.patch);
      expect(predictionUpdate?.patch.prediction_id).toBe("call-123");
    });
  });

  describe("Modal refuses the job", () => {
    it("flips the row to failed/trigger_failed and answers 502", async () => {
      fetchMock.mockResolvedValue({
        ok: false,
        status: 500,
        text: async () => "modal blew up",
        json: async () => ({}),
      });
      const res = await call();
      expect(res.status).toBe(502);
      expect((await res.json()).error).toBe("trigger_failed");
      const failedUpdate = updateCalls.find((u) => u.patch.status === "failed");
      expect(failedUpdate?.patch.error).toBe("trigger_failed");
    });

    it("also flips to failed when the fetch itself throws", async () => {
      fetchMock.mockRejectedValue(new Error("network down"));
      const res = await call();
      expect(res.status).toBe(502);
      expect((await res.json()).error).toBe("trigger_failed");
      const failedUpdate = updateCalls.find((u) => u.patch.status === "failed");
      expect(failedUpdate?.patch.error).toBe("trigger_failed");
    });
  });
});
