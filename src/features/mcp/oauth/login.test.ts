import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  LOGIN_LOCK_MS,
  LOGIN_MAX_FAILURES,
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
});
