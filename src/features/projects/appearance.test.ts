import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { describe, it } from "node:test";
import {
  CHARACTERS,
  CHARACTER_HEIGHTS,
  DEFAULT_APPEARANCE,
  OUTFITS,
  appearanceCharacter,
  commonScale,
  outfitById,
  outfitPose,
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

describe("échelle commune", () => {
  const chris = { outfit: "polo-et-jean", pose: "standing" } as const;
  const ines = { outfit: "tailleur-noir-et-orange", pose: "standing" } as const;

  it("donne à chaque tenue debout une boîte de corps dans les trois formats", () => {
    for (const outfit of OUTFITS) {
      const standing = outfit.poses.standing;
      if (!standing) continue;
      for (const format of Object.keys(standing.referenceImages)) {
        const box = standing.bodyBoxes?.[format as keyof typeof standing.referenceImages];
        assert.ok(box, `${outfit.id} ${format}`);
        assert.ok(box.width > 0 && box.height > 0, `${outfit.id} ${format}`);
      }
    }
  });

  it("cadre les deux personnages à la même hauteur, ce que seule la taille relative départage", () => {
    // Le problème que l'échelle commune corrige : les images seules les rendent de la même taille.
    const [chrisBox, inesBox] = [chris, ines].map((a) => outfitPose(a)!.bodyBoxes!["9:16"]!);
    assert.equal(chrisBox!.height, inesBox!.height);
    assert.ok(CHARACTER_HEIGHTS.ines < CHARACTER_HEIGHTS.chris);
  });

  it("met les corps dans le rapport des tailles, sans agrandir personne", () => {
    const scaled = commonScale([chris, ines], "9:16")!;
    const [a, b] = [scaled[0]!, scaled[1]!];
    assert.ok(a.scale <= 1 && b.scale <= 1);
    assert.equal(Math.max(a.scale, b.scale), 1);
    const rapport = b.body.height / a.body.height;
    assert.ok(Math.abs(rapport - CHARACTER_HEIGHTS.ines / CHARACTER_HEIGHTS.chris) < 1e-9, String(rapport));
  });

  it("laisse un personnage seul à son cadrage d'origine", () => {
    for (const format of ["9:16", "4:5", "1:1"] as const) {
      assert.equal(commonScale([ines], format)![0]!.scale, 1);
    }
  });

  it("donne de quoi poser les pieds sur une même ligne", () => {
    const aligned = commonScale([chris, ines], "4:5")!;
    const [a, b] = [aligned[0]!, aligned[1]!];
    // Les pieds de Inès remontent : c'est au montage de redescendre son image sur la ligne de Chris.
    assert.ok(b.body.y + b.body.height < a.body.y + a.body.height);
  });

  it("ne rend rien sans boîte de corps", () => {
    assert.equal(commonScale([{ outfit: "tenue-inconnue", pose: "standing" }], "9:16"), null);
  });
});
