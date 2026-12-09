import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { paginate } from "./pagination.ts";

describe("pagination MCP", () => {
  it("borne la page et fournit un curseur", () => {
    const page = paginate(["a", "b", "c", "d"], 2, undefined);
    assert.ok(!("error" in page));
    if ("error" in page) return;
    assert.deepEqual(page.items, ["a", "b"]);
    assert.equal(page.nextCursor, "2");
    assert.equal(page.total, 4);
    const next = paginate(["a", "b", "c", "d"], 2, "2");
    assert.ok(!("error" in next));
    if ("error" in next) return;
    assert.deepEqual(next.items, ["c", "d"]);
    assert.equal(next.nextCursor, null);
  });

  it("refuse un curseur invalide", () => {
    assert.deepEqual(paginate(["a"], 1, "nope"), { error: "invalid_page" });
  });
});
