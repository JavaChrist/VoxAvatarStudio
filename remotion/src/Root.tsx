import { Composition } from "remotion";
import "./fonts";
import { FORMATS, FPS, Short, calculateShortMetadata, type ShortProps } from "./Short";
import { Montage, MONTAGE_FORMATS, MONTAGE_FPS, calculateMontageMetadata, type MontageProps } from "./Montage";

// Valeurs par défaut pour le Studio : fichiers locaux de public/input (non versionnés).
const defaultProps: ShortProps = {
  format: "9:16",
  title: "Titre de la vidéo",
  avatar: "input/avatar.webm",
  audio: "input/voice.mp3",
  alignment: "input/voice-alignment.json",
  durationSeconds: 10,
};

const defaultMontage: MontageProps = {
  format: "16:9",
  durationSeconds: 10,
  showCaptions: true,
  backdrop: "gradient",
  solidColor: null,
  items: [],
};

export function Root() {
  return (
    <>
      <Composition
        id="Short"
        component={Short}
        defaultProps={defaultProps}
        calculateMetadata={calculateShortMetadata}
        width={FORMATS["9:16"].width}
        height={FORMATS["9:16"].height}
        fps={FPS}
        durationInFrames={FPS * defaultProps.durationSeconds}
      />
      <Composition
        id="Montage"
        component={Montage}
        defaultProps={defaultMontage}
        calculateMetadata={calculateMontageMetadata}
        width={MONTAGE_FORMATS["16:9"].width}
        height={MONTAGE_FORMATS["16:9"].height}
        fps={MONTAGE_FPS}
        durationInFrames={MONTAGE_FPS * defaultMontage.durationSeconds}
      />
    </>
  );
}
