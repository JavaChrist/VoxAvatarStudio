import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { formatSubtitles, readAlignment, subtitleCues } from "./subtitles.ts";
import { joinSceneVoices, type Alignment } from "./voice.ts";

/** Voix de test : 0,1 s par caractère. */
function speak(text: string): { alignment: Alignment; seconds: number } {
  const characters = [...text];
  return {
    alignment: {
      characters,
      character_start_times_seconds: characters.map((_, index) => index / 10),
      character_end_times_seconds: characters.map((_, index) => (index + 1) / 10),
    },
    seconds: characters.length / 10,
  };
}
const cuesOf = (...scenes: string[]) => subtitleCues(joinSceneVoices(scenes.map(speak)).alignment);
const flat = (text: string) => text.replaceAll("\n", " ");

describe("sous-titres de la voix", () => {
  it("fait un sous-titre par phrase et garde la ponctuation française avec son mot", () => {
    const cues = cuesOf("Votre site est lent ? Vos clients partent.");
    assert.deepEqual(cues.map((cue) => cue.text), ["Votre site est lent ?", "Vos clients partent."]);
    assert.equal(cues[0]!.start, 0);
    assert.equal(cues[1]!.start, 2.2);
  });

  it("colle un guillemet ouvrant au mot qui suit", () => {
    assert.deepEqual(cuesOf("Dites « bonjour » à tous.").map((cue) => cue.text), ["Dites « bonjour » à tous."]);
    assert.deepEqual(cuesOf("Fini. « Bonjour » dit-il.").map((cue) => cue.text), ["Fini.", "« Bonjour » dit-il."]);
  });

  it("ne met jamais deux scènes dans le même sous-titre, même sans point final", () => {
    assert.deepEqual(cuesOf("Première scène", "Seconde scène").map((cue) => cue.text), ["Première scène", "Seconde scène"]);
  });

  it("coupe une phrase longue en morceaux de deux lignes au plus, sans perdre un mot", () => {
    const text =
      "Chaque seconde d'attente supplémentaire sur votre page d'accueil vous coûte des ventes, des contacts et une partie de la confiance que vos clients vous accordent.";
    const cues = cuesOf(text);
    assert.equal(cues.map((cue) => flat(cue.text)).join(" "), text);
    for (const cue of cues) {
      assert.ok(flat(cue.text).length <= 84);
      assert.ok(flat(cue.text).length > 30);
      assert.ok(cue.text.split("\n").length <= 2);
    }
  });

  it("garde des temps croissants, sans chevauchement", () => {
    const cues = cuesOf("Oui. Non. Peut-être.", "Fin.");
    cues.forEach((cue, index) => {
      assert.ok(cue.end > cue.start);
      if (cues[index + 1]) assert.ok(cue.end <= cues[index + 1]!.start);
    });
  });

  it("écrit un SRT et un VTT", () => {
    const cues = [{ start: 3661.5, end: 3662.0004, text: "A < B & C" }];
    assert.equal(formatSubtitles(cues, "srt"), "1\n01:01:01,500 --> 01:01:02,000\nA < B & C\n");
    assert.equal(formatSubtitles(cues, "vtt"), "WEBVTT\n\n1\n01:01:01.500 --> 01:01:02.000\nA &lt; B &amp; C\n");
  });

  it("refuse un alignement illisible", () => {
    assert.equal(readAlignment(null), null);
    assert.equal(readAlignment({ characters: ["a"], character_start_times_seconds: [], character_end_times_seconds: [] }), null);
  });
});
