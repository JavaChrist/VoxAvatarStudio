"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertTriangle, Check, Clock, Download, Film, LoaderCircle, Plus, RefreshCw, Scissors } from "lucide-react";
import type { BackgroundView } from "@/features/backgrounds/schema";
import { MUSIC_VOLUME_DEFAULT, MUSIC_VOLUME_MAX, MUSIC_VOLUME_MIN, parseMusicVolume, type MusicView } from "@/features/music/schema";
import { formatDate } from "@/features/projects/ProjectStatusBadge";
import {
  RENDER_ESTIMATED_MINUTES,
  estimateExportCostUsd,
  isRenderPending,
  isDuoRenderStale,
  isRenderStale,
  isRenderStalled,
  SOLID_BACKDROP_DEFAULT,
  lastBackgroundId,
  renderBackdropLabel,
  renderContainerLabel,
  solidHex,
  type BackdropMode,
  lastMusic,
  lastSignatureId,
  type ProjectRender,
  type ProjectRenders,
} from "@/features/projects/render";
import type { VideoFormat } from "@/features/projects/schema";
import { sourceFormat, type CompositionFormat } from "@/features/projects/timeline";
import type { SignatureOverrideView } from "@/features/projects/signature-override";
import { SignatureOverridePanel, type OverrideState } from "@/features/projects/SignatureOverridePanel";
import type { Appearance } from "@/features/projects/appearance";
import { duoClips, isAvatarStale, isDuoStale, type AvatarVideo, type AvatarVideos } from "@/features/projects/video";
import { hasPartnerLines, sceneSpeaker, type Script } from "@/features/projects/script";
import type { Voice } from "@/features/projects/voice";
import { SignatureDialog } from "@/features/signatures/SignatureDialog";
import { SIGNATURE_SECONDS, type SignatureView } from "@/features/signatures/schema";
import { buttonPrimary, buttonSecondary } from "@/ui/buttons";
import { quietPlayer } from "@/ui/media";
import { useModal } from "@/ui/modal/ModalProvider";
import { SPEND_MESSAGES } from "@/features/budget/spend-messages";
import { Select } from "@/ui/Select";

/** Messages affichés pour chaque code d'erreur renvoyé par l'API. */
const RENDER_ERRORS: Record<string, string> = {
  ...SPEND_MESSAGES,
  not_configured: "Le jeton GitHub du rendu n'est pas configuré sur le serveur (GITHUB_RENDER_TOKEN).",
  format_invalid: "Ce format n'est pas prévu pour ce projet.",
  avatar_missing: "La vidéo du personnage de ce format n'est pas encore prête.",
  avatar_stale: "La vidéo du personnage ne correspond plus à la voix. Relance-la avant le montage.",
  duo_placement: "Les deux personnages ne peuvent pas être placés côte à côte dans ce cadrage. Mets-les debout tous les deux.",
  voice_stale: "La voix ne correspond plus au script ou au personnage. Régénère la voix, puis la vidéo.",
  too_long: "La vidéo dépasse la durée maximale du montage (120 s).",
  in_progress: "Une génération ou un rendu est déjà en cours pour ce projet. Patiente quelques secondes.",
  already_running: "Un rendu est déjà en cours pour ce format.",
  provider_error: "GitHub Actions ne répond pas pour le moment. Réessaie dans un instant.",
  signature_not_found: "Cette signature n'existe plus. Recharge la page et choisis-en une autre.",
  background_not_found: "Ce fond n'existe plus. Recharge la page et choisis-en un autre.",
  music_not_found: "Cette musique n'existe plus. Recharge la page et choisis-en une autre.",
};

/** Signature proposée au montage, avec son lien de logo pour l'aperçu ; le serveur relit tout au lancement. */
export type SignatureChoice = SignatureView;

/** Fond proposé au montage, avec son lien d'aperçu ; le serveur revérifie le propriétaire au lancement. */
export type BackgroundChoice = BackgroundView;

/** Musique proposée au montage, avec son lien d'écoute ; le serveur revérifie le propriétaire au lancement. */
export type MusicChoice = MusicView;

/** Intervalle de suivi tant qu'un rendu tourne (le suivi est gratuit). */
const POLL_MS = 15_000;

/** Classes d'aspect du lecteur pour chaque format. */
const ASPECT: Record<CompositionFormat, string> = { "9:16": "aspect-[9/16] max-w-[280px]", "4:5": "aspect-[4/5] max-w-[360px]", "1:1": "aspect-square max-w-[400px]", "16:9": "aspect-video max-w-[560px]" };

const formatMegabytes = (bytes: number) => `${(bytes / 1e6).toLocaleString("fr-FR", { maximumFractionDigits: 1 })} Mo`;
const formatUsd = (amount: number) =>
  amount.toLocaleString("fr-FR", { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 2 });

type RenderLinks = Record<string, { url: string; downloadUrl: string; expiresAt: string }>;
type RenderStateResponse = {
  status: string;
  renders: ProjectRenders;
  renderLibrary?: ProjectRender[];
  urls: RenderLinks;
};

/** Suivi gratuit : le serveur lit le résultat du workflow et renvoie des liens de lecture et de téléchargement. */
async function fetchRenderState(projectId: string): Promise<RenderStateResponse | "unauthorized" | null> {
  try {
    const response = await fetch(`/api/projects/${projectId}/render`, { cache: "no-store" });
    if (response.status === 401) return "unauthorized";
    return response.ok ? ((await response.json()) as RenderStateResponse) : null;
  } catch {
    // Réseau coupé : le prochain suivi réessaiera.
    return null;
  }
}

/** Vidéo de Chris utilisable pour le montage : terminée, faite avec la voix et l'apparence actuelles. */
const isAvatarReady = (avatar: AvatarVideo | undefined, voice: Voice | null, appearance: Appearance | null, animationPrompt: string): avatar is AvatarVideo =>
  !!avatar && avatar.state === "done" && !isAvatarStale(avatar, voice, appearance, animationPrompt);

interface Props {
  projectId: string;
  formats: VideoFormat[];
  voice: Voice | null;
  /** Tenue et pose actuelles de Chris dans ce projet ; null : rien de choisi. */
  appearance: Appearance | null;
  /** Second personnage du projet ; null : personne. Le duo demande aussi une réplique pour lui. */
  partner: Appearance | null;
  /** Script : il dit qui parle à chaque réplique. */
  script: Script | null;
  animationPrompt: string;
  avatars: AvatarVideos;
  partnerAvatars: AvatarVideos;
  initialRenders: ProjectRenders;
  initialTransparent: ProjectRenders;
  initialLibrary: ProjectRender[];
  showTitle: boolean;
  showCaptions: boolean;
  /** null : la liste n'a pas pu être chargée, le montage reste possible sans signature. */
  signatures: SignatureChoice[] | null;
  /** null : la liste n'a pas pu être chargée, le montage reste possible avec le dégradé. */
  backgrounds: BackgroundChoice[] | null;
  /** null : la liste n'a pas pu être chargée, le montage reste possible sans musique. */
  music: MusicChoice[] | null;
  /** Accroche, QR code et logo propres à ce projet. */
  initialOverride: SignatureOverrideView;
}

export function RenderPanel({ projectId, formats, voice, appearance, partner, script, animationPrompt, avatars, partnerAvatars, initialRenders, initialLibrary, showTitle: initialShowTitle, showCaptions: initialShowCaptions, signatures: initialSignatures, backgrounds, music, initialOverride }: Props) {
  const router = useRouter();
  const modal = useModal();
  const [renders, setRenders] = useState<ProjectRenders>(initialRenders);
  const [library, setLibrary] = useState<ProjectRender[]>(initialLibrary);
  const [urls, setUrls] = useState<RenderLinks>({});
  const [starting, setStarting] = useState<CompositionFormat | null>(null);
  // Liste locale : une signature créée depuis le montage y apparaît sans recharger la page.
  const [signatures, setSignatures] = useState(initialSignatures);
  const [creatingSignature, setCreatingSignature] = useState(false);
  // Par défaut, la signature du dernier rendu lancé, si elle existe encore ; "" : aucune.
  const [signatureId, setSignatureId] = useState(() => {
    const last = lastSignatureId(initialRenders);
    return last && initialSignatures?.some((s) => s.id === last) ? last : "";
  });
  // Par défaut, le fond du dernier rendu lancé, s'il existe encore ; "" : dégradé par défaut.
  const [showTitle, setShowTitle] = useState(initialShowTitle);
  const [showCaptions, setShowCaptions] = useState(initialShowCaptions);
  const [backdrop, setBackdrop] = useState<BackdropMode>("decor");
  const [solidColor, setSolidColor] = useState(SOLID_BACKDROP_DEFAULT);
  const [backgroundId, setBackgroundId] = useState(() => {
    const last = lastBackgroundId(initialRenders);
    return last && backgrounds?.some((b) => b.id === last) ? last : "";
  });
  // Par défaut, la musique et le volume du dernier rendu lancé, si la musique existe encore ; "" : aucune.
  const [musicId, setMusicId] = useState(() => {
    const last = lastMusic(initialRenders).id;
    return last && music?.some((m) => m.id === last) ? last : "";
  });
  const [musicVolume, setMusicVolume] = useState(() => parseMusicVolume(lastMusic(initialRenders).volume) ?? MUSIC_VOLUME_DEFAULT);
  const [override, setOverride] = useState(initialOverride);
  const [overrideState, setOverrideState] = useState<OverrideState>({ dirty: false, busy: false });
  const base = signatures?.find((signature) => signature.id === signatureId) ?? null;
  // Un seul renouvellement automatique du lien de lecture par format, pour ne pas boucler si le fichier est absent.
  const retried = useRef(new Set<CompositionFormat>());
  const lastStatus = useRef<string | null>(null);

  const apply = useCallback(
    (data: RenderStateResponse) => {
      setRenders(data.renders);
      setLibrary(data.renderLibrary ?? []);
      setUrls(data.urls);
      // Un rendu vient de se terminer : la page serveur met à jour le statut du projet.
      if (lastStatus.current !== null && lastStatus.current !== data.status) router.refresh();
      lastStatus.current = data.status;
    },
    [router],
  );

  const poll = useCallback(
    () =>
      fetchRenderState(projectId).then((data) => {
        if (data === "unauthorized") router.replace("/connexion");
        else if (data) apply(data);
      }),
    [projectId, router, apply],
  );

  const pending = library.some((render) => isRenderPending(render) && !isRenderStalled(render));
  const hasAny = library.length > 0;

  // Premier suivi au chargement (liens demandés dans le navigateur, jamais dans le HTML serveur).
  const mounted = useRef(hasAny);
  useEffect(() => {
    if (!mounted.current) return;
    mounted.current = false;
    void poll();
  }, [poll]);

  // Suivi régulier tant qu'un rendu tourne, en pause quand l'onglet est masqué.
  useEffect(() => {
    if (!pending) return;
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") void poll();
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [pending, poll]);

  const onVideoError = (format: CompositionFormat) => {
    // Lien expiré (15 min) : on en redemande un une fois.
    if (retried.current.has(format)) return;
    retried.current.add(format);
    void poll();
  };

  const rememberLayers = async (title: boolean, captions: boolean) => {
    setShowTitle(title);
    setShowCaptions(captions);
    const response = await fetch(`/api/projects/${projectId}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ showTitle: title, showCaptions: captions }),
    });
    if (response.status === 401) router.replace("/connexion");
    else if (!response.ok) await modal.error({ title: "Réglages non enregistrés", body: "Le titre et les sous-titres n'ont pas pu être mémorisés." });
  };

  const removeRender = async (render: ProjectRender) => {
    const ok = await modal.destructive({
      title: "Supprimer ce rendu ?",
      body: "Ce fichier sera supprimé. La vidéo du personnage sur fond vert, la voix et les autres rendus restent.",
      confirmLabel: "Supprimer le rendu",
      cancelLabel: "Annuler",
    });
    if (!ok) return;
    const response = await fetch(`/api/projects/${projectId}/render`, {
      method: "DELETE",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ renderId: render.renderId }),
    });
    if (response.status === 401) return router.replace("/connexion");
    const data = await response.json().catch(() => null);
    if (!response.ok || !data?.project) {
      await modal.error({ title: "Suppression impossible", body: "Ce rendu n'a pas pu être supprimé." });
      return;
    }
    setLibrary(data.project.renderLibrary ?? []);
    setRenders(data.project.renders ?? {});
  };

  const start = async (format: CompositionFormat) => {
    const current = library.find((item) => item.format === format && item.state === "done");
    // Les réglages de la vidéo comptent seulement une fois enregistrés.
    if (base && overrideState.dirty) {
      const ok = await modal.confirm({
        title: "Réglages non enregistrés",
        body: "Les modifications de « Personnaliser pour cette vidéo » ne sont pas enregistrées. Le montage utilisera les derniers réglages enregistrés.",
        confirmLabel: "Monter quand même",
        cancelLabel: "Annuler",
      });
      if (!ok) return;
    }
    // Le rendu est gratuit : on ne confirme que s'il remplace une vidéo finale existante.
    if (current?.state === "done") {
      const ok = await modal.confirm({
        title: `Nouveau rendu ${format} ?`,
        body: `Un rendu sera ajouté. Les vidéos déjà produites restent. Le rendu tourne sur GitHub Actions (gratuit). Coût estimé : ${formatUsd(estimateExportCostUsd())} — ce n'est pas un montant facturé. Environ ${RENDER_ESTIMATED_MINUTES} min.`,
        confirmLabel: "Refaire",
        cancelLabel: "Annuler",
      });
      if (!ok) return;
    }

    if (backdrop === "solid" && !solidHex(solidColor)) {
      await modal.error({ title: "Couleur illisible", body: "Indique un code HEX à 6 chiffres, par exemple #000000." });
      return;
    }
    const saved = await fetch(`/api/projects/${projectId}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ showTitle, showCaptions }),
    });
    if (saved.status === 401) return router.replace("/connexion");
    if (!saved.ok) {
      await modal.error({ title: "Réglages non enregistrés", body: "Le titre et les sous-titres n'ont pas pu être mémorisés. Réessaie." });
      return;
    }
    setStarting(format);
    try {
      const response = await fetch(`/api/projects/${projectId}/render`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          format,
          backdrop,
          solidColor: backdrop === "solid" ? solidColor : null,
          signatureId: backdrop === "transparent" ? null : signatureId || null,
          backgroundId: backdrop === "decor" ? backgroundId || null : null,
          musicId: backdrop === "transparent" ? null : musicId || null,
          musicVolume,
        }),
      });
      if (response.status === 401) return router.replace("/connexion");
      const data = await response.json().catch(() => null);
      if (!response.ok || !data?.project?.renders) {
        await modal.error({
          title: "Montage impossible à lancer",
          body: RENDER_ERRORS[data?.error] ?? "Le montage n'a pas pu être lancé. Réessaie dans un instant.",
        });
        return;
      }
      setRenders(data.project.renders);
      setLibrary(data.project.renderLibrary ?? []);
      retried.current.delete(format);
      router.refresh();
    } catch {
      await modal.error({ title: "Montage impossible à lancer", body: "La connexion au serveur a échoué. Vérifie ta connexion et réessaie." });
    } finally {
      setStarting(null);
    }
  };

  // La nouvelle signature est choisie aussitôt pour ce montage.
  const signatureCreated = (signature: SignatureView) => {
    setSignatures((current) =>
      [...(current ?? []).filter((s) => s.id !== signature.id), signature].sort((a, b) => a.name.localeCompare(b.name, "fr")),
    );
    setSignatureId(signature.id);
  };

  // Duo : un second personnage, et au moins une réplique pour lui.
  const scenes = script?.scenes ?? [];
  const duo = partner !== null && hasPartnerLines(scenes);
  const speakers = scenes.map(sceneSpeaker);
  // En duo, le format est prêt quand chaque réplique a le clip de son locuteur.
  // Le cadre large reutilise les clips du 9:16 : seule la composition s'elargit.
  const clipsOf = (format: CompositionFormat) => (duo ? duoClips(avatars, partnerAvatars, sourceFormat(format), speakers, voice) : null);
  const readyOf = (format: CompositionFormat) => {
    if (!duo) return isAvatarReady(avatars[sourceFormat(format)], voice, appearance, animationPrompt);
    const clips = clipsOf(format);
    return clips !== null && clips.length > 0 && !isDuoStale(clips, voice, appearance, partner, animationPrompt);
  };
  // entry : le cadre large n'a pas d'entree dans renders, son dernier rendu vient de la bibliotheque.
  const staleOf = (format: CompositionFormat, entry?: ProjectRender) => {
    const render = entry ?? (format === "16:9" ? undefined : renders[format]);
    if (render?.state !== "done") return false;
    return duo
      ? isDuoRenderStale(render, clipsOf(format), voice, appearance, partner, animationPrompt)
      : isRenderStale(render, avatars[format], voice, appearance, animationPrompt);
  };
  const anyAvatarReady = formats.some(readyOf);
  // Duo : un cadre large en plus, monte avec les clips 9:16 pour que personne ne sorte du cadre en gros plan.
  const rows: CompositionFormat[] = duo && formats.includes("9:16") ? [...formats, "16:9"] : formats;
  if (!anyAvatarReady && !hasAny) {
    return (
      <section className="mt-10 rounded-lg border border-line px-6 py-8 text-center">
        <Film className="mx-auto size-6 text-quiet" aria-hidden />
        <p className="mt-3 text-sm font-medium">Montage</p>
        <p className="mx-auto mt-2 max-w-sm text-sm text-muted">Le montage sera disponible une fois une vidéo du personnage prête.</p>
      </section>
    );
  }

  return (
    <section className="mt-10 flex flex-col gap-4" aria-busy={pending || starting !== null}>
      <h2 className="flex items-center gap-2 text-sm font-medium">
        <Film className="size-4 text-quiet" aria-hidden />
        Montage
      </h2>

      <BackgroundPicker
        backgrounds={backgrounds}
        mode={backdrop}
        onMode={setBackdrop}
        color={solidColor}
        onColor={setSolidColor}
        value={backgroundId}
        onChange={setBackgroundId}
        disabled={starting !== null}
      />

      {backdrop === "transparent" ? (
        <p className="text-xs text-quiet">Personnage seul, sans titre ni sous-titres. Le damier du lecteur n&apos;est pas dans le fichier.</p>
      ) : (
        <div className="flex flex-wrap gap-4 text-sm">
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={showTitle} disabled={starting !== null} onChange={(event) => rememberLayers(event.target.checked, showCaptions)} />
            Afficher le titre
          </label>
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={showCaptions} disabled={starting !== null} onChange={(event) => rememberLayers(showTitle, event.target.checked)} />
            Afficher les sous-titres
          </label>
        </div>
      )}

      {backdrop === "transparent" ? null : <MusicPicker
        music={music}
        value={musicId}
        onChange={setMusicId}
        volume={musicVolume}
        onVolumeChange={setMusicVolume}
        disabled={starting !== null}
      />}

      {backdrop === "transparent" ? null : <SignaturePicker
        signatures={signatures}
        value={signatureId}
        onChange={setSignatureId}
        onCreate={() => setCreatingSignature(true)}
        disabled={starting !== null}
      />}

      {creatingSignature && backdrop !== "transparent" && <SignatureDialog onCreated={signatureCreated} onClose={() => setCreatingSignature(false)} />}

      {base && backdrop !== "transparent" && (
        <SignatureOverridePanel
          projectId={projectId}
          base={base}
          saved={override}
          disabled={starting !== null}
          onSaved={setOverride}
          onStateChange={setOverrideState}
        />
      )}

      <ul className="flex flex-col gap-4">
        {rows.map((format) => {
          const items = library.filter((item) => item.format === format);
          // renders est indexe par format de clip : le cadre large prend son dernier rendu dans la bibliotheque.
          const last = format === "16:9" ? (items.filter((item) => item.state === "done").at(-1) ?? items.at(-1)) : renders[format];
          return (
            <RenderRow
              key={format}
              format={format}
              render={last}
              ready={readyOf(format)}
              stale={staleOf(format, last)}
              items={items}
              links={urls}
              onDelete={removeRender}
              disabled={starting !== null || overrideState.busy}
              starting={starting === format}
              onStart={() => start(format)}
              onVideoError={() => onVideoError(format)}
            />
          );
        })}
      </ul>

      <p className="text-xs text-quiet">
        Détourage du fond vert, puis montage Remotion ou export WebM transparent, sur GitHub Actions · gratuit
        (coût estimé {formatUsd(estimateExportCostUsd())}, pas un montant facturé) · liens privés, valables 15 min.
      </p>
    </section>
  );
}

interface RowProps {
  format: CompositionFormat;
  render: ProjectRender | undefined;
  /** Vidéo (ou clips du duo) prête pour ce format. */
  ready: boolean;
  /** Le rendu fait ne correspond plus à la voix ou aux vidéos actuelles. */
  stale: boolean;
  items: ProjectRender[];
  links: RenderLinks;
  onDelete: (render: ProjectRender) => void;
  disabled: boolean;
  starting: boolean;
  onStart: () => void;
  onVideoError: () => void;
}

function RenderRow({ format, render, ready, stale, items, links, onDelete, disabled, starting, onStart, onVideoError }: RowProps) {
  const active = items.find((item) => isRenderPending(item) && !isRenderStalled(item));
  const stalled = items.some((item) => isRenderStalled(item));
  const pending = active !== undefined;
  const canStart = ready && !pending && !disabled;
  const primary = !render || stale || render.state === "failed" || stalled;

  const button = (
    <button type="button" onClick={onStart} disabled={!canStart} className={primary ? buttonPrimary : buttonSecondary}>
      {starting ? (
        <LoaderCircle className="size-4 animate-spin" aria-hidden />
      ) : render ? (
        <RefreshCw className="size-4" aria-hidden />
      ) : (
        <Scissors className="size-4" aria-hidden />
      )}
      {starting ? "Lancement…" : items.length > 0 ? "Nouveau rendu" : "Monter"}
    </button>
  );

  return (
    <li className={`rounded-lg border ${stale ? "border-danger/60" : "border-line"}`}>
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
        <div className="flex min-w-0 flex-col gap-1">
          <span className="text-sm font-medium tabular-nums">{format}</span>
          {format === "16:9" ? <span className="text-xs text-muted">Cadre large du duo : le gros plan ne fait sortir personne du cadre</span> : null}
          <RenderStatus render={render} ready={ready} stalled={stalled} stale={stale} />
        </div>
        {!pending && (
          <div className="flex flex-wrap items-center gap-2">
            {button}
          </div>
        )}
      </div>

      {items.filter((item) => item.state === "done").map((item) => {
        const link = links[item.renderId];
        const transparent = item.backdrop === "transparent" || item.storagePath?.endsWith(".webm");
        const seconds = item.durationSeconds;
        return (
          <div key={item.renderId} className="border-t border-line p-4">
            <div className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
              <span>{renderBackdropLabel(item)}</span>
              <span>{renderContainerLabel(item.storagePath)}</span>
              <span>{formatDate(item.completedAt ?? item.submittedAt)}</span>
              {typeof seconds === "number" ? <span>{Math.round(seconds)} s</span> : null}
              {item.sizeBytes !== null ? <span>{formatMegabytes(item.sizeBytes)}</span> : null}
            </div>
            {link ? (
              <video
                key={link.url}
                ref={quietPlayer}
                controls
                playsInline
                preload="metadata"
                src={link.url}
                onError={onVideoError}
                className={`mx-auto w-full rounded-md ${transparent ? "bg-[repeating-conic-gradient(#3a3a3d_0%_25%,#1a1a1c_0%_50%)] bg-size-[20px_20px]" : "bg-surface"} ${ASPECT[format]}`}
              >
                Ton navigateur ne lit pas la vidéo.
              </video>
            ) : (
              <p className="flex items-center gap-2 text-sm text-muted">
                <LoaderCircle className="size-4 animate-spin" aria-hidden />
                Chargement du lecteur…
              </p>
            )}
            <div className="mt-2 flex gap-3 text-sm">
              {link ? (
                <a href={link.downloadUrl} className="inline-flex items-center gap-1 text-muted hover:text-ink">
                  <Download className="size-4" aria-hidden />
                  Télécharger
                </a>
              ) : null}
              <button type="button" className="text-danger hover:text-ink" onClick={() => onDelete(item)}>Supprimer</button>
            </div>
          </div>
        );
      })}
    </li>
  );
}

function BackgroundPicker({
  backgrounds,
  mode,
  onMode,
  color,
  onColor,
  value,
  onChange,
  disabled,
}: {
  backgrounds: BackgroundChoice[] | null;
  mode: BackdropMode;
  onMode: (mode: BackdropMode) => void;
  color: string;
  onColor: (color: string) => void;
  value: string;
  onChange: (id: string) => void;
  disabled: boolean;
}) {
  const manage = (
    <Link href="/fonds" className="text-xs text-muted underline-offset-4 transition-colors duration-150 hover:text-ink hover:underline">
      Gérer les fonds
    </Link>
  );
  const selected = backgrounds?.find((background) => background.id === value) ?? null;
  const hex = solidHex(color);
  return (
    <div className="flex flex-col gap-2">
      <label htmlFor="render-backdrop" className="text-sm font-medium">
        Fond
      </label>
      <Select id="render-backdrop" value={mode} onChange={(event) => onMode(event.target.value as BackdropMode)} disabled={disabled} className="max-w-xs">
        <option value="decor">Décor</option>
        <option value="solid">Couleur unie</option>
        <option value="transparent">Transparent</option>
      </Select>
      {mode === "solid" ? (
        <div className="flex flex-wrap items-center gap-3">
          <input type="color" aria-label="Sélecteur de couleur" value={hex ?? SOLID_BACKDROP_DEFAULT} disabled={disabled} onChange={(event) => onColor(event.target.value)} className="size-10 cursor-pointer rounded-md border border-line bg-black" />
          <input aria-label="Code HEX" value={color} disabled={disabled} onChange={(event) => onColor(event.target.value)} spellCheck={false} className="h-10 w-32 rounded-lg border border-line bg-black px-3 font-mono text-sm uppercase outline-none focus:border-accent" />
        </div>
      ) : null}
      {mode === "transparent" ? (
        <p className="text-xs text-quiet">WebM avec fond transparent, voix synchronisée, personnage tel que filmé. Sans décor, titre, sous-titres ni signature.</p>
      ) : null}
      {mode === "decor" ? (
      <>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <div className="aspect-[9/16] w-10 shrink-0 overflow-hidden rounded-md border border-line bg-[radial-gradient(circle_at_50%_30%,#3a1d08,#0b0b0c_70%)]">
          {selected?.imageUrl && (
            // URL signée temporaire de Storage : pas d'optimisation next/image.
            // eslint-disable-next-line @next/next/no-img-element
            <img src={selected.imageUrl} alt="" className="size-full object-cover" />
          )}
        </div>
        <Select
          id="render-background"
          value={value}
          onChange={(event) => onChange(event.target.value)}
          disabled={disabled}
          aria-describedby="render-background-hint"
          className="max-w-xs"
        >
          <option value="">Dégradé par défaut</option>
          {(backgrounds ?? []).map((background) => (
            <option key={background.id} value={background.id}>
              {background.name}
            </option>
          ))}
        </Select>
        {manage}
      </div>
      <p id="render-background-hint" className="text-xs text-quiet">
        Image derrière le personnage détouré, recadrée pour remplir l&apos;écran, pour les prochains montages. Sans image, le dégradé actuel est conservé.
      </p>
      </>
      ) : null}
    </div>
  );
}

function MusicPicker({
  music,
  value,
  onChange,
  volume,
  onVolumeChange,
  disabled,
}: {
  music: MusicChoice[] | null;
  value: string;
  onChange: (id: string) => void;
  volume: number;
  onVolumeChange: (volume: number) => void;
  disabled: boolean;
}) {
  const manage = (
    <Link href="/musiques" className="text-xs text-muted underline-offset-4 transition-colors duration-150 hover:text-ink hover:underline">
      Gérer les musiques
    </Link>
  );
  if (music === null) {
    return <p className="text-xs text-muted">Musiques indisponibles pour le moment : le montage se fera sans musique.</p>;
  }
  if (music.length === 0) {
    return (
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-muted">
        <span>Musique : aucune. Importe une piste pour la jouer sous la voix du personnage.</span>
        {manage}
      </div>
    );
  }
  const selected = music.find((track) => track.id === value) ?? null;
  return (
    <div className="flex flex-col gap-2">
      <label htmlFor="render-music" className="text-sm font-medium">
        Musique
      </label>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <Select
          id="render-music"
          value={value}
          onChange={(event) => onChange(event.target.value)}
          disabled={disabled}
          aria-describedby="render-music-hint"
          className="max-w-xs"
        >
          <option value="">Aucune</option>
          {music.map((track) => (
            <option key={track.id} value={track.id}>
              {track.name}
            </option>
          ))}
        </Select>
        {manage}
      </div>
      {selected && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <label htmlFor="render-music-volume" className="text-xs text-muted">
            Volume sous la voix
          </label>
          <input
            id="render-music-volume"
            type="range"
            min={MUSIC_VOLUME_MIN}
            max={MUSIC_VOLUME_MAX}
            step={5}
            value={volume}
            onChange={(event) => onVolumeChange(Number(event.target.value))}
            disabled={disabled}
            className="w-40 cursor-pointer accent-accent disabled:cursor-not-allowed disabled:opacity-50"
          />
          <span className="w-10 text-xs tabular-nums text-muted">{volume} %</span>
          {selected.trackUrl && (
            <audio key={selected.id} ref={quietPlayer} controls preload="none" src={selected.trackUrl} className="h-9 w-full max-w-xs">
              <track kind="captions" />
            </audio>
          )}
        </div>
      )}
      <p id="render-music-hint" className="text-xs text-quiet">
        Jouée en boucle, avec une entrée et une sortie en fondu, discrète sous la voix et plus présente sur la signature de fin.
      </p>
    </div>
  );
}

function SignaturePicker({
  signatures,
  value,
  onChange,
  onCreate,
  disabled,
}: {
  signatures: SignatureChoice[] | null;
  value: string;
  onChange: (id: string) => void;
  onCreate: () => void;
  disabled: boolean;
}) {
  const manage = (
    <>
      <button type="button" onClick={onCreate} disabled={disabled} className={buttonSecondary}>
        <Plus className="size-4" aria-hidden />
        Nouvelle signature
      </button>
      <Link href="/signatures" className="text-xs text-muted underline-offset-4 transition-colors duration-150 hover:text-ink hover:underline">
        Gérer les signatures
      </Link>
    </>
  );
  if (signatures === null) {
    return <p className="text-xs text-muted">Signatures indisponibles pour le moment : le montage se fera sans signature de fin.</p>;
  }
  if (signatures.length === 0) {
    return (
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-muted">
        <span>Pas encore de signature de fin.</span>
        {manage}
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-2">
      <label htmlFor="render-signature" className="text-sm font-medium">
        Signature de fin
      </label>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <Select
          id="render-signature"
          value={value}
          onChange={(event) => onChange(event.target.value)}
          disabled={disabled}
          aria-describedby="render-signature-hint"
          className="max-w-xs"
        >
          <option value="">Aucune</option>
          {signatures.map((signature) => (
            <option key={signature.id} value={signature.id}>
              {signature.name}
            </option>
          ))}
        </Select>
        {manage}
      </div>
      <p id="render-signature-hint" className="text-xs text-quiet">
        Carte de {SIGNATURE_SECONDS} s après la voix, pour les prochains montages. Les vidéos déjà montées ne changent pas.
      </p>
    </div>
  );
}

function RenderStatus({ render, ready, stalled, stale }: { render: ProjectRender | undefined; ready: boolean; stalled: boolean; stale: boolean }) {
  if (!render) {
    return (
      <span className="text-xs text-muted tabular-nums">
        {ready ? `Pas encore monté · environ ${RENDER_ESTIMATED_MINUTES} min de rendu` : "En attente de la vidéo du personnage pour ce format"}
      </span>
    );
  }
  if (stalled) {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs text-danger" aria-live="polite">
        <AlertTriangle className="size-3.5" aria-hidden />
        Rendu bloqué depuis le {formatDate(render.submittedAt)} : relance-le.
      </span>
    );
  }
  if (render.state === "queued" || render.state === "running") {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs text-accent-soft tabular-nums" aria-live="polite">
        {render.state === "queued" ? <Clock className="size-3.5" aria-hidden /> : <LoaderCircle className="size-3.5 animate-spin" aria-hidden />}
        {render.state === "queued" ? "En attente d'un runner GitHub" : "Rendu en cours"} · lancé le {formatDate(render.submittedAt)} · environ{" "}
        {RENDER_ESTIMATED_MINUTES} min
      </span>
    );
  }
  if (render.state === "failed") {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs text-danger" aria-live="polite">
        <AlertTriangle className="size-3.5" aria-hidden />
        {render.error ?? "Le rendu a échoué."}
      </span>
    );
  }
  return (
    <span className={`inline-flex flex-wrap items-center gap-x-1.5 text-xs tabular-nums ${stale ? "text-danger" : "text-ready"}`} aria-live="polite">
      {stale ? <AlertTriangle className="size-3.5" aria-hidden /> : <Check className="size-3.5" aria-hidden />}
      {stale ? "Périmé : la vidéo du personnage a changé" : "Vidéo finale prête"}
      <span className="text-quiet">
        {render.backgroundName && ` · fond « ${render.backgroundName} »`}
        {render.musicName && ` · musique « ${render.musicName} »${render.musicVolume ? ` (${render.musicVolume} %)` : ""}`}
        {render.signatureName &&
          ` · signature « ${render.signatureName} »${render.signatureCustomized ? " (personnalisée)" : ""}`}
        {render.sizeBytes !== null && ` · ${formatMegabytes(render.sizeBytes)}`}
        {render.renderSeconds !== null && ` · rendu en ${Math.round(render.renderSeconds / 60) || 1} min`}
        {render.completedAt && ` · le ${formatDate(render.completedAt)}`}
      </span>
    </span>
  );
}
