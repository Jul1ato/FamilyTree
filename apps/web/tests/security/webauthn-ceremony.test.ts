import { describe, it, expect, vi, beforeAll } from "vitest";
import { createSign, createHash, generateKeyPairSync, type KeyObject } from "node:crypto";
import { encodeCBOR, type CBORType } from "@levischuck/tiny-cbor";

// A software authenticator, so the ceremony is exercised with REAL
// signatures rather than a mocked library.
//
// Everything else about this feature can be tested with stubs, but three
// things cannot, and all three are the kind that fail silently in
// production while every unit test stays green:
//
//   * the public key is stored base64url in a TEXT column and rebuilt
//     into a Uint8Array to verify with — one lossy step and every
//     assertion fails, for everyone, forever;
//   * `response.id` must be the same encoding as the stored
//     credential_id, or the lookup never matches;
//   * the counter has to move, and a counter that goes backwards has to
//     be refused.
//
// So this builds a P-256 key, produces genuine attestation and assertion
// responses, and runs them through the real @simplewebauthn verifiers via
// our own wrappers. It is the closest thing to the browser test that
// cannot run here.

vi.mock("@/lib/app-origin", () => ({
  appOrigin: async () => "https://app.stamboom.xyz",
  normalizeAppOrigin: (o: string) => o,
}));

const ORIGIN = "https://app.stamboom.xyz";
const RP_ID = "app.stamboom.xyz";

const b64u = (b: Buffer | Uint8Array) => Buffer.from(b).toString("base64url");
const sha256 = (b: Buffer | string) => createHash("sha256").update(b).digest();

let privateKey: KeyObject;
let coseKey: Uint8Array;
const credentialId = Buffer.from("test-credential-id-0123456789abc");

beforeAll(() => {
  const { privateKey: priv, publicKey: pub } = generateKeyPairSync("ec", {
    namedCurve: "P-256",
  });
  privateKey = priv;
  // Raw uncompressed point: 0x04 || X(32) || Y(32).
  const raw = pub.export({ format: "der", type: "spki" });
  const point = raw.subarray(raw.length - 65);
  const x = point.subarray(1, 33);
  const y = point.subarray(33, 65);
  // COSE_Key for ES256: kty=EC2(2), alg=-7, crv=P-256(1), x, y.
  coseKey = new Uint8Array(
    encodeCBOR(
      new Map<string | number, CBORType>([
        [1, 2],
        [3, -7],
        [-1, 1],
        [-2, new Uint8Array(x)],
        [-3, new Uint8Array(y)],
      ])
    )
  );
});

function clientData(type: string, challenge: string, origin = ORIGIN): Buffer {
  return Buffer.from(
    JSON.stringify({ type, challenge, origin, crossOrigin: false }),
    "utf8"
  );
}

/** rpIdHash || flags || signCount [|| attested credential data] */
function authData(opts: {
  rpId?: string;
  flags: number;
  counter: number;
  attested?: boolean;
}): Buffer {
  const head = Buffer.concat([
    sha256(opts.rpId ?? RP_ID),
    Buffer.from([opts.flags]),
    (() => {
      const b = Buffer.alloc(4);
      b.writeUInt32BE(opts.counter);
      return b;
    })(),
  ]);
  if (!opts.attested) return head;
  const len = Buffer.alloc(2);
  len.writeUInt16BE(credentialId.length);
  return Buffer.concat([
    head,
    Buffer.alloc(16), // aaguid
    len,
    credentialId,
    Buffer.from(coseKey),
  ]);
}

function registrationResponse(challenge: string, origin = ORIGIN) {
  const cd = clientData("webauthn.create", challenge, origin);
  // UP (0x01) | UV (0x04) | AT (0x40)
  const ad = authData({ flags: 0x45, counter: 0, attested: true });
  const attestationObject = new Uint8Array(
    encodeCBOR(
      new Map<string | number, CBORType>([
        ["fmt", "none"],
        ["attStmt", new Map<string | number, CBORType>()],
        ["authData", new Uint8Array(ad)],
      ])
    )
  );
  return {
    id: b64u(credentialId),
    rawId: b64u(credentialId),
    type: "public-key",
    clientExtensionResults: {},
    response: {
      clientDataJSON: b64u(cd),
      attestationObject: b64u(attestationObject),
      transports: ["usb"],
    },
  } as never;
}

function authenticationResponse(
  challenge: string,
  counter: number,
  opts: { origin?: string; tamper?: boolean } = {}
) {
  const cd = clientData("webauthn.get", challenge, opts.origin ?? ORIGIN);
  const ad = authData({ flags: 0x05, counter }); // UP | UV
  const signed = Buffer.concat([ad, sha256(cd)]);
  const sig = createSign("SHA256").update(signed).sign(privateKey);
  if (opts.tamper) sig[sig.length - 1] ^= 0xff;
  return {
    id: b64u(credentialId),
    rawId: b64u(credentialId),
    type: "public-key",
    clientExtensionResults: {},
    response: {
      clientDataJSON: b64u(cd),
      authenticatorData: b64u(ad),
      signature: b64u(sig),
      userHandle: null,
    },
  } as never;
}

async function core() {
  return import("@/lib/webauthn/server");
}

describe("the relying party comes from the request host", () => {
  it("splits the origin into an rpID the browser will accept", async () => {
    const { relyingParty } = await core();
    expect(await relyingParty()).toEqual({
      rpID: RP_ID,
      expectedOrigin: ORIGIN,
    });
  });
});

describe("registration, with a real authenticator", () => {
  it("accepts a genuine attestation and returns a storable credential", async () => {
    const { buildRegistrationOptions, verifyRegistration } = await core();
    const { options, rp } = await buildRegistrationOptions({
      userId: "11111111-1111-4111-8111-111111111111",
      userName: "someone@example.com",
      existing: [],
    });

    const outcome = await verifyRegistration({
      response: registrationResponse(options.challenge),
      expectedChallenge: options.challenge,
      rp,
    });

    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    // The id we store must be exactly the id the browser will send back
    // on every future assertion.
    expect(outcome.credentialId).toBe(b64u(credentialId));
    expect(outcome.publicKey.length).toBeGreaterThan(0);
    expect(outcome.signCount).toBe(0);
  });

  it("refuses an attestation minted for a different challenge", async () => {
    const { verifyRegistration, relyingParty } = await core();
    const rp = await relyingParty();
    const outcome = await verifyRegistration({
      response: registrationResponse("attacker-chosen-challenge"),
      expectedChallenge: "the-real-challenge",
      rp,
    });
    expect(outcome.ok).toBe(false);
  });

  it("refuses an attestation produced on another origin", async () => {
    // The phishing case: a lookalike site runs the ceremony and replays
    // it here. The origin is inside the signed clientDataJSON.
    const { buildRegistrationOptions, verifyRegistration } = await core();
    const { options, rp } = await buildRegistrationOptions({
      userId: "11111111-1111-4111-8111-111111111111",
      userName: "someone@example.com",
      existing: [],
    });
    const outcome = await verifyRegistration({
      response: registrationResponse(options.challenge, "https://stamb00m.xyz"),
      expectedChallenge: options.challenge,
      rp,
    });
    expect(outcome.ok).toBe(false);
  });
});

describe("authentication, with a real authenticator", () => {
  async function enrol() {
    const { buildRegistrationOptions, verifyRegistration } = await core();
    const { options, rp } = await buildRegistrationOptions({
      userId: "11111111-1111-4111-8111-111111111111",
      userName: "someone@example.com",
      existing: [],
    });
    const outcome = await verifyRegistration({
      response: registrationResponse(options.challenge),
      expectedChallenge: options.challenge,
      rp,
    });
    if (!outcome.ok) throw new Error("fixture enrolment failed");
    // Exactly the shape listCredentials() returns from the database,
    // including the base64url public key that survived a TEXT column.
    return {
      id: "row1",
      credentialId: outcome.credentialId,
      publicKey: outcome.publicKey,
      signCount: outcome.signCount,
      transports: outcome.transports,
      friendlyName: "YubiKey",
      createdAt: new Date().toISOString(),
    };
  }

  it("verifies an assertion against the stored, round-tripped public key", async () => {
    const { buildAuthenticationOptions, verifyAuthentication } = await core();
    const credential = await enrol();
    const { options, rp } = await buildAuthenticationOptions([credential]);

    const outcome = await verifyAuthentication({
      response: authenticationResponse(options.challenge, 5),
      expectedChallenge: options.challenge,
      credential,
      rp,
    });

    expect(outcome.ok).toBe(true);
    if (outcome.ok) expect(outcome.newCounter).toBe(5);
  });

  it("offers the credential id so a non-discoverable key can be found", async () => {
    // Second-factor credentials are not discoverable, so allowCredentials
    // is what makes the authenticator able to answer at all. An empty
    // list here would make every hardware key fail to respond.
    const { buildAuthenticationOptions } = await core();
    const credential = await enrol();
    const { options } = await buildAuthenticationOptions([credential]);
    expect(options.allowCredentials?.map((c) => c.id)).toEqual([
      credential.credentialId,
    ]);
  });

  it("refuses a replayed challenge", async () => {
    const { buildAuthenticationOptions, verifyAuthentication } = await core();
    const credential = await enrol();
    const { options, rp } = await buildAuthenticationOptions([credential]);
    const outcome = await verifyAuthentication({
      response: authenticationResponse("some-old-challenge", 6),
      expectedChallenge: options.challenge,
      credential,
      rp,
    });
    expect(outcome.ok).toBe(false);
  });

  it("refuses a tampered signature", async () => {
    const { buildAuthenticationOptions, verifyAuthentication } = await core();
    const credential = await enrol();
    const { options, rp } = await buildAuthenticationOptions([credential]);
    const outcome = await verifyAuthentication({
      response: authenticationResponse(options.challenge, 6, { tamper: true }),
      expectedChallenge: options.challenge,
      credential,
      rp,
    });
    expect(outcome.ok).toBe(false);
  });

  it("refuses an assertion from another origin", async () => {
    const { buildAuthenticationOptions, verifyAuthentication } = await core();
    const credential = await enrol();
    const { options, rp } = await buildAuthenticationOptions([credential]);
    const outcome = await verifyAuthentication({
      response: authenticationResponse(options.challenge, 6, {
        origin: "https://stamb00m.xyz",
      }),
      expectedChallenge: options.challenge,
      credential,
      rp,
    });
    expect(outcome.ok).toBe(false);
  });

  it("detects a counter that goes backwards, and says so", async () => {
    // A cloned authenticator. The reason is distinct because it means
    // something operationally different from a bad signature.
    const { buildAuthenticationOptions, verifyAuthentication } = await core();
    const credential = { ...(await enrol()), signCount: 10 };
    const { options, rp } = await buildAuthenticationOptions([credential]);
    const outcome = await verifyAuthentication({
      response: authenticationResponse(options.challenge, 4),
      expectedChallenge: options.challenge,
      credential,
      rp,
    });
    expect(outcome.ok).toBe(false);
    if (!outcome.ok) expect(outcome.reason).toBe("counter_regression");
  });

  it("accepts an authenticator that never moves its counter", async () => {
    // Most platform authenticators (Touch ID, Windows Hello) always
    // report 0. Treating that as a regression would lock out exactly the
    // hardware the account page advertises.
    const { buildAuthenticationOptions, verifyAuthentication } = await core();
    const credential = { ...(await enrol()), signCount: 0 };
    const { options, rp } = await buildAuthenticationOptions([credential]);
    const outcome = await verifyAuthentication({
      response: authenticationResponse(options.challenge, 0),
      expectedChallenge: options.challenge,
      credential,
      rp,
    });
    expect(outcome.ok).toBe(true);
  });

  it("accepts a key that reports no user verification", async () => {
    // A touch-only security key returns UV=0. The library defaults to
    // requiring UV, so this is the assertion that pins our override.
    const { buildAuthenticationOptions, verifyAuthentication } = await core();
    const credential = await enrol();
    const { options, rp } = await buildAuthenticationOptions([credential]);
    const cd = clientData("webauthn.get", options.challenge);
    const ad = authData({ flags: 0x01, counter: 7 }); // UP only, no UV
    const sig = createSign("SHA256")
      .update(Buffer.concat([ad, sha256(cd)]))
      .sign(privateKey);
    const outcome = await verifyAuthentication({
      response: {
        id: b64u(credentialId),
        rawId: b64u(credentialId),
        type: "public-key",
        clientExtensionResults: {},
        response: {
          clientDataJSON: b64u(cd),
          authenticatorData: b64u(ad),
          signature: b64u(sig),
          userHandle: null,
        },
      } as never,
      expectedChallenge: options.challenge,
      credential,
      rp,
    });
    expect(outcome.ok).toBe(true);
  });
});
