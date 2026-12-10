import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { applyBps, formatUsd, parseUsdAmount, resolveGrantAmount, usdInputFromMicros, usdToMicros } from "./money.ts";

describe("représentation monétaire", () => {
  it("convertit sans dérive 0,115 USD / s", () => {
    assert.equal(usdToMicros(0.115), 115_000);
    assert.equal(parseUsdAmount("0.115"), 115_000);
    assert.equal(parseUsdAmount("10,5"), 10_500_000);
  });

  it("refuse un montant illisible", () => {
    assert.equal(parseUsdAmount("1.2.3"), null);
    assert.equal(parseUsdAmount(-1), null);
    assert.equal(parseUsdAmount("abc"), null);
    assert.equal(parseUsdAmount("4.404 USD"), 4_404_000);
    assert.equal(parseUsdAmount("4.404"), 4_404_000);
    assert.equal(resolveGrantAmount(4_404_000, undefined), 4_404_000);
    assert.equal(resolveGrantAmount(4_404_000, 5_000_000), 5_000_000);
    assert.equal(resolveGrantAmount(4_404_000, 0), 4_404_000);
  });

  it("applique une marge 20 % en entier", () => {
    assert.equal(applyBps(1_000_000, 2000), 1_200_000);
    assert.equal(formatUsd(1_200_000), "1.2 USD");
    assert.equal(usdInputFromMicros(16_000_000), "16");
    assert.equal(usdInputFromMicros(4_404_000), "4.404");
  });
});
