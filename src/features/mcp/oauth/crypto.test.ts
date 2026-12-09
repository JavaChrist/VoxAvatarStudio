import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { describe, it } from "node:test";
import { pkceMatches, signHs256Jwt, verifyHs256Jwt } from "./crypto.ts";

const SECRET = "a".repeat(32);
const OTHER = "b".repeat(32);

describe("JWT HS256", () => {
  it("vérifie issuer, audience, signature et expiration", () => {
    const token = signHs256Jwt(SECRET, { typ: "vox-mcp-access", sub: "uid", iss: "https://a.test", aud: "https://a.test/api/mcp" }, 60);
    assert.ok(verifyHs256Jwt(SECRET, token, { issuer: "https://a.test", audience: "https://a.test/api/mcp" }));
    assert.equal(verifyHs256Jwt(OTHER, token, { issuer: "https://a.test", audience: "https://a.test/api/mcp" }), null);
    assert.equal(verifyHs256Jwt(SECRET, token, { issuer: "https://b.test", audience: "https://a.test/api/mcp" }), null);
    assert.equal(verifyHs256Jwt(SECRET, token, { issuer: "https://a.test", audience: "https://evil.test/api/mcp" }), null);
  });

  it("refuse un jeton expiré", () => {
    const token = signHs256Jwt(SECRET, { typ: "vox-mcp-access", sub: "uid", iss: "https://a.test", aud: "https://a.test/api/mcp" }, -120);
    assert.equal(verifyHs256Jwt(SECRET, token, { issuer: "https://a.test", audience: "https://a.test/api/mcp" }), null);
  });
});

describe("PKCE S256", () => {
  it("accepte le vérificateur correspondant", () => {
    const verifier = "abcdefghijklmnopqrstuvwxyzABCDEF012345";
    const challenge = createHash("sha256").update(verifier).digest("base64url");
    assert.equal(pkceMatches(verifier, challenge), true);
    assert.equal(pkceMatches("autre-verificateur-assez-long-xxxxx", challenge), false);
  });
});
