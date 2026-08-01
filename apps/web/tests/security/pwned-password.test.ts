import { describe, it, expect, vi, afterEach } from "vitest";
import { checkPwnedPassword, rejectIfPwned } from "@/lib/auth/pwned-password";

// SHA-1("password123") = CBFDA...  prefix CBFDA, suffix C1C58B0B84366...
// Rather than hard-code hashes, these tests stub fetch and assert on the
// request/response contract.

afterEach(() => vi.restoreAllMocks());

function stubFetch(body: string, ok = true) {
  return vi.spyOn(globalThis, "fetch").mockResolvedValue({
    ok,
    text: async () => body,
  } as Response);
}

async function suffixFor(password: string): Promise<{ prefix: string; suffix: string }> {
  const bytes = new TextEncoder().encode(password);
  const digest = await crypto.subtle.digest("SHA-1", bytes);
  const hex = Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("")
    .toUpperCase();
  return { prefix: hex.slice(0, 5), suffix: hex.slice(5) };
}

describe("k-anonymity: the password never leaves the server", () => {
  it("sends only the first 5 hash characters, never the password or full hash", async () => {
    const fetchSpy = stubFetch("ABC:1\n");
    const password = "hunter2-super-secret";
    const { prefix, suffix } = await suffixFor(password);

    await checkPwnedPassword(password);

    const calledUrl = String(fetchSpy.mock.calls[0][0]);
    expect(calledUrl).toContain(`/range/${prefix}`);
    expect(calledUrl.endsWith(prefix)).toBe(true);
    // The things that must never be transmitted:
    expect(calledUrl).not.toContain(password);
    expect(calledUrl).not.toContain(suffix);
  });

  it("requests response padding so the reply size leaks nothing", async () => {
    const fetchSpy = stubFetch("ABC:1\n");
    await checkPwnedPassword("whatever");
    const init = fetchSpy.mock.calls[0][1] as RequestInit;
    expect((init.headers as Record<string, string>)["Add-Padding"]).toBe("true");
  });
});

describe("breach detection", () => {
  it("flags a password whose suffix is in the range response", async () => {
    const { suffix } = await suffixFor("breached-one");
    stubFetch(`0000000000000000000000000000000000A:3\n${suffix}:4821\n`);
    const r = await checkPwnedPassword("breached-one");
    expect(r).toEqual({ pwned: true, count: 4821, unchecked: false });
  });

  it("clears a password whose suffix is absent", async () => {
    stubFetch("0000000000000000000000000000000000A:3\n0000000000000000000000000000000000B:9\n");
    const r = await checkPwnedPassword("clean-one");
    expect(r).toEqual({ pwned: false, count: 0, unchecked: false });
  });

  it("ignores padding entries, which HIBP returns with count 0", async () => {
    const { suffix } = await suffixFor("padded");
    stubFetch(`${suffix}:0\n`);
    const r = await checkPwnedPassword("padded");
    expect(r.pwned).toBe(false);
  });
});

describe("fails open — HIBP must never block account access", () => {
  it("allows when HIBP returns an error status", async () => {
    stubFetch("", false);
    const r = await checkPwnedPassword("anything");
    expect(r).toEqual({ pwned: false, count: 0, unchecked: true });
  });

  it("allows when the request throws (offline, DNS, timeout)", async () => {
    vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("ENOTFOUND"));
    const r = await checkPwnedPassword("anything");
    expect(r.unchecked).toBe(true);
    expect(r.pwned).toBe(false);
  });

  it("rejectIfPwned returns null (allow) on an outage", async () => {
    vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("timeout"));
    await expect(rejectIfPwned("anything")).resolves.toBeNull();
  });

  it("allows an empty password rather than calling out", async () => {
    const fetchSpy = stubFetch("");
    const r = await checkPwnedPassword("");
    expect(r.unchecked).toBe(true);
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

describe("rejectIfPwned messaging", () => {
  it("returns a message naming the breach count", async () => {
    const { suffix } = await suffixFor("leaked");
    stubFetch(`${suffix}:1234567\n`);
    const msg = await rejectIfPwned("leaked");
    expect(msg).toContain("1,234,567");
    expect(msg).toMatch(/data breaches/i);
  });

  it("returns null for a clean password", async () => {
    stubFetch("0000000000000000000000000000000000A:3\n");
    await expect(rejectIfPwned("clean")).resolves.toBeNull();
  });
});
