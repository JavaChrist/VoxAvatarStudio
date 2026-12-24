"use client";

import { useState, useTransition } from "react";
import Image from "next/image";
import { useRouter } from "next/navigation";
import { LoaderCircle, Plus, RefreshCw, UserRound } from "lucide-react";
import {
  CHARACTER_LABELS,
  POSE_LABELS,
  appearanceCharacter,
  outfitById,
  outfitPose,
  sameAppearance,
  type Appearance,
} from "@/features/projects/appearance";
import { OutfitDialog } from "@/features/projects/OutfitDialog";
import { hasActiveAvatar, isAvatarOtherAppearance, type AvatarVideos } from "@/features/projects/video";
import { useModal } from "@/ui/modal/ModalProvider";

/** Messages affichés pour chaque code d'erreur renvoyé par l'API. */
const APPEARANCE_ERRORS: Record<string, string> = {
  pose_invalid: "Cette pose n'existe pas.",
  outfit_invalid: "Cette tenue n'existe plus. Recharge la page.",
  pose_unavailable: "Cette tenue n'existe pas dans cette pose.",
  video_in_progress: "Une vidéo est en cours. Attends qu'elle soit terminée pour changer de personnage ou de tenue.",
  not_found: "Ce projet n'existe plus.",
  conflict: "Le projet a été modifié ailleurs. Recharge la page puis choisis à nouveau la tenue.",
};

const card =
  "flex h-40 w-full cursor-pointer overflow-hidden rounded-lg border transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-not-allowed";

interface Props {
  projectId: string;
  updatedAt: string;
  /** Personnage, tenue et pose du projet ; null : projet neuf, la carte est vide. */
  appearance: Appearance | null;
  avatars: AvatarVideos;
}

/**
 * Personnage, tenue et pose pour ce projet : une seule carte, qui ouvre le choix.
 * Gratuit, mais une vidéo faite avec une autre apparence est à refaire.
 */
export function CharacterPanel({ projectId, updatedAt, appearance, avatars }: Props) {
  const router = useRouter();
  const modal = useModal();
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState<Appearance | null>(null);
  // Vrai tant que la page n'a pas relu le projet après un enregistrement.
  const [refreshing, startRefresh] = useTransition();
  const busy = hasActiveAvatar(avatars);
  const pending = saving !== null || refreshing;

  /** Applique le choix fait dans la fenêtre. Vrai : la fenêtre peut se fermer. */
  const choose = async (next: Appearance) => {
    if (appearance && sameAppearance(next, appearance)) return true;
    // Les vidéos déjà faites avec l'apparence actuelle deviendront périmées.
    const affected = appearance
      ? Object.values(avatars).filter((video) => video.state === "done" && !isAvatarOtherAppearance(video, appearance))
      : [];
    if (affected.length > 0) {
      const name = outfitById(next.outfit)?.name ?? next.outfit;
      const ok = await modal.confirm({
        title: `Passer à ${CHARACTER_LABELS[appearanceCharacter(next)]}, « ${name} », ${POSE_LABELS[next.pose].toLowerCase()} ?`,
        body: [
          affected.length > 1
            ? `Les ${affected.length} vidéos de ce projet ont été faites avec l'apparence actuelle : elles deviendront périmées.`
            : "La vidéo de ce projet a été faite avec l'apparence actuelle : elle deviendra périmée.",
          "Pour le montage, il faudra regénérer la vidéo avec Kling, un appel facturé sur ton compte fal.",
          "Tu peux revenir à l'apparence actuelle plus tard : les vidéos redeviendront utilisables.",
        ].join(" "),
        confirmLabel: "Changer",
        cancelLabel: "Annuler",
      });
      if (!ok) return false;
    }

    setSaving(next);
    try {
      const response = await fetch(`/api/projects/${projectId}/appearance`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ...next, expectedUpdatedAt: updatedAt }),
      });
      if (response.status === 401) {
        router.replace("/connexion");
        return false;
      }
      const data = await response.json().catch(() => null);
      if (!response.ok || !data?.project) {
        await modal.error({
          title: "Tenue non enregistrée",
          body: APPEARANCE_ERRORS[data?.error] ?? "Le choix n'a pas pu être enregistré. Réessaie dans un instant.",
        });
        return false;
      }
      // La carte et les panneaux Vidéo et Montage relisent l'apparence du projet.
      startRefresh(() => router.refresh());
      return true;
    } catch {
      await modal.error({ title: "Tenue non enregistrée", body: "La connexion au serveur a échoué. Vérifie ta connexion et réessaie." });
      return false;
    } finally {
      setSaving(null);
    }
  };

  const character = appearance ? CHARACTER_LABELS[appearanceCharacter(appearance)] : null;
  const name = appearance ? (outfitById(appearance.outfit)?.name ?? appearance.outfit) : null;
  const thumbnail = appearance ? outfitPose(appearance)?.thumbnail : undefined;
  // Pas désactivée pendant l'enregistrement : elle doit pouvoir reprendre le focus à la fermeture de la fenêtre.
  const openPicker = () => {
    if (!pending) setOpen(true);
  };

  return (
    <section className="mt-10 flex flex-col gap-4" aria-busy={pending}>
      <h2 className="flex items-center gap-2 text-sm font-medium">
        <UserRound className="size-4 text-quiet" aria-hidden />
        Personnage
      </h2>

      {busy && (
        <p className="text-sm text-accent-soft">Une vidéo est en cours : le personnage et la tenue pourront changer une fois terminée.</p>
      )}

      {appearance ? (
        <button type="button" onClick={openPicker} disabled={busy} className={`${card} border-line text-left enabled:hover:border-line-strong`}>
          <span className="relative block w-32 shrink-0 bg-hover">
            {thumbnail && <Image src={thumbnail} alt="" fill sizes="128px" className="object-contain object-bottom" />}
            {pending && (
              <span className="absolute inset-0 flex items-center justify-center bg-black/50">
                <LoaderCircle className="size-5 animate-spin text-ink" aria-hidden />
              </span>
            )}
          </span>
          <span className="flex min-w-0 flex-1 flex-col justify-center gap-1 px-4">
            <span className="text-sm font-medium break-words">{character}</span>
            <span className="text-xs break-words text-muted">
              {name} · {POSE_LABELS[appearance.pose]}
            </span>
            {!busy && (
              <span className="mt-3 inline-flex items-center gap-1.5 text-sm text-accent-soft">
                <RefreshCw className="size-4" aria-hidden />
                Changer
              </span>
            )}
          </span>
        </button>
      ) : (
        <button
          type="button"
          onClick={openPicker}
          disabled={busy}
          className={`${card} flex-col items-center justify-center gap-2 border-dashed border-line-strong px-4 text-center enabled:hover:border-accent/60 enabled:hover:bg-surface`}
        >
          {pending ? (
            <LoaderCircle className="size-6 animate-spin text-accent" aria-hidden />
          ) : (
            <Plus className="size-6 text-accent" aria-hidden />
          )}
          <span className="text-sm font-medium">Choisir un personnage</span>
          <span className="text-xs text-muted">Chris ou Inès, puis sa tenue.</span>
        </button>
      )}

      <p className="text-xs text-quiet">
        Changer de personnage ou de tenue est gratuit. Une vidéo faite avec une autre apparence est à regénérer avant le montage (Kling, payant).
      </p>

      {open && <OutfitDialog current={appearance} saving={saving} onPick={choose} onClose={() => setOpen(false)} />}
    </section>
  );
}
