import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { Mp3Error, concatMp3, padMp3, readMp3, silenceMp3 } from "./mp3.ts";

// Trame MPEG-1 Layer III, 128 kbit/s, 44,1 kHz, stéréo : 417 octets, 1152 échantillons.
const FRAME_BYTES = 417;
const FRAME_SECONDS = 1152 / 44100;

/** Trame audio synthétique ; marque permet de la reconnaître après recollage. */
function frame(marque = 0): Buffer {
  const trame = Buffer.alloc(FRAME_BYTES);
  trame[0] = 0xff;
  trame[1] = 0xfb;
  trame[2] = 0x90;
  trame[3] = 0x00;
  trame[4] = marque;
  return trame;
}

/** Trame d'en-tête Xing : même forme, mais sans son. */
function xing(): Buffer {
  const trame = frame();
  trame.write("Xing", 4 + 32, "latin1");
  return trame;
}

/** Étiquette ID3v2 de taille donnée, écrite en syncsafe. */
function id3(size: number): Buffer {
  const tag = Buffer.alloc(10 + size);
  tag.write("ID3", 0, "latin1");
  tag[3] = 3;
  tag[6] = (size >> 21) & 0x7f;
  tag[7] = (size >> 14) & 0x7f;
  tag[8] = (size >> 7) & 0x7f;
  tag[9] = size & 0x7f;
  return tag;
}

describe("lecture d'un MP3", () => {
  it("ne garde que les trames audio et compte la durée exacte", () => {
    const mp3 = Buffer.concat([id3(100), xing(), frame(1), frame(2), frame(3), Buffer.from("TAG" + "x".repeat(125), "latin1")]);
    const part = readMp3(mp3);
    assert.equal(part.frames, 3);
    assert.equal(part.audio.length, 3 * FRAME_BYTES);
    assert.ok(Math.abs(part.seconds - 3 * FRAME_SECONDS) < 1e-9);
    // Les trames gardent leur ordre, l'en-tête Xing est parti.
    assert.deepEqual([part.audio[4], part.audio[FRAME_BYTES + 4], part.audio[2 * FRAME_BYTES + 4]], [1, 2, 3]);
  });

  it("accepte un MP3 sans étiquette ni trame d'en-tête", () => {
    const part = readMp3(Buffer.concat([frame(7), frame(8)]));
    assert.equal(part.frames, 2);
    assert.equal(part.audio[4], 7);
  });

  it("refuse un fichier sans trame audio", () => {
    assert.throws(() => readMp3(Buffer.concat([id3(10), Buffer.alloc(50)])), Mp3Error);
  });
});

describe("recollage de plusieurs MP3", () => {
  it("met les trames bout à bout et rend la durée de chaque partie", () => {
    const premier = Buffer.concat([id3(32), xing(), frame(1), frame(1)]);
    const second = Buffer.concat([frame(2), frame(2), frame(2)]);
    const recolle = concatMp3([premier, second]);

    assert.equal(recolle.parts.length, 2);
    assert.deepEqual(
      recolle.parts.map((part) => part.frames),
      [2, 3],
    );
    assert.equal(recolle.audio.length, 5 * FRAME_BYTES);
    assert.ok(Math.abs(recolle.seconds - 5 * FRAME_SECONDS) < 1e-9);
    // La deuxième partie commence là où la première finit.
    assert.equal(recolle.audio[2 * FRAME_BYTES + 4], 2);
  });

  it("ne renvoie rien à recoller pour une liste vide", () => {
    const recolle = concatMp3([]);
    assert.equal(recolle.audio.length, 0);
    assert.equal(recolle.seconds, 0);
  });
});

describe("silence de remplissage", () => {
  it("rend des trames muettes au format du MP3, arrondi à la trame supérieure", () => {
    const part = readMp3(Buffer.concat([frame(1), frame(2)]));
    const silence = silenceMp3(part, 2.5 * FRAME_SECONDS);

    assert.equal(silence.frames, 3);
    assert.equal(silence.audio.length, 3 * FRAME_BYTES);
    // En-tête recopié, bit de protection posé, et plus rien derrière : le décodeur ne rend aucun son.
    assert.deepEqual([...silence.audio.subarray(0, 4)], [0xff, 0xfb, 0x90, 0x00]);
    assert.ok(silence.audio.subarray(4, FRAME_BYTES).every((octet) => octet === 0));
  });

  it("ne rend aucune trame pour une durée nulle ou négative", () => {
    const part = readMp3(frame(1));
    assert.equal(silenceMp3(part, 0).frames, 0);
    assert.equal(silenceMp3(part, -1).frames, 0);
  });

  it("complète une piste jusqu'à la durée voulue et laisse tranquille celle qui l'atteint", () => {
    const part = readMp3(Buffer.concat([frame(1), frame(2)]));
    const complete = padMp3(part, 4 * FRAME_SECONDS);

    assert.equal(complete.frames, 4);
    assert.ok(Math.abs(complete.seconds - 4 * FRAME_SECONDS) < 1e-9);
    // Les trames d'origine restent en tête.
    assert.deepEqual([complete.audio[4], complete.audio[FRAME_BYTES + 4]], [1, 2]);
    assert.equal(padMp3(part, 2 * FRAME_SECONDS), part);
    assert.equal(padMp3(part, FRAME_SECONDS), part);
  });
});
