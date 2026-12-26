// Recollage de MP3 (MPEG Layer III) sans réencodage : la voix est synthétisée scène par scène.
// On ne garde que les trames audio, sans les étiquettes (ID3) ni la trame d'en-tête (Xing / Info / VBRI),
// et on les met bout à bout. La durée exacte vient du nombre de trames, jamais des horodatages :
// c'est elle qui donne le décalage de la scène suivante, sinon l'alignement dérive.
// Chaque partie garde son propre silence d'encodage : la jonction laisse une courte respiration entre les scènes.

/** Trames audio d'un MP3, sans étiquette, avec sa durée exacte. */
export interface Mp3Part {
  audio: Buffer;
  frames: number;
  seconds: number;
}

const BITRATES_V1_L3 = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 0];
const BITRATES_V2_L3 = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160, 0];
const SAMPLE_RATES = [44100, 48000, 32000, 0];

interface FrameHeader {
  /** Longueur de la trame en octets, en-tête compris. */
  length: number;
  /** Échantillons portés par la trame. */
  samples: number;
  sampleRate: number;
  /** Taille du bloc d'information latérale, où se trouve la marque Xing / Info. */
  sideInfo: number;
}

/** En-tête de trame Layer III à cette position, ou null si ce n'en est pas une. */
function frameHeader(buffer: Buffer, offset: number): FrameHeader | null {
  if (offset + 4 > buffer.length) return null;
  const a = buffer[offset]!;
  const b = buffer[offset + 1]!;
  const c = buffer[offset + 2]!;
  const d = buffer[offset + 3]!;
  if (a !== 0xff || (b & 0xe0) !== 0xe0) return null;
  const version = (b >> 3) & 0x03; // 3 : MPEG-1, 2 : MPEG-2, 0 : MPEG-2.5, 1 : réservé
  const layer = (b >> 1) & 0x03; // 1 : Layer III
  if (layer !== 1 || version === 1) return null;
  const bitrateIndex = (c >> 4) & 0x0f;
  const rateIndex = (c >> 2) & 0x03;
  const padding = (c >> 1) & 0x01;
  if (bitrateIndex === 0 || bitrateIndex === 15 || rateIndex === 3) return null;
  const mpeg1 = version === 3;
  const bitrate = (mpeg1 ? BITRATES_V1_L3 : BITRATES_V2_L3)[bitrateIndex]!;
  const sampleRate = SAMPLE_RATES[rateIndex]! / (mpeg1 ? 1 : version === 2 ? 2 : 4);
  const samples = mpeg1 ? 1152 : 576;
  const mono = ((d >> 6) & 0x03) === 3;
  return {
    length: Math.floor(((samples / 8) * bitrate * 1000) / sampleRate) + padding,
    samples,
    sampleRate,
    sideInfo: mpeg1 ? (mono ? 17 : 32) : mono ? 9 : 17,
  };
}

/** Longueur de l'étiquette ID3v2 en tête du fichier, 0 s'il n'y en a pas. */
function id3Length(buffer: Buffer): number {
  if (buffer.length < 10 || buffer.toString("latin1", 0, 3) !== "ID3") return 0;
  const size = ((buffer[6]! & 0x7f) << 21) | ((buffer[7]! & 0x7f) << 14) | ((buffer[8]! & 0x7f) << 7) | (buffer[9]! & 0x7f);
  const footer = (buffer[5]! & 0x10) !== 0 ? 10 : 0;
  return 10 + size + footer;
}

/** Vrai si la trame ne porte pas de son : en-tête Xing / Info / VBRI ajouté par l'encodeur. */
function isHeaderFrame(buffer: Buffer, offset: number, header: FrameHeader): boolean {
  const at = offset + 4 + header.sideInfo;
  const tag = buffer.toString("latin1", at, at + 4);
  return tag === "Xing" || tag === "Info" || buffer.toString("latin1", offset + 36, offset + 40) === "VBRI";
}

/** Erreur de lecture d'un MP3 : jamais le détail du fournisseur. */
export class Mp3Error extends Error {}

/** Trames audio d'un MP3, sans étiquette ni trame d'en-tête, avec leur durée exacte. */
export function readMp3(buffer: Buffer): Mp3Part {
  let offset = id3Length(buffer);
  // Synchronisation : on avance jusqu'à la première trame.
  while (offset < buffer.length && !frameHeader(buffer, offset)) offset += 1;

  const pieces: Buffer[] = [];
  let frames = 0;
  let samples = 0;
  let sampleRate = 0;
  let first = true;
  // On s'arrête à la première position qui n'est plus une trame : étiquette de queue (ID3v1, APE) ou fin du fichier.
  for (let header = frameHeader(buffer, offset); header; header = frameHeader(buffer, offset)) {
    if (offset + header.length > buffer.length) break;
    if (first && isHeaderFrame(buffer, offset, header)) {
      first = false;
      offset += header.length;
      continue;
    }
    first = false;
    pieces.push(buffer.subarray(offset, offset + header.length));
    frames += 1;
    samples += header.samples;
    sampleRate = header.sampleRate;
    offset += header.length;
  }

  if (frames === 0 || sampleRate === 0) throw new Mp3Error("MP3 sans trame audio");
  return { audio: Buffer.concat(pieces), frames, seconds: samples / sampleRate };
}

/** Met bout à bout des parties déjà lues. */
export const joinMp3 = (parts: readonly Mp3Part[]): Mp3Part => ({
  audio: Buffer.concat(parts.map((part) => part.audio)),
  frames: parts.reduce((total, part) => total + part.frames, 0),
  seconds: parts.reduce((total, part) => total + part.seconds, 0),
});

/** Met bout à bout plusieurs MP3 et renvoie chaque partie avec sa durée exacte. */
export function concatMp3(buffers: Buffer[]): { audio: Buffer; parts: Mp3Part[]; seconds: number } {
  const parts = buffers.map(readMp3);
  return { ...joinMp3(parts), parts };
}

/**
 * Trames muettes au format de ce MP3 : l'en-tête de sa première trame recopié, bit de protection forcé
 * (donc pas de CRC derrière l'en-tête), et tout le reste à zéro, ce que le décodeur rend en silence.
 * Arrondi à la trame supérieure : une trame vaut 1152 échantillons, soit 26 ms en 44,1 kHz.
 */
export function silenceMp3(part: Mp3Part, seconds: number): Mp3Part {
  const header = frameHeader(part.audio, 0);
  if (!header) throw new Mp3Error("MP3 sans trame audio");
  const frameSeconds = header.samples / header.sampleRate;
  // Marge d'un millionième de trame : une durée déjà juste ne gagne pas une trame de plus.
  const frames = seconds > 0 ? Math.ceil(seconds / frameSeconds - 1e-6) : 0;
  const frame = Buffer.alloc(header.length);
  part.audio.copy(frame, 0, 0, 4);
  frame[1] = frame[1]! | 0x01;
  const audio = Buffer.alloc(header.length * frames);
  for (let index = 0; index < frames; index += 1) frame.copy(audio, index * header.length);
  return { audio, frames, seconds: frames * frameSeconds };
}

/** Complète un MP3 par du silence jusqu'à cette durée ; renvoyé tel quel s'il l'atteint déjà. */
export const padMp3 = (part: Mp3Part, seconds: number): Mp3Part =>
  seconds > part.seconds ? joinMp3([part, silenceMp3(part, seconds - part.seconds)]) : part;
