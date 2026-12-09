import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { GRANT_GRACE_MS, createMemoryGrantStore, grantIdFor } from "./grants.ts";
import { MCP_SCOPE } from "../tools.ts";

const seed = {
  ownerUid: "owner",
  clientId: "client",
  clientName: "ChatGPT",
  redirectHost: "chatgpt.com",
  scopes: [MCP_SCOPE.read, MCP_SCOPE.write],
};

describe("autorisations OAuth", () => {
  it("refuse le rejeu d'un code", async () => {
    const store = createMemoryGrantStore();
    const id = grantIdFor("c", "jti-code");
    const first = await store.consumeCode({ id, seed, now: new Date("2026-12-09T18:00:00.000Z") });
    assert.equal(first.ok, true);
    const replay = await store.consumeCode({ id, seed, now: new Date("2026-12-09T18:00:01.000Z") });
    assert.equal(replay.ok, false);
    if (!replay.ok) assert.equal(replay.reason, "rejeu");
    assert.equal(await store.active(id, "owner"), false);
  });

  it("révoque un refresh réutilisé hors délai", async () => {
    const store = createMemoryGrantStore();
    const id = grantIdFor("c", "jti-refresh");
    const opened = await store.consumeCode({ id, seed, now: new Date("2026-12-09T18:00:00.000Z") });
    assert.equal(opened.ok, true);
    const t1 = new Date("2026-12-09T18:00:01.000Z");
    const rotated = await store.refresh({ id, presented: 1, clientId: "client", now: t1 });
    assert.equal(rotated.ok, true);
    const late = new Date(t1.getTime() + GRANT_GRACE_MS + 1);
    const reused = await store.refresh({ id, presented: 1, clientId: "client", now: late });
    assert.equal(reused.ok, false);
    if (!reused.ok) assert.equal(reused.reason, "reutilisation");
    assert.equal(await store.active(id, "owner"), false);
  });

  it("révoque une autorisation individuellement", async () => {
    const store = createMemoryGrantStore();
    const id = grantIdFor("c", "jti-admin");
    await store.consumeCode({ id, seed, now: new Date() });
    assert.equal(await store.revoke(id, new Date()), true);
    assert.equal(await store.active(id, "owner"), false);
    assert.equal(await store.active(id, "other"), false);
  });
});
