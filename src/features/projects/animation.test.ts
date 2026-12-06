import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { animationConservation, animationPresetText, gestureForPrompt, klingAvatarPrompt, readAnimationPrompt, sameAnimationPrompt, ANIMATION_PROMPT_MAX } from "./animation.ts";
import { avatarJustFinished } from "./avatar-refresh.ts";

describe("instructions d'animation", () => {
  it("n'envoie aucun prompt quand le champ est vide", () => {
    assert.equal(klingAvatarPrompt("  ", { pose: "seated" }), null);
    assert.equal(readAnimationPrompt(undefined), "");
  });

  it("ajoute la conservation sans imposer le plein pied à une pose assise", () => {
    const seated = klingAvatarPrompt("Un salut.", { pose: "seated" });
    assert.ok(seated?.startsWith("Un salut."));
    assert.match(seated ?? "", /reste assis/);
    assert.match(seated ?? "", /Ne pas passer en plein pied/);
    const standing = animationConservation("standing", "full");
    assert.match(standing, /cadrage en pied/);
    assert.doesNotMatch(standing, /Ne pas passer en plein pied/);
  });

  it("reconnaît un préréglage et une instruction modifiée", () => {
    assert.equal(gestureForPrompt(animationPresetText("left")), "left");
    assert.equal(gestureForPrompt("un geste à moi"), "custom");
    assert.equal(gestureForPrompt(""), "");
  });

  it("refuse un texte trop long et marque la vidéo périmée si l'instruction change", () => {
    assert.equal(readAnimationPrompt("x".repeat(ANIMATION_PROMPT_MAX + 1)), null);
    assert.equal(sameAnimationPrompt(undefined, ""), true);
    assert.equal(sameAnimationPrompt("Un salut.", ""), false);
    assert.equal(sameAnimationPrompt("Un salut.", "Un salut."), true);
    assert.equal(sameAnimationPrompt("Un salut.", "Autre geste."), false);
    assert.equal(avatarJustFinished({ "9:16": { state: "running" } }, { "9:16": { format: "9:16", state: "done" } }), true);
    assert.equal(avatarJustFinished({ "9:16": { state: "done" } }, { "9:16": { format: "9:16", state: "done" } }), false);
  });
});
