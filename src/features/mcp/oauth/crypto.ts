import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

export function randomToken(bytes = 32): string {
  return randomBytes(bytes).toString("base64url");
}

export function sha256Hex(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

export function sha256Base64Url(value: string): string {
  return createHash("sha256").update(value).digest("base64url");
}

export function safeEqual(left: string, right: string): boolean {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

export function pkceMatches(verifier: string, challenge: string): boolean {
  if (!verifier || !challenge) return false;
  return safeEqual(sha256Base64Url(verifier), challenge);
}

export type JwtClaims = Record<string, unknown>;

const SKEW_S = 60;

export function signHs256Jwt(secret: string, claims: JwtClaims, expSeconds: number): string {
  const now = Math.floor(Date.now() / 1000);
  const payload: JwtClaims = {
    ...claims,
    iat: now,
    exp: now + expSeconds,
    jti: typeof claims.jti === "string" ? claims.jti : randomToken(12),
  };
  const header = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const data = `${header}.${body}`;
  const sig = createHmac("sha256", secret).update(data).digest("base64url");
  return `${data}.${sig}`;
}

export function verifyHs256Jwt(
  secret: string,
  token: string,
  expected: { issuer: string; audience: string },
): JwtClaims | null {
  const [headerPart, payloadPart, signaturePart] = token.split(".");
  if (!headerPart || !payloadPart || !signaturePart) return null;
  const data = `${headerPart}.${payloadPart}`;
  const expectedSig = createHmac("sha256", secret).update(data).digest();
  let actual: Buffer;
  try {
    actual = Buffer.from(signaturePart, "base64url");
  } catch {
    return null;
  }
  if (expectedSig.length !== actual.length || !timingSafeEqual(expectedSig, actual)) return null;
  try {
    const header = JSON.parse(Buffer.from(headerPart, "base64url").toString("utf8")) as { alg?: string };
    if (header.alg !== "HS256") return null;
    const payload = JSON.parse(Buffer.from(payloadPart, "base64url").toString("utf8")) as JwtClaims;
    if (payload.iss !== expected.issuer) return null;
    if (payload.aud !== expected.audience) return null;
    const now = Math.floor(Date.now() / 1000);
    if (typeof payload.exp !== "number" || payload.exp + SKEW_S < now) return null;
    if (typeof payload.nbf === "number" && payload.nbf - SKEW_S > now) return null;
    return payload;
  } catch {
    return null;
  }
}

export function peekJwtPayload(token: string): JwtClaims | null {
  const parts = token.split(".");
  const payloadPart = parts[1];
  if (parts.length !== 3 || !payloadPart) return null;
  try {
    return JSON.parse(Buffer.from(payloadPart, "base64url").toString("utf8")) as JwtClaims;
  } catch {
    return null;
  }
}
