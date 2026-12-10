import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  assertSafeImportUrl,
  importHostAllowed,
  isBlockedIp,
  MCP_IMPORT_MAX_BYTES,
  parseImportMediaUrl,
  redirectTarget,
} from "./import-url.ts";

describe("import_media_from_url SSRF", () => {
  it("n'accepte que HTTPS allowlisté, sans IP littérale ni identifiants", () => {
    assert.ok(parseImportMediaUrl("https://javachrist.fr/audio/calls/plombier/01.mp3"));
    assert.ok(parseImportMediaUrl("https://www.javachrist.fr/x.mp3"));
    assert.equal(parseImportMediaUrl("http://javachrist.fr/a.mp3"), null);
    assert.equal(parseImportMediaUrl("https://user:pass@javachrist.fr/a.mp3"), null);
    assert.equal(parseImportMediaUrl("https://1.1.1.1/a.mp3"), null);
    assert.equal(parseImportMediaUrl("https://127.0.0.1/a.mp3"), null);
    assert.equal(parseImportMediaUrl("https://javachrist.fr:8443/a.mp3"), null);
    assert.equal(parseImportMediaUrl("https://evil.test/a.mp3") && importHostAllowed("evil.test"), false);
    assert.equal(importHostAllowed("javachrist.fr"), true);
  });

  it("refuse les adresses privées, loopback, metadata, CGNAT et multicast", () => {
    assert.equal(isBlockedIp("127.0.0.1"), true);
    assert.equal(isBlockedIp("10.0.0.1"), true);
    assert.equal(isBlockedIp("192.168.1.1"), true);
    assert.equal(isBlockedIp("172.16.0.1"), true);
    assert.equal(isBlockedIp("169.254.169.254"), true);
    assert.equal(isBlockedIp("100.64.0.1"), true);
    assert.equal(isBlockedIp("224.0.0.1"), true);
    assert.equal(isBlockedIp("::1"), true);
    assert.equal(isBlockedIp("::ffff:127.0.0.1"), true);
    assert.equal(isBlockedIp("ff02::1"), true);
    assert.equal(isBlockedIp("8.8.8.8"), false);
  });

  it("refuse un DNS qui résout en privé, y compris une famille mixte", async () => {
    await assert.rejects(
      () => assertSafeImportUrl("https://javachrist.fr/a.mp3", async () => [{ address: "127.0.0.1" }]),
      { code: "private_address" },
    );
    await assert.rejects(
      () =>
        assertSafeImportUrl("https://javachrist.fr/a.mp3", async () => [
          { address: "93.184.216.34" },
          { address: "10.0.0.1" },
        ]),
      { code: "private_address" },
    );
    const ok = await assertSafeImportUrl("https://javachrist.fr/a.mp3", async () => [{ address: "93.184.216.34" }]);
    assert.equal(ok.hostname, "javachrist.fr");
  });

  it("borne le plafond MCP à 20 Mo", () => {
    assert.equal(MCP_IMPORT_MAX_BYTES, 20 * 1024 * 1024);
  });

  it("résout une redirection relative contre l'URL courante", () => {
    const next = redirectTarget(new URL("https://javachrist.fr/audio/a"), "/audio/b.mp3");
    assert.equal(next?.href, "https://javachrist.fr/audio/b.mp3");
  });
});
