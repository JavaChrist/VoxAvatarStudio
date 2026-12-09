import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  LOGIN_LOCK_MS,
  LOGIN_MAX_FAILURES,
  consumeLoginAttempt,
  createMemoryLoginGate,
  decideLogin,
  recordLoginFailure,
} from "./login.ts";

describe("limitation des connexions OAuth", () => {
  it("verrouille après cinq échecs dans la fenêtre", () => {
    const t0 = new Date("2026-12-09T18:00:00.000Z");
    let current = recordLoginFailure(null, t0);
    for (let i = 1; i < LOGIN_MAX_FAILURES; i += 1) {
      current = recordLoginFailure(current, new Date(t0.getTime() + i * 1000));
    }
    const locked = decideLogin(current, new Date(t0.getTime() + 5000));
    assert.equal(locked.ok, false);
    if (!locked.ok) assert.ok(locked.retryAfterS > 0);
  });

  it("persiste entre appels sérialisés (plusieurs instances via le même magasin)", async () => {
    const gate = createMemoryLoginGate();
    const now = new Date("2026-12-09T18:00:00.000Z");
    for (let i = 0; i < LOGIN_MAX_FAILURES; i += 1) {
      await gate.failure("cle", now);
    }
    const blocked = await gate.allow("cle", now);
    assert.equal(blocked.ok, false);
    await gate.success("cle");
    assert.equal((await gate.allow("cle", new Date(now.getTime() + LOGIN_LOCK_MS + 1))).ok, true);
  });

  it("n'accorde que cinq tentatives sous dix appels simultanés", async () => {
    const gate = createMemoryLoginGate();
    const now = new Date("2026-12-09T18:00:00.000Z");
    const results = await Promise.all(Array.from({ length: 10 }, () => gate.consume("race", now)));
    assert.equal(results.filter((item) => item.ok).length, LOGIN_MAX_FAILURES);
    assert.equal(results.filter((item) => !item.ok).length, 10 - LOGIN_MAX_FAILURES);
    assert.equal((await gate.allow("race", now)).ok, false);
  });

  it("laisse passer la cinquième tentative puis verrouille la sixième", () => {
    const t0 = new Date("2026-12-09T18:00:00.000Z");
    let last = consumeLoginAttempt(null, t0);
    for (let i = 1; i < LOGIN_MAX_FAILURES; i += 1) {
      last = consumeLoginAttempt(last.next, new Date(t0.getTime() + i * 1000));
      assert.equal(last.decision.ok, true);
    }
    assert.equal(last.decision.ok, true);
    const sixth = consumeLoginAttempt(last.next, new Date(t0.getTime() + 6000));
    assert.equal(sixth.decision.ok, false);
  });
});
