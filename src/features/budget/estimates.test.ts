import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { estimateOperation, estimateProject } from "./estimates.ts";
import { DEFAULT_FORECAST_MARGIN_BPS } from "./money.ts";

describe("prévisionnel sans fournisseur", () => {
  it("estime Kling et la voix à partir des constantes du dépôt", () => {
    const avatar = estimateOperation("generate_avatar_video", { voiceSeconds: 10 });
    assert.ok(avatar && !avatar.blocked && avatar.line.reliability === "high");
    const voice = estimateOperation("generate_voice", { characters: 1000 });
    assert.ok(voice && voice.line.lineMicros === 80_000);
  });

  it("signale un script sans tokens comme coût inconnu, sans inventer", () => {
    const script = estimateOperation("generate_script", {});
    assert.ok(script?.blocked);
    assert.equal(script?.line.reliability, "blocked");
    assert.equal(script?.line.lineMicros, null);
  });

  it("ajoute 20 % de marge prévisionnelle distincte de la réserve d'opération", () => {
    const forecast = estimateProject(
      [
        { operation: "generate_voice", characters: 1000 },
        { operation: "start_export" },
      ],
      DEFAULT_FORECAST_MARGIN_BPS,
    );
    assert.equal(forecast.knownMicros, 80_000);
    assert.equal(forecast.recommendedMicros, 96_000);
    assert.equal(forecast.partial, false);
    assert.equal(forecast.forecastMarginBps, 2000);
  });

  it("garde l'enveloppe recommandée partielle si une ligne est inconnue", () => {
    const forecast = estimateProject([{ operation: "generate_script" }, { operation: "generate_voice", characters: 1000 }]);
    assert.equal(forecast.partial, true);
    assert.deepEqual(forecast.unknownOperations, ["generate_script"]);
    assert.ok(forecast.recommendedMicros !== null);
  });

  it("n'invente pas un tarif pour une opération hors catalogue", () => {
    const forecast = estimateProject([{ operation: "teleport" }]);
    assert.equal(forecast.lines[0]?.reliability, "unknown");
    assert.equal(forecast.lines[0]?.lineMicros, null);
  });
});
