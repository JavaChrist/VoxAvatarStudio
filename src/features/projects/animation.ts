// Instructions d'animation envoyées à Kling AI Avatar v2 Pro (paramètre optionnel prompt).
// Contrat vérifié le 2026-12-06 : fal.ai/models/fal-ai/kling-video/ai-avatar/v2/pro/api
// prompt est une chaîne optionnelle, valeur par défaut « . ». Le schéma OpenAPI ne fixe pas de longueur maximale.
import {
  CHARACTERS,
  CHARACTER_IDENTITIES,
  characterLabel,
  type CharacterId,
  type Framing,
  type Pose,
} from "./appearance.ts";

/** Plafond du champ saisi. Le schéma fal ne documente pas de maximum ; le prompt envoyé reste sous 2500 caractères. */
export const ANIMATION_PROMPT_MAX = 2000;
export const KLING_PROMPT_MAX = 2500;

export const ANIMATION_GESTURES = ["natural", "welcome", "left", "right", "both", "custom"] as const;
export type AnimationGesture = (typeof ANIMATION_GESTURES)[number];

export const ANIMATION_GESTURE_LABELS: Record<AnimationGesture, string> = {
  natural: "Naturelle",
  welcome: "Accueil",
  left: "Présentation vers la gauche du spectateur",
  right: "Présentation vers la droite du spectateur",
  both: "Explication avec les deux mains",
  custom: "Personnalisée",
};

const presets = (name: string): Record<Exclude<AnimationGesture, "custom">, string> => ({
  natural: "Gestuelle naturelle et discrète, mains au repos ou petits gestes de conversation.",
  welcome: `${name} accueille le spectateur, un geste d'accueil calme, une main levée brièvement.`,
  left: `${name} présente quelque chose vers la gauche du spectateur, en indiquant cette direction avec une main.`,
  right: `${name} présente quelque chose vers la droite du spectateur, en indiquant cette direction avec une main.`,
  both: `${name} explique avec les deux mains, gestes ouverts et calmes.`,
});

const PRESETS = Object.fromEntries(CHARACTERS.map((id) => [id, presets(characterLabel(id))])) as Record<
  string,
  ReturnType<typeof presets>
>;

const presetsFor = (character: CharacterId) => PRESETS[character] ?? presets(characterLabel(character));

export const animationPresetText = (gesture: AnimationGesture, character: CharacterId = "chris"): string =>
  gesture === "custom" ? "" : presetsFor(character)[gesture];

/** Une vidéo sans ce champ correspond à une instruction vide. */
export const sameAnimationPrompt = (stored: string | null | undefined, current: string) => (stored ?? "") === current.trim();

/** Vide, ou le texte nettoyé. Null si ce n'est pas une chaîne ou si elle dépasse le plafond. */
export function readAnimationPrompt(value: unknown): string | null {
  if (value == null) return "";
  if (typeof value !== "string") return null;
  const text = value.trim();
  if (text.length > ANIMATION_PROMPT_MAX) return null;
  return text;
}

/** Gestuelle dont le texte correspond au champ, ou Personnalisée s'il a été modifié. */
export function gestureForPrompt(text: string): AnimationGesture | "" {
  const trimmed = text.trim();
  if (!trimmed) return "";
  const match = ANIMATION_GESTURES.find(
    (gesture) => gesture !== "custom" && CHARACTERS.some((id) => presetsFor(id)[gesture] === trimmed),
  );
  return match ?? "custom";
}

/** Un préréglage écrit pour un autre personnage est repris avec le bon prénom ; un texte personnalisé reste tel quel. */
export function animationPromptFor(text: string, character: CharacterId): string {
  const gesture = gestureForPrompt(text);
  return gesture && gesture !== "custom" ? animationPresetText(gesture, character) : text.trim();
}

const IDENTITY: Record<string, string> = {
  chris: "Conserver l'identité exacte de Chris, le style 3D actuel, le visage, les lunettes, les cheveux et la barbe.",
  ines: "Conserver l'identité exacte d'Inès, le rendu réaliste actuel, le visage, les lunettes, les longs cheveux bouclés et les bijoux.",
  ...CHARACTER_IDENTITIES,
};

const identityOf = (character: CharacterId) =>
  IDENTITY[character] ??
  `Conserver l'identité exacte de ${characterLabel(character)}, le visage, la coiffure et la tenue.`;

/** Consignes ajoutées seulement lorsqu'une instruction est saisie. La pose assise ne devient pas un plan en pied. */
export function animationConservation(pose: Pose | undefined, framing: Framing | undefined, character: CharacterId = "chris"): string {
  const name = characterLabel(character);
  const framingLine =
    framing === "full"
      ? "Conserver le cadrage en pied de l'image de référence."
      : `Conserver exactement le cadrage de l'image de référence. Ne pas passer en plein pied et ne pas faire lever ${name}.`;
  return [
    identityOf(character),
    "Conserver la tenue et les proportions du corps.",
    framingLine,
    !pose || pose === "standing"
      ? ""
      : `${name} reste assis${character === "ines" ? "e" : ""}${pose === "desk" ? " à son bureau" : ""}.`,
    "Caméra fixe. Fond vert stable, uniforme, sans ombre ni décor.",
  ]
    .filter(Boolean)
    .join(" ");
}

/**
 * Prompt fal. Null si aucune instruction : la requête ne doit alors pas contenir le champ,
 * et Kling garde son comportement actuel (prompt par défaut « . »).
 */
export function klingAvatarPrompt(
  instructions: string,
  appearance: { pose?: Pose; framing?: Framing; character?: CharacterId } | null,
): string | null {
  const character = appearance?.character ?? "chris";
  const text = animationPromptFor(instructions, character);
  if (!text) return null;
  return `${text} ${animationConservation(appearance?.pose, appearance?.framing, character)}`;
}

