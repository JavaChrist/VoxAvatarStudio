"use client";

import { useState, useTransition } from "react";
import Image from "next/image";
import { useRouter } from "next/navigation";
import { LoaderCircle, Plus, RefreshCw, UserRound, UserRoundMinus } from "lucide-react";
import {
  POSE_LABELS,
  appearanceCharacter,
  canPlaceDuo,
  characterLabel,
  outfitById,
  outfitPose,
  sameAppearance,
  type Appearance,
} from "@/features/projects/appearance";
import { guestIdsOnProject } from "@/features/projects/guest-voice";
import { GuestVoicePanel } from "@/features/projects/GuestVoicePanel";
import { OutfitDialog } from "@/features/projects/OutfitDialog";
import type { VideoFormat } from "@/features/projects/schema";
import { hasActiveAvatar, isAvatarOtherAppearance, type AvatarVideos } from "@/features/projects/video";
import { useModal } from "@/ui/modal/ModalProvider";

/** Messages affichés pour chaque code d'erreur renvoyé par l'API. */
const APPEARANCE_ERRORS: Record<string, string> = {
  pose_invalid: "Cette pose n'existe pas.",
  outfit_invalid: "Cette tenue n'existe plus. Recharge la page.",
  pose_unavailable: "Cette tenue n'existe pas dans cette pose.",
  main_missing: "Choisis d'abord le personnage principal.",
  same_character: "Le second personnage doit être différent du principal.",
  partner_missing: "Le choix n'a pas été transmis. Recharge la page.",
  video_in_progress: "Une vidéo est en cours. Attends qu'elle soit terminée pour changer de personnage ou de tenue.",
  not_found: "Ce projet n'existe plus.",
  conflict: "Le projet a été modifié ailleurs. Recharge la page puis choisis à nouveau la tenue.",
};

const card =
  "flex h-40 w-full cursor-pointer overflow-hidden rounded-lg border transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-not-allowed";

/** Rôle du personnage dans le projet : « main » parle par défaut, « partner » est le second du duo. */
type Role = "main" | "partner";

interface Props {
  projectId: string;
  updatedAt: string;
  /** Personnage, tenue et pose du projet ; null : projet neuf, la carte est vide. */
  appearance: Appearance | null;
  /** Second personnage du duo ; null : le projet n'en a qu'un. */
  partner: Appearance | null;
  avatars: AvatarVideos;
  partnerAvatars: AvatarVideos;
  /** Formats du projet : un duo doit tenir dans chacun. */
  formats: VideoFormat[];
}

/**
 * Personnages du projet : le principal, et au besoin un second qui lui donne la réplique.
 * Gratuit, mais une vidéo faite avec une autre apparence est à refaire.
 */
export function CharacterPanel({ projectId, updatedAt, appearance, partner, avatars, partnerAvatars, formats }: Props) {
  const router = useRouter();
  const modal = useModal();
  const [open, setOpen] = useState<Role | null>(null);
  const [saving, setSaving] = useState<Appearance | null>(null);
  // Vrai tant que la page n'a pas relu le projet après un enregistrement.
  const [refreshing, startRefresh] = useTransition();
  const busy = hasActiveAvatar(avatars) || hasActiveAvatar(partnerAvatars);
  const pending = saving !== null || refreshing;
  // Formats où les deux ne peuvent pas être placés côte à côte (pose sans boîte de corps mesurée).
  const unplaceable = partner && appearance ? formats.filter((format) => !canPlaceDuo(appearance, partner, format)) : [];

  /** Envoie le choix à l'API. Vrai : c'est enregistré. */
  const persist = async (role: Role, next: Appearance | null) => {
    const url = role === "main" ? `/api/projects/${projectId}/appearance` : `/api/projects/${projectId}/partner`;
    const body = role === "main" ? { ...next, expectedUpdatedAt: updatedAt } : { partner: next, expectedUpdatedAt: updatedAt };
    setSaving(next);
    try {
      const response = await fetch(url, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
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
      // Les cartes et les panneaux Vidéo et Montage relisent l'apparence du projet.
      startRefresh(() => router.refresh());
      return true;
    } catch {
      await modal.error({ title: "Tenue non enregistrée", body: "La connexion au serveur a échoué. Vérifie ta connexion et réessaie." });
      return false;
    } finally {
      setSaving(null);
    }
  };

  /** Prévient quand des vidéos déjà faites avec l'apparence actuelle vont devenir périmées. */
  const confirmStale = async (current: Appearance, next: Appearance, videos: AvatarVideos) => {
    const affected = Object.values(videos).filter((video) => video.state === "done" && !isAvatarOtherAppearance(video, current));
    if (affected.length === 0) return true;
    const name = outfitById(next.outfit)?.name ?? next.outfit;
    return modal.confirm({
      title: `Passer à ${characterLabel(appearanceCharacter(next))}, « ${name} », ${POSE_LABELS[next.pose].toLowerCase()} ?`,
      body: [
        affected.length > 1
          ? `Les ${affected.length} vidéos de ce personnage ont été faites avec l'apparence actuelle : elles deviendront périmées.`
          : "La vidéo de ce personnage a été faite avec l'apparence actuelle : elle deviendra périmée.",
        "Pour le montage, il faudra regénérer la vidéo avec Kling, un appel facturé sur ton compte fal.",
        "Tu peux revenir à l'apparence actuelle plus tard : les vidéos redeviendront utilisables.",
      ].join(" "),
      confirmLabel: "Changer",
      cancelLabel: "Annuler",
    });
  };

  /** Applique le choix fait dans la fenêtre. Vrai : la fenêtre peut se fermer. */
  const choose = (role: Role) => async (next: Appearance) => {
    const current = role === "main" ? appearance : partner;
    if (current && sameAppearance(next, current)) return true;
    if (current && !(await confirmStale(current, next, role === "main" ? avatars : partnerAvatars))) return false;
    return persist(role, next);
  };

  const removePartner = async () => {
    if (!partner) return;
    const ok = await modal.destructive({
      title: "Retirer le second personnage ?",
      body: "Le projet repasse à un seul personnage. Les scènes qui lui étaient attribuées reviendront au personnage principal au prochain enregistrement du script, et ses vidéos ne serviront plus au montage.",
      confirmLabel: "Retirer",
      cancelLabel: "Annuler",
    });
    if (ok) await persist("partner", null);
  };

  return (
    <section className="mt-10 flex flex-col gap-4" aria-busy={pending}>
      <h2 className="flex items-center gap-2 text-sm font-medium">
        <UserRound className="size-4 text-quiet" aria-hidden />
        {partner ? "Personnages" : "Personnage"}
      </h2>

      {busy && (
        <p className="text-sm text-accent-soft">Une vidéo est en cours : le personnage et la tenue pourront changer une fois terminée.</p>
      )}

      <div className="grid gap-4 sm:grid-cols-2">
        <Slot
          appearance={appearance}
          role="main"
          busy={busy}
          pending={pending}
          onOpen={() => setOpen("main")}
          emptyTitle="Choisir un personnage"
          emptyHint="Chris, Inès ou un invité, puis sa tenue."
        />

        {appearance && (
          <div className="flex flex-col gap-2">
            <Slot
              appearance={partner}
              role="partner"
              busy={busy}
              pending={pending}
              onOpen={() => setOpen("partner")}
              emptyTitle="Ajouter un second personnage"
              emptyHint="Il donnera la réplique, scène par scène."
            />
            {partner && (
              <button
                type="button"
                onClick={removePartner}
                disabled={busy || pending}
                className="inline-flex cursor-pointer items-center gap-1.5 self-start rounded-md px-1 py-0.5 text-xs text-quiet transition-colors duration-150 hover:text-danger focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-40"
              >
                <UserRoundMinus className="size-3.5" aria-hidden />
                Retirer le second personnage
              </button>
            )}
          </div>
        )}
      </div>

      {guestIdsOnProject(appearance, partner).map((characterId) => (
        <GuestVoicePanel key={characterId} characterId={characterId} />
      ))}

      {unplaceable.length > 0 && (
        <p className="text-sm text-danger">
          Les deux personnages ne peuvent pas être placés côte à côte en {unplaceable.join(", ")} : seule la pose debout est mesurée pour le
          duo. Mets les deux debout, ou retire le second personnage.
        </p>
      )}

      <p className="text-xs text-quiet">
        Changer de personnage ou de tenue est gratuit. Une vidéo faite avec une autre apparence est à regénérer avant le montage (Kling,
        payant). Un duo double le coût : une vidéo par personnage.
      </p>

      {open === "main" && (
        <OutfitDialog
          current={appearance}
          saving={saving}
          onPick={choose("main")}
          onClose={() => setOpen(null)}
          exclude={partner ? appearanceCharacter(partner) : undefined}
        />
      )}
      {open === "partner" && appearance && (
        <OutfitDialog
          current={partner}
          saving={saving}
          onPick={choose("partner")}
          onClose={() => setOpen(null)}
          title="Choisir le second personnage et sa tenue"
          exclude={appearanceCharacter(appearance)}
        />
      )}
    </section>
  );
}

interface SlotProps {
  appearance: Appearance | null;
  role: Role;
  busy: boolean;
  pending: boolean;
  onOpen: () => void;
  emptyTitle: string;
  emptyHint: string;
}

/** Une carte de personnage : remplie, elle ouvre le choix ; vide, elle invite à choisir. */
function Slot({ appearance, role, busy, pending, onOpen, emptyTitle, emptyHint }: SlotProps) {
  // Pas désactivée pendant l'enregistrement : elle doit pouvoir reprendre le focus à la fermeture de la fenêtre.
  const open = () => {
    if (!pending) onOpen();
  };

  if (!appearance) {
    return (
      <button
        type="button"
        onClick={open}
        disabled={busy}
        className={`${card} flex-col items-center justify-center gap-2 border-dashed border-line-strong px-4 text-center enabled:hover:border-accent/60 enabled:hover:bg-surface`}
      >
        {pending ? <LoaderCircle className="size-6 animate-spin text-accent" aria-hidden /> : <Plus className="size-6 text-accent" aria-hidden />}
        <span className="text-sm font-medium">{emptyTitle}</span>
        <span className="text-xs text-muted">{emptyHint}</span>
      </button>
    );
  }

  const name = outfitById(appearance.outfit)?.name ?? appearance.outfit;
  const thumbnail = outfitPose(appearance)?.thumbnail;
  return (
    <button type="button" onClick={open} disabled={busy} className={`${card} border-line text-left enabled:hover:border-line-strong`}>
      <span className="relative block w-32 shrink-0 bg-hover">
        {thumbnail && <Image src={thumbnail} alt="" fill sizes="128px" className="object-contain object-bottom" />}
        {pending && (
          <span className="absolute inset-0 flex items-center justify-center bg-black/50">
            <LoaderCircle className="size-5 animate-spin text-ink" aria-hidden />
          </span>
        )}
      </span>
      <span className="flex min-w-0 flex-1 flex-col justify-center gap-1 px-4">
        <span className="text-sm font-medium break-words">{characterLabel(appearanceCharacter(appearance))}</span>
        <span className="text-xs break-words text-muted">
          {name} · {POSE_LABELS[appearance.pose]}
        </span>
        <span className="text-xs text-quiet">{role === "main" ? "Personnage principal" : "Second personnage"}</span>
        {!busy && (
          <span className="mt-2 inline-flex items-center gap-1.5 text-sm text-accent-soft">
            <RefreshCw className="size-4" aria-hidden />
            Changer
          </span>
        )}
      </span>
    </button>
  );
}
