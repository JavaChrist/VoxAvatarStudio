import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { shouldAdvertiseOauthChallenge } from "./challenge.ts";

describe("défi OAuth WWW-Authenticate", () => {
  it("n'annonce pas OAuth sur GET/HEAD (sonde Cursor)", () => {
    assert.equal(shouldAdvertiseOauthChallenge("GET", false, false), false);
    assert.equal(shouldAdvertiseOauthChallenge("HEAD", false, false), false);
  });

  it("annonce OAuth sur POST sans Bearer (ChatGPT)", () => {
    assert.equal(shouldAdvertiseOauthChallenge("POST", false, false), true);
  });

  it("n'annonce pas OAuth sur POST avec Bearer opaque (jeton Cursor)", () => {
    assert.equal(shouldAdvertiseOauthChallenge("POST", true, false), false);
  });

  it("annonce OAuth sur POST si le Bearer est un JWT d'accès", () => {
    assert.equal(shouldAdvertiseOauthChallenge("POST", true, true), true);
  });
});
