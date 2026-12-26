import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { toScene, totals, type SceneSpeaker, type Script } from "./script.ts";
import type { Appearance } from "./appearance.ts";
import {
  isVoiceOtherCharacter,
  isVoiceStale,
  isVoiceTextStale,
  joinSceneVoices,
  textHash,
  voiceBilledCharacters,
  voiceCast,
  voiceSceneCharacter,
  voiceSceneCharacters,
  voiceSceneUnisonCharacter,
  voiceSignature,
  voiceText,
  voiceUnisonCast,
  type Alignment,
  type Voice,
} from "./voice.ts";

const CHRIS: Appearance = { outfit: "polo-et-jean", pose: "standing" };
const INES: Appearance = { outfit: "tailleur-noir-et-orange", pose: "standing" };

/** Script de test : chaque entrée est un texte et son locuteur. */
function script(repliques: [string, SceneSpeaker][]): Script {
  const scenes = repliques.map(([texte, locuteur]) => toScene(texte, "une image", undefined, locuteur));
  return {
    title: "Essai",
    scenes,
    ...totals(scenes),
    targetSeconds: 30,
    model: "test",
    generatedAt: "2026-12-25T10:00:00.000Z",
  };
}

/** Alignement d'une scène : un caractère par lettre, une seconde chacun. */
function alignment(texte: string): Alignment {
  return {
    characters: [...texte],
    character_start_times_seconds: [...texte].map((_lettre, i) => i),
    character_end_times_seconds: [...texte].map((_lettre, i) => i + 1),
  };
}

describe("locuteurs d'une voix", () => {
  it("donne le second personnage aux scènes qui lui sont confiées", () => {
    const duo = script([
      ["Bonjour", "main"],
      ["Salut", "partner"],
      ["A bientot", "main"],
    ]);
    assert.deepEqual(voiceCast(duo, CHRIS, INES), ["chris", "ines", "chris"]);
    // Sans second personnage choisi, tout revient au principal.
    assert.deepEqual(voiceCast(duo, CHRIS, null), ["chris", "chris", "chris"]);
  });

  it("relit le locuteur d'une scène dans la voix enregistrée", () => {
    const voice = {
      character: "chris",
      scenes: [{ start: 0, end: 1, character: "chris" }, { start: 1, end: 2, character: "ines" }, { start: 2, end: 3 }],
    } as Voice;
    assert.equal(voiceSceneCharacter(voice, 0), "chris");
    assert.equal(voiceSceneCharacter(voice, 1), "ines");
    // Scène sans locuteur enregistré, et scène absente : le personnage principal.
    assert.equal(voiceSceneCharacter(voice, 2), "chris");
    assert.equal(voiceSceneCharacter(voice, 9), "chris");
  });
});

describe("scène dite à deux voix", () => {
  const ensemble = script([
    ["Bonjour", "main"],
    ["Joyeuses fetes", "both"],
  ]);

  it("garde le principal dans le casting et ajoute le second à part", () => {
    assert.deepEqual(voiceCast(ensemble, CHRIS, INES), ["chris", "chris"]);
    assert.deepEqual(voiceUnisonCast(ensemble, INES), [null, "ines"]);
    // Sans second personnage choisi, personne ne double la réplique.
    assert.deepEqual(voiceUnisonCast(ensemble, null), [null, null]);
  });

  it("facture deux fois le texte dit à deux voix", () => {
    // Le texte lu une fois (7 + 2 séparateurs + 14), plus la seconde synthèse de la scène à deux voix.
    assert.equal(voiceText(ensemble).length, 23);
    assert.equal(voiceBilledCharacters(ensemble, INES), 23 + 14);
    // La réserve se calcule là-dessus : sans second personnage, rien n'est doublé.
    assert.equal(voiceBilledCharacters(ensemble, null), 23);
  });

  it("périme une voix où la scène n'était pas dite à deux", () => {
    const solo = script([
      ["Bonjour", "main"],
      ["Joyeuses fetes", "main"],
    ]);
    assert.notEqual(voiceSignature(ensemble), voiceSignature(solo));

    const voice = {
      scriptHash: textHash(voiceSignature(ensemble)),
      character: "chris",
      scenes: [
        { start: 0, end: 1, character: "chris" },
        { start: 1, end: 2, character: "chris" },
      ],
    } as Voice;
    assert.equal(voiceSceneUnisonCharacter(voice, 1), null);
    assert.equal(isVoiceOtherCharacter(voice, ensemble, CHRIS, INES), true);
  });

  it("accepte une voix qui porte les deux personnages sur la scène", () => {
    const voice = {
      scriptHash: textHash(voiceSignature(ensemble)),
      character: "chris",
      scenes: [
        { start: 0, end: 1, character: "chris" },
        { start: 1, end: 2, character: "chris", unisonCharacter: "ines" },
      ],
    } as Voice;
    assert.equal(voiceSceneUnisonCharacter(voice, 1), "ines");
    assert.equal(isVoiceStale(voice, ensemble, CHRIS, INES), false);
    assert.deepEqual(voiceSceneCharacters(voice, 0), ["chris"]);
    assert.deepEqual(voiceSceneCharacters(voice, 1), ["chris", "ines"]);
  });
});

describe("péremption d'une voix de duo", () => {
  const duo = script([
    ["Bonjour", "main"],
    ["Salut", "partner"],
  ]);

  it("périme la voix quand les répliques changent de locuteur", () => {
    const echange = script([
      ["Bonjour", "partner"],
      ["Salut", "main"],
    ]);
    assert.notEqual(voiceSignature(duo), voiceSignature(echange));
    const voice = { scriptHash: textHash(voiceSignature(duo)) } as Voice;
    assert.equal(isVoiceTextStale(voice, duo), false);
    assert.equal(isVoiceTextStale(voice, echange), true);
  });

  it("périme une voix d'avant le duo dès qu'une scène passe au second personnage", () => {
    const voice = {
      scriptHash: textHash(voiceSignature(duo)),
      character: "chris",
      scenes: [
        { start: 0, end: 1 },
        { start: 1, end: 2 },
      ],
    } as Voice;
    assert.equal(isVoiceOtherCharacter(voice, duo, CHRIS, INES), true);
    assert.equal(isVoiceStale(voice, duo, CHRIS, INES), true);
    // Le même script sans second personnage reste lu par Chris seul : rien à refaire.
    assert.equal(isVoiceStale(voice, duo, CHRIS, null), false);
  });

  it("accepte une voix dont chaque scène porte le bon locuteur", () => {
    const voice = {
      scriptHash: textHash(voiceSignature(duo)),
      character: "chris",
      scenes: [
        { start: 0, end: 1, character: "chris" },
        { start: 1, end: 2, character: "ines" },
      ],
    } as Voice;
    assert.equal(isVoiceStale(voice, duo, CHRIS, INES), false);
  });
});

describe("recollage des alignements", () => {
  it("décale chaque scène de la durée exacte des MP3 précédents", () => {
    const joined = joinSceneVoices([
      { alignment: alignment("ab"), seconds: 2.5 },
      { alignment: alignment("cd"), seconds: 1.5 },
    ]);

    assert.equal(joined.durationSeconds, 4);
    assert.deepEqual(joined.scenes, [
      { start: 0, end: 2.5 },
      { start: 2.5, end: 4 },
    ]);
    // Deux caractères de séparation à la jonction, de durée nulle, pour changer de page de sous-titres.
    assert.deepEqual(joined.alignment.characters, ["a", "b", "\n", "\n", "c", "d"]);
    assert.deepEqual(joined.alignment.character_start_times_seconds, [0, 1, 2.5, 2.5, 2.5, 3.5]);
    assert.deepEqual(joined.alignment.character_end_times_seconds, [1, 2, 2.5, 2.5, 3.5, 4.5]);
  });

  it("ne met aucun séparateur devant la première scène", () => {
    const joined = joinSceneVoices([{ alignment: alignment("ab"), seconds: 2 }]);
    assert.deepEqual(joined.alignment.characters, ["a", "b"]);
    assert.deepEqual(joined.scenes, [{ start: 0, end: 2 }]);
    assert.equal(joined.durationSeconds, 2);
  });

  it("rend une voix vide pour un script sans scène", () => {
    const joined = joinSceneVoices([]);
    assert.equal(joined.durationSeconds, 0);
    assert.deepEqual(joined.alignment.characters, []);
    assert.deepEqual(joined.scenes, []);
  });
});
