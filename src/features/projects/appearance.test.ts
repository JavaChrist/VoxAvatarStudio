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
  canPlaceDuo,
  castOf,
  readAppearance,
  readPartner,
  validateAppearanceInput,
  validatePartnerInput,
} from "./appearance.ts";
import { hasPartnerLines, isUnison, sceneSpeaker, sceneSpeakers, toScene, validateScriptEdit } from "./script.ts";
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

  it("ajoute Jules 1er comme invité, plus petit que Chris et Inès", () => {
    assert.ok(CHARACTERS.includes("jules-1er"));
    assert.equal(outfitById("jules-1er")?.character, "jules-1er");
    assert.ok(outfitById("jules-1er")?.poses.standing);
    assert.ok(CHARACTER_HEIGHTS["jules-1er"]! < CHARACTER_HEIGHTS.ines);
    assert.ok(CHARACTER_HEIGHTS["jules-1er"]! < CHARACTER_HEIGHTS.chris);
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

describe("duo", () => {
  const chris = { outfit: "polo-et-jean", pose: "standing" } as const;
  const ines = { outfit: "tailleur-noir-et-orange", pose: "standing" } as const;
  const chrisAssis = { outfit: "chemise-bleue", pose: "seated" } as const;

  it("ne donne aucun second personnage par défaut", () => {
    assert.equal(readPartner(undefined), null);
    assert.equal(readPartner(null), null);
    assert.equal(readPartner({}), null);
    // Contrairement à readAppearance, une valeur invalide ne retombe pas sur Chris : elle retire le duo.
    assert.equal(readPartner({ outfit: "tenue-inconnue", pose: "standing" }), null);
  });

  it("relit un second personnage valide", () => {
    assert.deepEqual(readPartner({ ...ines }), ines);
  });

  it("refuse un second personnage identique au principal", () => {
    const result = validatePartnerInput({ outfit: "chauffagiste", pose: "standing" }, chris);
    assert.deepEqual(result, { ok: false, error: "same_character" });
  });

  it("accepte Inès à côté de Chris, et null pour la retirer", () => {
    assert.deepEqual(validatePartnerInput({ ...ines }, chris), { ok: true, value: ines });
    assert.deepEqual(validatePartnerInput(null, chris), { ok: true, value: null });
  });

  it("refuse un duo sans personnage principal", () => {
    assert.deepEqual(validatePartnerInput({ ...ines }, null), { ok: false, error: "main_missing" });
  });

  it("liste les personnages du plan, le principal d'abord", () => {
    assert.deepEqual(castOf(null, null), []);
    assert.deepEqual(castOf(chris, null), [chris]);
    assert.deepEqual(castOf(chris, ines), [chris, ines]);
  });

  it("ne place un duo que si les deux ont une boîte de corps", () => {
    assert.equal(canPlaceDuo(chris, ines, "9:16"), true);
    // Pose assise : aucune boîte de corps mesurée, le duo n'est pas montable tant qu'elle n'existe pas.
    assert.equal(canPlaceDuo(chrisAssis, ines, "9:16"), false);
  });

  it("laisse les scènes au personnage principal par défaut", () => {
    const scene = toScene("Bonjour.", "Un bureau");
    assert.equal("speaker" in scene, false);
    assert.equal(sceneSpeaker(scene), "main");
    // « main » est la valeur par défaut : on ne l'écrit pas dans Firestore.
    assert.equal("speaker" in toScene("Bonjour.", "Un bureau", undefined, "main"), false);
  });

  it("retient le second personnage comme locuteur", () => {
    const scene = toScene("À moi.", "Un bureau", "chris_close", "partner");
    assert.equal(scene.speaker, "partner");
    assert.equal(sceneSpeaker(scene), "partner");
    assert.equal(hasPartnerLines([toScene("Bonjour.", ""), scene]), true);
    assert.equal(hasPartnerLines([toScene("Bonjour.", "")]), false);
  });

  it("retient une réplique dite par les deux personnages", () => {
    const scene = toScene("Joyeuses fêtes !", "Un bureau", undefined, "both");
    assert.equal(sceneSpeaker(scene), "both");
    assert.equal(isUnison(scene), true);
    assert.deepEqual(sceneSpeakers(scene), ["main", "partner"]);
    assert.deepEqual(sceneSpeakers(toScene("Bonjour.", "")), ["main"]);
    // Une réplique à deux voix fait parler le second personnage : le duo a de quoi se monter.
    assert.equal(hasPartnerLines([toScene("Bonjour.", ""), scene]), true);
  });

  it("valide le locuteur d'une modification manuelle", () => {
    const ok = validateScriptEdit({
      title: "Duo",
      scenes: [
        { spokenText: "Bonjour.", visualIntent: "", speaker: "main" },
        { spokenText: "À moi.", visualIntent: "", speaker: "partner" },
        { spokenText: "Ensemble !", visualIntent: "", speaker: "both" },
      ],
    });
    assert.equal(ok.ok, true);
    if (ok.ok) {
      assert.equal(ok.value.scenes[0]!.speaker, "main");
      assert.equal(ok.value.scenes[1]!.speaker, "partner");
      assert.equal(ok.value.scenes[2]!.speaker, "both");
    }

    const bad = validateScriptEdit({ title: "Duo", scenes: [{ spokenText: "Bonjour.", visualIntent: "", speaker: "ines" }] });
    assert.equal(bad.ok, false);
    if (!bad.ok) assert.match(bad.errors["scene-0"]!, /Locuteur inconnu/);
  });
});
