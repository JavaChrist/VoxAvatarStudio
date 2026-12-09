import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { join } from "node:path";

const PROJECT = "voxavatarstudio";
const RULES = readFileSync(join(process.cwd(), "firestore.rules"), "utf8");
const RULES_BODY = RULES.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");

function restDoc(collection: string, id: string): string {
  return `https://firestore.googleapis.com/v1/projects/${PROJECT}/databases/(default)/documents/${collection}/${id}`;
}

describe("règles Firestore OAuth", () => {
  it("déploie un deny-all, sans exception auth ni true", () => {
    assert.match(RULES_BODY, /match \/\{document=\*\*\}/);
    assert.match(RULES_BODY, /allow read, write: if false;/);
    assert.doesNotMatch(RULES_BODY, /if true/);
    assert.doesNotMatch(RULES_BODY, /request\.auth/);
    assert.equal((RULES_BODY.match(/allow /g) ?? []).length, 1);
  });

  it("refuse lecture et écriture anonymes sur grants et tentatives", async () => {
    const collections = ["mcpOauthGrants", "mcpOauthLoginAttempts"];
    for (const collection of collections) {
      const url = restDoc(collection, "probe-01c");
      const read = await fetch(url);
      assert.equal(read.status, 403, collection);
      const write = await fetch(url, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ fields: { leaked: { booleanValue: true } } }),
      });
      assert.ok(write.status === 403 || write.status === 401, `${collection} write ${write.status}`);
    }
  });
});
