import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildAdjustPrompt, buildScriptUserPrompt, parseScriptMode, scriptPersistMethod, systemPrompt } from "./script-prompt.ts";
import { toScene, totals } from "./script.ts";

const project = {
  topic: "Présentation Inès",
  notes: "Ne pas inventer d'ancienneté. Public : recruteurs.",
  tone: "serieux" as const,
  formats: ["9:16" as const],
};

describe("modes de script", () => {
  it("traite les notes comme consignes, pas comme texte parlé automatique", () => {
    const automatic = buildScriptUserPrompt(project, 25, "automatic");
    assert.match(automatic, /<notes>Ne pas inventer d'ancienneté/);
    assert.match(automatic, /ne sont pas le texte parlé/);
    assert.doesNotMatch(automatic, /texte_source/);
    assert.match(systemPrompt("chris"), /N'invente aucun fait/);
    assert.match(systemPrompt("chris"), /ne sont pas automatiquement le texte parlé/);
  });

  it("en adaptation, le texte source est le discours à respecter", () => {
    const source = "Bonjour, je suis Inès. Je présente RideCloud aux équipes terrain.";
    const adaptation = buildScriptUserPrompt(project, 25, "adaptation", source);
    assert.match(adaptation, /<texte_source>Bonjour, je suis Inès/);
    assert.match(adaptation, /Mode Adaptation/);
    assert.match(adaptation, /sans ajouter de faits/);
    assert.equal(parseScriptMode("adaptation"), "adaptation");
    assert.equal(parseScriptMode("other"), "automatic");
  });

  it("garde sujet, notes et texte source lors d'un ajustement de durée", () => {
    const scenes = [toScene("Bonjour je suis Inès.", "Portrait d'une consultante")];
    const prompt = buildAdjustPrompt(project, {
      title: "Inès",
      scenes,
      ...totals(scenes),
      targetSeconds: 25,
      model: "claude",
      generatedAt: "2026-12-10T00:00:00.000Z",
      mode: "adaptation",
      sourceText: "Bonjour, je suis Inès. Je présente RideCloud.",
    });
    assert.match(prompt, /<sujet>Présentation Inès<\/sujet>/);
    assert.match(prompt, /<notes>/);
    assert.match(prompt, /<texte_source>/);
    assert.match(prompt, /N'invente aucun fait nouveau/);
    assert.match(prompt, /Conserve le contexte initial/);
  });

  it("impose le vouvoiement à tous les personnages", () => {
    for (const character of ["chris", "ines"] as const) {
      const system = systemPrompt(character);
      assert.match(system, /Vouvoiement obligatoire/);
      assert.match(system, /passe avant le ton demandé, les notes, le texte source/);
      assert.doesNotMatch(system, /tutoie le spectateur/);
    }
  });

  it("présente le bon personnage", () => {
    assert.match(systemPrompt("ines"), /Inès, une avatar féminine/);
    assert.doesNotMatch(systemPrompt("ines"), /Chris|masculin/);
    assert.doesNotMatch(systemPrompt("chris"), /Inès|féminin/);
  });

  it("enregistre un premier script manuel par PUT, les suivants par PATCH", () => {
    assert.equal(scriptPersistMethod(false), "PUT");
    assert.equal(scriptPersistMethod(true), "PATCH");
  });
});
