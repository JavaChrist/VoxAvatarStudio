import type { ResolveStatus } from "../projects/media.ts";

const MESSAGES: Record<Exclude<ResolveStatus, "ok">, { title: string; body: string }> = {
  invalid_ref: { title: "Référence invalide", body: "Ce média ne peut pas être utilisé tel quel." },
  source_unavailable: { title: "Média non autorisé", body: "Cette ressource n'est pas accessible depuis ce compte." },
  media_unbound: { title: "Média absent", body: "Le fichier n'est plus rattaché au projet." },
  file_missing: { title: "Média absent", body: "Le fichier n'existe plus dans le stockage." },
  incompatible: { title: "Média incompatible", body: "Ce fichier ne correspond pas au type de clip." },
  media_replaced: {
    title: "Média remplacé",
    body: "Une nouvelle version est disponible. Accepte-la explicitement ou choisis un autre fichier. Rien n'est substitué tout seul.",
  },
  generation_unavailable: {
    title: "Génération invérifiable",
    body: "L'empreinte enregistrée n'a pas pu être confirmée. Le clip est conservé.",
  },
  storage_unavailable: { title: "Erreur Storage temporaire", body: "Le stockage n'a pas répondu. Réessaie dans un instant." },
};

export function diagnoseResolve(status: ResolveStatus): { title: string; body: string } | null {
  if (status === "ok") return null;
  return MESSAGES[status];
}

export function diagnoseVoiceStale(stale: boolean | undefined): string | null {
  return stale ? "Cette voix est périmée par rapport au script du projet source. Elle n'est pas régénérée." : null;
}

export function diagnoseLibraryItem(reason: string | undefined): { title: string; body: string } | null {
  if (!reason) return null;
  return { title: "Média non utilisable", body: reason };
}
