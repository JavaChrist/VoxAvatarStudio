import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  DEFAULT_SEQUENCE_ATTEMPTS,
  estimateOperation,
  estimateProject,
  forecastVoiceCharacters,
  productionOperationsFromProject,
} from "./estimates.ts";
import { applyBps, DEFAULT_FORECAST_MARGIN_BPS, usdToMicros } from "./money.ts";
import {
  estimateAvatarCostUsd,
  estimateExportCostUsd,
  estimateInsertCostUsd,
  estimateMontageCostUsd,
  estimateVoiceCostUsd,
} from "../projects/pricing.ts";
import { toScene, totals } from "../projects/script.ts";
import type { Appearance } from "../projects/appearance.ts";

const INES: Appearance = { outfit: "tailleur-noir-et-orange", pose: "standing" };

describe("prévisionnel sans fournisseur", () => {
  it("réutilise les fonctions Studio pour Kling et la voix", () => {
    const avatar = estimateOperation("generate_avatar_video", { voiceSeconds: 10 });
    assert.ok(avatar && !avatar.blocked && avatar.line.reliability === "high");
    assert.equal(avatar.line.lineMicros, usdToMicros(estimateAvatarCostUsd(10)));
    assert.equal(avatar.line.chargeKind, "estimated");
    const voice = estimateOperation("generate_voice", { characters: 1000 });
    assert.ok(voice && voice.line.lineMicros === usdToMicros(estimateVoiceCostUsd(1000)));
    assert.equal(voice.line.lineMicros, 80_000);
  });

  it("aligne les inserts et affiche 0 USD pour montage et export", () => {
    const inserts = estimateOperation("generate_inserts", { imageCount: 2 });
    assert.equal(inserts?.line.lineMicros, usdToMicros(estimateInsertCostUsd(2)));
    const montage = estimateOperation("compose_montage");
    assert.equal(montage?.line.lineMicros, usdToMicros(estimateMontageCostUsd()));
    assert.equal(montage?.line.lineMicros, 0);
    const exported = estimateOperation("start_export");
    assert.equal(exported?.line.lineMicros, usdToMicros(estimateExportCostUsd()));
    assert.equal(exported?.line.lineMicros, 0);
    assert.equal(exported?.line.chargeKind, "estimated");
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

  it("sépare nominal, provision de régénération et marge 20 %, sans la réserve Kling 10 %", () => {
    const one = usdToMicros(estimateAvatarCostUsd(10));
    assert.ok(one != null);
    const forecast = estimateProject(
      [{ operation: "generate_avatar_video", voiceSeconds: 10, attempts: DEFAULT_SEQUENCE_ATTEMPTS.simple_avatar }],
      DEFAULT_FORECAST_MARGIN_BPS,
    );
    assert.equal(forecast.nominalMicros, one);
    assert.equal(forecast.regenerationProvisionMicros, one);
    assert.equal(forecast.knownMicros, one * 2);
    assert.equal(forecast.recommendedMicros, applyBps(one * 2, DEFAULT_FORECAST_MARGIN_BPS));
    assert.notEqual(forecast.recommendedMicros, applyBps(one, 1000));
  });

  it("prévoit deux synthèses pour une scène dite à deux voix", () => {
    const scenes = [toScene("Bonjour", "une image"), toScene("Joyeuses fetes", "une image", undefined, "both")];
    const script = { title: "Essai", scenes, ...totals(scenes), targetSeconds: 30, model: "test", generatedAt: "2026-12-25T10:00:00.000Z" };
    const solo = forecastVoiceCharacters({ duration: "15-30", formats: ["9:16"], script });
    const duo = forecastVoiceCharacters({ duration: "15-30", formats: ["9:16"], script, partner: INES });
    // La scène à deux voix est synthétisée une fois par personnage : son texte compte deux fois.
    assert.equal(solo.characters, 23);
    assert.equal(duo.characters, 23 + 14);
  });

  it("met à 0 un média réutilisé et bâtit un prévisionnel depuis la durée, avant génération", () => {
    const reused = estimateOperation("generate_avatar_video", { voiceSeconds: 10, complexity: "reused_media" });
    assert.equal(reused?.line.lineMicros, 0);
    assert.equal(reused?.line.attempts, 0);
    const ops = productionOperationsFromProject({
      duration: "15-30",
      formats: ["9:16", "4:5"],
      kind: null,
      script: null,
      voice: null,
    }, { complexity: "directed_gesture" });
    const avatar = ops.filter((item) => item.operation === "generate_avatar_video");
    assert.equal(avatar.length, 2);
    assert.equal(avatar[0]?.attempts, 3);
    const voice = ops.find((item) => item.operation === "generate_voice");
    assert.ok((voice?.characters ?? 0) > 0);
    const forecast = estimateProject(ops);
    assert.equal(forecast.forecastMarginBps, DEFAULT_FORECAST_MARGIN_BPS);
    assert.ok(forecast.recommendedMicros != null && forecast.recommendedMicros > forecast.knownMicros);
    assert.ok(forecast.nominalMicros + forecast.regenerationProvisionMicros === forecast.knownMicros);
  });
});
