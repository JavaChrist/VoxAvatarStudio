import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  guestIdsOnProject,
  isElevenLabsVoiceId,
  mapElevenLabsVoiceFailure,
  parseElevenLabsVoiceList,
  parseGuestVoiceAssignment,
  parseGuestVoicePut,
} from "./guest-voice.ts";
import { downsample, encodeMonoWav, mixToMono, recordingSecondsOk } from "./guest-voice-wav.ts";

describe("voix des invités", () => {
  it("refuse un identifiant ElevenLabs trop court ou orné", () => {
    assert.equal(isElevenLabsVoiceId("abc"), false);
    assert.equal(isElevenLabsVoiceId("c38kUX8pkfYO2kHyqfFy"), true);
    assert.equal(isElevenLabsVoiceId("voice id"), false);
  });

  it("n'accepte une association que pour un invité du catalogue", () => {
    assert.deepEqual(parseGuestVoicePut({ voiceId: "c38kUX8pkfYO2kHyqfFy" }, "chris"), { ok: false, error: "not_a_guest" });
    assert.equal(parseGuestVoicePut({ voiceId: "short" }, "jules-1er").ok, false);
    assert.deepEqual(parseGuestVoicePut({ voiceId: "c38kUX8pkfYO2kHyqfFy" }, "jules-1er"), {
      ok: true,
      voiceId: "c38kUX8pkfYO2kHyqfFy",
    });
  });

  it("relit une fiche enregistrée et ignore un hôte", () => {
    const raw = { voiceId: "c38kUX8pkfYO2kHyqfFy", voiceName: "Jules", source: "ivc", updatedAt: "2026-12-27T12:00:00.000Z" };
    assert.equal(parseGuestVoiceAssignment(raw, "chris"), null);
    assert.deepEqual(parseGuestVoiceAssignment(raw, "jules-1er"), {
      characterId: "jules-1er",
      voiceId: "c38kUX8pkfYO2kHyqfFy",
      voiceName: "Jules",
      source: "ivc",
      updatedAt: "2026-12-27T12:00:00.000Z",
    });
  });

  it("encode un WAV mono que le clone peut sniff", () => {
    const wav = new Uint8Array(encodeMonoWav(new Float32Array([0, 0.5, -0.5]), 16_000));
    const ascii = (from: number, to: number) => String.fromCharCode(...wav.subarray(from, to));
    assert.equal(ascii(0, 4), "RIFF");
    assert.equal(ascii(8, 12), "WAVE");
    assert.equal(recordingSecondsOk(3), false);
    assert.equal(recordingSecondsOk(12), true);
    const stereo = mixToMono({
      numberOfChannels: 2,
      length: 2,
      getChannelData: (channel) => (channel === 0 ? new Float32Array([1, 0]) : new Float32Array([0, 1])),
    });
    assert.equal(stereo[0], 0.5);
    assert.equal(downsample(new Float32Array([1, 1, 0, 0]), 4, 2).length, 2);
  });

  it("lit la liste v1 ou v2 d'ElevenLabs", () => {
    assert.deepEqual(parseElevenLabsVoiceList({ voices: [{ voice_id: "c38kUX8pkfYO2kHyqfFy", name: "Chris" }] }), [
      { id: "c38kUX8pkfYO2kHyqfFy", name: "Chris" },
    ]);
    assert.deepEqual(parseElevenLabsVoiceList({}), []);
  });

  it("garde l'extrait https et ignore une URL dangereuse", () => {
    assert.deepEqual(
      parseElevenLabsVoiceList({
        voices: [
          {
            voice_id: "c38kUX8pkfYO2kHyqfFy",
            name: "Chris",
            preview_url: "https://cdn.example/chris.mp3",
            samples: [{ sample_id: "sampleA1" }],
          },
        ],
      }),
      [
        {
          id: "c38kUX8pkfYO2kHyqfFy",
          name: "Chris",
          previewUrl: "https://cdn.example/chris.mp3",
          sampleId: "sampleA1",
        },
      ],
    );
    assert.deepEqual(
      parseElevenLabsVoiceList({
        voices: [{ voice_id: "c38kUX8pkfYO2kHyqfFy", name: "Chris", preview_url: "javascript:alert(1)" }],
      }),
      [{ id: "c38kUX8pkfYO2kHyqfFy", name: "Chris" }],
    );
  });

  it("ne confond plus un 401 de droits avec un quota", () => {
    assert.equal(
      mapElevenLabsVoiceFailure(401, {
        detail: { status: "missing_permissions", code: "unauthorized", message: "missing the permission voices_write", request_id: "abc" },
      }).code,
      "permission",
    );
    assert.equal(mapElevenLabsVoiceFailure(400, { detail: { status: "voice_limit_reached" } }).code, "slots");
    assert.equal(mapElevenLabsVoiceFailure(400, { detail: { status: "can_not_use_instant_voice_cloning" } }).code, "plan");
    assert.equal(mapElevenLabsVoiceFailure(401, { detail: { status: "quota_exceeded" } }).code, "quota");
  });

  it("liste les invités du projet, une fois chacun", () => {
    const jules = { outfit: "jules-1er", pose: "standing" as const };
    const chris = { outfit: "polo-et-jean", pose: "standing" as const };
    assert.deepEqual(guestIdsOnProject(jules, chris), ["jules-1er"]);
    assert.deepEqual(guestIdsOnProject(jules, jules), ["jules-1er"]);
    assert.deepEqual(guestIdsOnProject(chris, null), []);
  });
});
