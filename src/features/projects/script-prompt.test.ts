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

  it("en duo, nomme les deux presentateurs et demande qui parle", () => {
    const duo = systemPrompt("chris", "ines");
    assert.match(duo, /Chris, un avatar 3D masculin/);
    assert.match(duo, /In\u00e8s, une avatar f\u00e9minine/);
    assert.match(duo, /Deux personnages dialoguent/);
    assert.match(duo, /le champ speaker/);
    assert.match(duo, /Une sc\u00e8ne = une seule r\u00e9plique/);
    assert.match(duo, /Alterne/);
    // L'intention visuelle ne doit parler d'aucun des deux.
    assert.match(duo, /des personnes qui pr\u00e9sentent \(Chris, In\u00e8s\)/);
  });

  it("sans second personnage, ne parle jamais de locuteur", () => {
    const solo = systemPrompt("chris");
    assert.doesNotMatch(solo, /speaker|dialoguent|Alterne/);
    assert.match(solo, /du personnage qui pr\u00e9sente \(Chris\)/);
  });

  it("garde le locuteur de chaque sc\u00e8ne lors d'un ajustement", () => {
    const scenes = [
      toScene("Bonjour, je suis Chris.", "Un bureau"),
      toScene("Et moi In\u00e8s.", "Un atelier", undefined, "partner"),
    ];
    const prompt = buildAdjustPrompt(project, {
      title: "Duo",
      scenes,
      ...totals(scenes),
      targetSeconds: 25,
      model: "claude",
      generatedAt: "2026-12-25T00:00:00.000Z",
      mode: "automatic",
    });
    assert.match(prompt, /"speaker":"partner"/);
    assert.match(prompt, /le locuteur de chaque sc\u00e8ne/);
  });

  it("enregistre un premier script manuel par PUT, les suivants par PATCH", () => {
    assert.equal(scriptPersistMethod(false), "PUT");
    assert.equal(scriptPersistMethod(true), "PATCH");
  });
});
