import assert from "node:assert/strict";
import { lookup as dnsLookup } from "node:dns";
import https from "node:https";
import { describe, it } from "node:test";
import {
  applyImportConnectLookup,
  assertSafeImportUrl,
  importHostAllowed,
  isBlockedIp,
  MCP_IMPORT_MAX_BYTES,
  MCP_IMPORT_USER_AGENT,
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

  it("honore options.all du connect HTTPS (Happy Eyeballs)", () => {
    let allArg: unknown;
    applyImportConnectLookup(
      [
        { address: "216.150.1.1", family: 4 },
        { address: "216.150.16.1", family: 4 },
      ],
      { all: true },
      (_err, address) => {
        allArg = address;
      },
    );
    assert.equal(Array.isArray(allArg), true);
    assert.equal((allArg as { address: string }[])[0]?.address, "216.150.1.1");
    let single: unknown;
    let family: unknown;
    applyImportConnectLookup([{ address: "216.150.1.1", family: 4 }], {}, (_err, address, fam) => {
      single = address;
      family = fam;
    });
    assert.equal(single, "216.150.1.1");
    assert.equal(family, 4);
  });

  it("refuse un DNS mixte même quand Node demande toutes les adresses", () => {
    let message = "";
    applyImportConnectLookup(
      [
        { address: "8.8.8.8", family: 4 },
        { address: "10.0.0.1", family: 4 },
      ],
      { all: true },
      (error) => {
        message = error?.message ?? "";
      },
    );
    assert.equal(message, "private_address");
  });

  it("joint le MP3 allowlisté en Production (HEAD 200, GET audio/mpeg)", async (t) => {
    // Poste sans accès au domaine : test sauté et signalé. En intégration continue, l'échec reste un échec.
    const reachable = await new Promise<boolean>((resolve) => dnsLookup("javachrist.fr", (error) => resolve(!error)));
    if (!reachable && !process.env.CI) return t.skip("javachrist.fr introuvable depuis ce poste");
    const request = (href: string, method: "HEAD" | "GET") =>
      new Promise<{ status: number; type: string; length: string; location: string; bytes: number }>((resolve, reject) => {
        const req = https.request(
          new URL(href),
          {
            method,
            headers: { "user-agent": MCP_IMPORT_USER_AGENT, accept: "*/*" },
            lookup(hostname, options, callback) {
              dnsLookup(hostname, { all: true, verbatim: true }, (error, addresses) => {
                if (error) {
                  callback(error, "", 4);
                  return;
                }
                applyImportConnectLookup(addresses, options, callback);
              });
            },
            timeout: 15_000,
          },
          (res) => {
            const chunks: Buffer[] = [];
            res.on("data", (chunk) => chunks.push(chunk as Buffer));
            res.on("end", () =>
              resolve({
                status: res.statusCode ?? 0,
                type: String(res.headers["content-type"] ?? ""),
                length: String(res.headers["content-length"] ?? ""),
                location: String(res.headers.location ?? ""),
                bytes: Buffer.concat(chunks).length,
              }),
            );
          },
        );
        req.on("error", reject);
        req.end();
      });
    const apexHead = await request("https://javachrist.fr/audio/calls/menuisier/01.mp3", "HEAD");
    assert.equal(apexHead.status, 200);
    assert.match(apexHead.type, /audio\/mpeg/);
    assert.equal(Number(apexHead.length) > 0, true);
    const apexGet = await request("https://javachrist.fr/audio/calls/menuisier/01.mp3", "GET");
    assert.equal(apexGet.status, 200);
    assert.equal(apexGet.bytes, Number(apexHead.length));
    const wwwHead = await request("https://www.javachrist.fr/audio/calls/menuisier/01.mp3", "HEAD");
    assert.equal(wwwHead.status, 301);
    assert.equal(wwwHead.location, "https://javachrist.fr/audio/calls/menuisier/01.mp3");
  });
});
