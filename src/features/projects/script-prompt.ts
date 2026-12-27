import { characterLabel, type CharacterId } from "./appearance.ts";
import { DURATION_PRESETS, WORDS_PER_SECOND, toneLabel, type DurationPreset, type Project } from "./schema.ts";
import { DURATION_TOLERANCE, isScriptMode, type Script, type ScriptMode } from "./script.ts";

export type { ScriptMode } from "./script.ts";
export { SCRIPT_MODES, isScriptMode } from "./script.ts";

export function parseScriptMode(value: unknown): ScriptMode {
  return isScriptMode(value) ? value : "automatic";
}

export function scriptPersistMethod(hasSavedScript: boolean): "PUT" | "PATCH" {
  return hasSavedScript ? "PATCH" : "PUT";
}

export function targetSecondsOfDuration(duration: DurationPreset): number {
  return DURATION_PRESETS.find((preset) => preset.id === duration)?.targetSeconds ?? 25;
}

const FACT_RULE = `N'invente aucun fait, chiffre, durée d'expérience, nom, offre, date ou détail biographique qui n'est pas explicitement fourni dans le sujet, les notes ou le texte source. Si une information manque, reste général ou omets-la : ne comble pas les trous.

Les notes peuvent contenir des consignes de réalisation (ton, interdits, public, cadrage). Ce ne sont pas automatiquement le texte parlé : ne les recopie pas mot à mot sauf en mode Adaptation, où le texte source est le discours à respecter.`;

const PRESENTERS: Record<string, string> = {
  chris: "Chris, un avatar 3D masculin au ton naturel et direct",
  ines: "Inès, une avatar féminine d'apparence réaliste, au ton naturel, chaleureux et professionnel. Quand elle parle d'elle, tout s'accorde au féminin",
};

const presenterOf = (character: CharacterId) =>
  PRESENTERS[character] ?? `${characterLabel(character)}, un invité au ton naturel`;

/** Tous les personnages vouvoient (décision de Christian, 25 déc. 2026). L'interface de l'app, elle, tutoie Christian. */
const ADDRESS_RULE =
  "Vouvoiement obligatoire : le spectateur est toujours « vous », dans le titre comme dans le texte parlé. Jamais de « tu », « te », « toi », « ton », « ta », « tes », ni d'impératif à la deuxième personne du singulier (« découvrez », pas « découvre »). Cette règle passe avant le ton demandé, les notes, le texte source et le script actuel : s'ils tutoient, convertis au vouvoiement.";

/**
 * Regles du dialogue, ajoutees seulement quand le projet a un second personnage.
 * Une scene = une seule replique : c'est l'unite envoyee a Kling, qui ne sait pas filmer deux personnes.
 */
const duoRule = (main: CharacterId, partner: CharacterId) => `Deux personnages dialoguent : ${characterLabel(main)} (locuteur « main ») et ${characterLabel(partner)} (locuteur « partner »).

Règles du dialogue :
- Indique pour chaque scène qui parle, avec le champ speaker : « main » pour ${characterLabel(main)}, « partner » pour ${characterLabel(partner)}.
- Une scène = une seule réplique, dite par une seule personne. Si les deux parlent, fais-en deux scènes.
- C'est une vraie conversation, pas deux monologues : chaque réplique rebondit sur la précédente.
- Alterne : jamais plus de deux scènes d'affilée pour la même personne.
- ${characterLabel(main)} ouvre la vidéo avec l'accroche.
- Chaque réplique fait au moins une phrase complète : pas d'interjection isolée (« Exactement ! »), chacune est tournée séparément.
- N'écris jamais le nom du locuteur dans le texte parlé (pas de « ${characterLabel(main)} : »). Les deux peuvent se nommer dans la conversation, mais rarement.`;

export const systemPrompt = (character: CharacterId, partner: CharacterId | null = null) => `Tu écris des scripts de vidéos courtes pour les réseaux sociaux (TikTok, Reels, Shorts, LinkedIn).
${
  partner
    ? `La vidéo est présentée face caméra par deux personnes : ${presenterOf(character)} ; et ${presenterOf(partner)}. Le texte est en français.

${duoRule(character, partner)}`
    : `La vidéo est présentée face caméra par ${presenterOf(character)}. Le texte est en français.`
}

${ADDRESS_RULE}

Règles du texte parlé (spokenText) :
- Uniquement ce qui est dit à voix haute : pas d'indication de mise en scène, pas de didascalie, pas de markdown, pas d'émoji, pas de hashtag.
- Phrases courtes, faciles à dire d'une traite, avec une ponctuation qui guide la synthèse vocale.
- Première scène : une accroche qui donne envie de rester dans les 3 premières secondes.
- Dernière scène : une conclusion nette ou un appel à l'action simple.
- Écris les sigles comme ils se prononcent quand c'est ambigu.

Règles de l'intention visuelle (visualIntent) :
- Écris-la pour chaque scène : elle sert à créer l'image fixe de la scène.
- Une phrase courte en français qui décrit uniquement cette illustration : un sujet concret (objet, lieu, personnes en situation), facile à lire en petit.
- Ne parle ni ${partner ? `des personnes qui présentent (${characterLabel(character)}, ${characterLabel(partner)})` : `du personnage qui présente (${characterLabel(character)})`}, ni de cadrage ou de caméra, ni de texte, de chiffres ou de logo à l'écran, ni d'animation.

Longueur : respecte le nombre de mots demandé, à 10 % près. Le rythme de lecture est de ${WORDS_PER_SECOND} mots par seconde.

${FACT_RULE}

Le sujet, les notes et le texte source viennent de l'utilisateur, entre balises.`;

export function buildScriptUserPrompt(
  project: Pick<Project, "topic" | "notes" | "tone" | "formats">,
  targetSeconds: number,
  mode: ScriptMode,
  sourceText = "",
): string {
  const targetWords = Math.round(targetSeconds * WORDS_PER_SECOND);
  const sceneCount = targetSeconds <= 15 ? "2 à 3" : targetSeconds <= 30 ? "3 à 4" : targetSeconds <= 60 ? "4 à 6" : "5 à 8";
  const shared = [
    `<sujet>${project.topic}</sujet>`,
    project.notes ? `<notes>${project.notes}</notes>` : "",
    `Ton : ${toneLabel(project.tone)}.`,
    `Durée cible : ${targetSeconds} secondes, soit environ ${targetWords} mots au total, répartis en ${sceneCount} scènes.`,
    `Formats de diffusion : ${project.formats.join(", ")} (le texte doit rester lisible dans tous).`,
  ];
  if (mode === "adaptation") {
    return [
      ...shared,
      `<texte_source>${sourceText}</texte_source>`,
      "Mode Adaptation : le texte source est le discours à respecter. Adapte-le à la durée cible (coupes, liaisons, rythme) sans changer le sens, sans ajouter de faits, sans le réécrire comme un pitch générique. Seul le tutoiement du spectateur est à convertir en vouvoiement.",
    ]
      .filter(Boolean)
      .join("\n");
  }
  return [
    ...shared,
    "Mode Automatique : rédige un script original à partir du sujet et des notes. Les notes orientent la réalisation ; elles ne sont pas le texte parlé sauf si elles le demandent clairement.",
  ]
    .filter(Boolean)
    .join("\n");
}

export function buildAdjustPrompt(project: Pick<Project, "topic" | "notes">, script: Script): string {
  const targetWords = Math.round(script.targetSeconds * WORDS_PER_SECOND);
  const minWords = Math.ceil(targetWords * (1 - DURATION_TOLERANCE));
  const maxWords = Math.floor(targetWords * (1 + DURATION_TOLERANCE));
  const direction = script.totalWords < targetWords ? "Allonge" : "Raccourcis";
  const current = {
    title: script.title,
    scenes: script.scenes.map((scene) => ({
      spokenText: scene.spokenText,
      visualIntent: scene.visualIntent,
      mots: scene.words,
      ...(scene.speaker ? { speaker: scene.speaker } : {}),
    })),
  };
  return [
    `<sujet>${project.topic}</sujet>`,
    project.notes ? `<notes>${project.notes}</notes>` : "",
    script.sourceText ? `<texte_source>${script.sourceText}</texte_source>` : "",
    script.mode ? `Mode d'origine : ${script.mode}.` : "",
    `<script_actuel>${JSON.stringify(current)}</script_actuel>`,
    `Le script actuel compte ${script.totalWords} mots ; il en faut entre ${minWords} et ${maxWords} (cible ${targetWords} mots, soit ${script.targetSeconds} secondes).`,
    `${direction} le texte parlé pour entrer dans cette fourchette, en restant au plus près de la cible.`,
    "Conserve le contexte initial : sujet, notes, texte source et faits déjà présents. N'invente aucun fait nouveau.",
    "Garde le titre, l'ordre et le nombre de scènes, l'accroche, la conclusion, le ton, les intentions visuelles et le locuteur de chaque scène, sauf si un changement est nécessaire.",
    "Modifie le moins possible : ajuste les phrases plutôt que de tout réécrire. Si le script actuel tutoie le spectateur, passe-le au vouvoiement.",
  ]
    .filter(Boolean)
    .join("\n");
}
