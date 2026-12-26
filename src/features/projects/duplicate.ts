// Copie d'un projet : tout ce qui est gratuit à reprendre, rien de ce qui a été payé ou monté.
import { LIMITS, type Project } from "./schema.ts";

const SUFFIX = " (copie)";

/** Titre de la copie, sans empiler les « (copie) » ni dépasser la limite d'un sujet. */
export function duplicateTopic(topic: string): string {
  const base = topic.endsWith(SUFFIX) ? topic.slice(0, -SUFFIX.length) : topic;
  return `${base.slice(0, LIMITS.topicMax - SUFFIX.length).trimEnd()}${SUFFIX}`;
}

/**
 * Champs de la copie. Le script garde son texte mais pas ses tokens : ils ont été payés une fois, par l'original.
 * Voix, vidéos, images, rendus et budget restent à l'original, avec leurs fichiers.
 */
export function duplicateFields(project: Project): Record<string, unknown> {
  const script = project.script ? { ...project.script } : null;
  if (script) delete script.usage;
  return {
    topic: duplicateTopic(project.topic),
    notes: project.notes,
    tone: project.tone,
    formats: project.formats,
    duration: project.duration,
    status: script ? "script_ready" : "draft",
    ...(script ? { script } : {}),
    appearance: project.appearance,
    partner: project.partner,
    animationPrompt: project.animationPrompt,
    showTitle: project.showTitle,
    showCaptions: project.showCaptions,
    ...(project.folderId ? { folderId: project.folderId } : {}),
  };
}
