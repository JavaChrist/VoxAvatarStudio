/** Encodage WAV PCM 16 bit mono : l'extrait micro devient un fichier accepté par le clone ElevenLabs. */

export const GUEST_VOICE_WAV_RATE = 16_000;
export const GUEST_VOICE_RECORD_MAX_SECONDS = 90;
export const GUEST_VOICE_RECORD_MIN_SECONDS = 8;

export function mixToMono(buffer: { numberOfChannels: number; length: number; getChannelData: (channel: number) => Float32Array }): Float32Array {
  const channels = buffer.numberOfChannels;
  const length = buffer.length;
  const out = new Float32Array(length);
  for (let c = 0; c < channels; c++) {
    const data = buffer.getChannelData(c);
    for (let i = 0; i < length; i++) out[i] = (out[i] ?? 0) + (data[i] ?? 0);
  }
  if (channels > 1) {
    for (let i = 0; i < length; i++) out[i] = (out[i] ?? 0) / channels;
  }
  return out;
}

export function downsample(samples: Float32Array, fromRate: number, toRate: number): Float32Array {
  if (fromRate <= 0 || toRate <= 0) return samples;
  if (fromRate === toRate) return samples;
  const ratio = fromRate / toRate;
  const length = Math.max(1, Math.floor(samples.length / ratio));
  const out = new Float32Array(length);
  for (let i = 0; i < length; i++) {
    const start = Math.floor(i * ratio);
    const end = Math.min(samples.length, Math.floor((i + 1) * ratio));
    let sum = 0;
    const count = Math.max(1, end - start);
    for (let j = start; j < start + count; j++) sum += samples[j] ?? 0;
    out[i] = sum / count;
  }
  return out;
}

export function encodeMonoWav(samples: Float32Array, sampleRate: number): ArrayBuffer {
  const dataBytes = samples.length * 2;
  const buffer = new ArrayBuffer(44 + dataBytes);
  const view = new DataView(buffer);
  const write = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i++) view.setUint8(offset + i, text.charCodeAt(i));
  };
  write(0, "RIFF");
  view.setUint32(4, 36 + dataBytes, true);
  write(8, "WAVE");
  write(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  write(36, "data");
  view.setUint32(40, dataBytes, true);
  let offset = 44;
  for (const sample of samples) {
    const clipped = Math.max(-1, Math.min(1, sample));
    view.setInt16(offset, clipped < 0 ? clipped * 0x8000 : clipped * 0x7fff, true);
    offset += 2;
  }
  return buffer;
}

export function recordingSecondsOk(seconds: number): boolean {
  return seconds >= GUEST_VOICE_RECORD_MIN_SECONDS && seconds <= GUEST_VOICE_RECORD_MAX_SECONDS;
}
