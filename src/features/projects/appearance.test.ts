import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { describe, it } from "node:test";
import {
  CHARACTERS,
  DEFAULT_APPEARANCE,
  OUTFITS,
  appearanceCharacter,
  outfitById,
  readAppearance,
  validateAppearanceInput,
} from "./appearance.ts";
import { isVoiceStale, isVoiceTextStale, textHash, voiceCharacter, voiceText, type Voice } from "./voice.ts";
import type { Script } from "./script.ts";

describe("personnages et tenues", () => {
  it("garde des identifiants de tenue uniques entre personnages", () => {
    assert.equal(new Set(OUTFITS.map((outfit) => outfit.id)).size, OUTFITS.length);
  });

  it("propose au moins une tenue debout par personnage", () => {
    for (const character of CHARACTERS) {
      assert.ok(OUTFITS.some((outfit) => outfit.character === character && outfit.poses.standing), character);
    }
  });

  it("référence des fichiers présents dans le dépôt", () => {
    for (const outfit of OUTFITS) {
      for (const pose of Object.values(outfit.poses)) {
        assert.ok(existsSync(`public${pose.thumbnail}`), pose.thumbnail);
        for (const path of Object.values(pose.referenceImages)) assert.ok(existsSync(path), path);
      }
    }
  });

  it("laisse les anciens projets sur Chris", () => {
    assert.deepEqual(readAppearance(undefined), DEFAULT_APPEARANCE);
    assert.equal(appearanceCharacter(DEFAULT_APPEARANCE), "chris");
    assert.equal(readAppearance(null), null);
  });

  it("met le tailleur noir et orange en premier pour Inès", () => {
    assert.equal(OUTFITS.find((outfit) => outfit.character === "ines")?.id, "tailleur-noir-et-orange");
  });

  it("accepte Inès debout et refuse une pose qu'elle n'a pas", () => {
    const standing = validateAppearanceInput({ outfit: "tailleur-rouge", pose: "standing" });
    assert.equal(standing.ok, true);
    assert.equal(outfitById("tailleur-rouge")?.character, "ines");
    assert.deepEqual(validateAppearanceInput({ outfit: "tailleur-rouge", pose: "seated" }), { ok: false, error: "pose_unavailable" });
  });
});

describe("voix par personnage", () => {
  const script = { scenes: [{ spokenText: "Bonjour." }] } as unknown as Script;
  const base = { scriptHash: textHash(voiceText(script)) } as Voice;
  const ines = { outfit: "robe-noire", pose: "standing" } as const;

  it("lit une ancienne voix comme celle de Chris", () => {
    assert.equal(isVoiceStale(base, script, DEFAULT_APPEARANCE), false);
    assert.equal(isVoiceStale(base, script, null), false);
  });

  it("périme la voix quand le personnage change, sans toucher au découpage des scènes", () => {
    assert.equal(voiceCharacter(ines), "ines");
    assert.equal(isVoiceStale(base, script, ines), true);
    assert.equal(isVoiceTextStale(base, script), false);
    assert.equal(isVoiceStale({ ...base, character: "ines" }, script, ines), false);
    assert.equal(isVoiceStale({ ...base, character: "ines" }, script, DEFAULT_APPEARANCE), true);
  });

  it("garde la voix quand seule la tenue change", () => {
    assert.equal(isVoiceStale({ ...base, character: "ines" }, script, { outfit: "tailleur-rouge", pose: "standing" }), false);
  });
});
