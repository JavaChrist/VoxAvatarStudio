"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle, Check, Clapperboard, Clock, LoaderCircle, RefreshCw, UserRound, Video } from "lucide-react";
import { ANIMATION_GESTURES, ANIMATION_GESTURE_LABELS, ANIMATION_PROMPT_MAX, animationPresetText, gestureForPrompt, type AnimationGesture } from "@/features/projects/animation";
import { CHARACTER_LABELS, type Appearance } from "@/features/projects/appearance";
import { formatDate } from "@/features/projects/ProjectStatusBadge";
import type { VideoFormat } from "@/features/projects/schema";
import { hasPartnerLines, isUnison, sceneSpeakers, type Script, type Speaker } from "@/features/projects/script";
import {
  avatarAppearance,
  avatarKey,
  estimateAvatarCostUsd,
  estimateAvatarMinutes,
  isAvatarOtherAppearance,
  avatarJustFinished,
  isAvatarPending,
  isAvatarStale,
  isAvatarStalled,
  sceneNumber,
  type AvatarVideo,
  type AvatarVideos,
} from "@/features/projects/video";
import { isVoiceStale, voiceCharacter, type Voice } from "@/features/projects/voice";
import { buttonPrimary, buttonSecondary } from "@/ui/buttons";
import { inputClass } from "@/ui/fields";
import { Select } from "@/ui/Select";
import { quietPlayer } from "@/ui/media";
import { useModal } from "@/ui/modal/ModalProvider";
import { SPEND_MESSAGES } from "@/features/budget/spend-messages";

/** Messages affichés pour chaque code d'erreur renvoyé par l'API. */
const VIDEO_ERRORS: Record<string, string> = {
  ...SPEND_MESSAGES,
  not_configured: "La clé fal.ai n'est pas configurée sur le serveur.",
  format_invalid: "Ce format n'est pas prévu pour ce projet.",
  voice_missing: "Ce projet n'a pas encore de voix. Génère-la d'abord.",
  voice_stale: "La voix ne correspond plus au script ou au personnage. Régénère la voix avant la vidéo.",
  appearance_missing: "Aucune tenue choisie. Choisis un personnage et sa tenue dans le panneau Personnage.",
  in_progress: "Une génération est déjà en cours pour ce projet. Patiente quelques secondes.",
  already_running: "Une vidéo est déjà en cours pour ce clip.",
  scene_invalid: "Cette réplique n'existe plus dans le script.",
  scene_voice_missing: "Cette réplique n'a pas de voix enregistrée. Régénère la voix.",
  reference_missing: "L'image de référence du personnage est introuvable dans Storage (npm run upload:character).",
  provider_busy: "fal.ai est saturé pour le moment. Réessaie dans une minute.",
  provider_error: "Le service fal.ai ne répond pas pour le moment. Réessaie dans un instant.",
  prompt_invalid: "L'instruction d'animation est trop longue.",
  network: "La connexion au serveur a échoué. Vérifie ta connexion et réessaie.",
};

/** Intervalle de suivi tant qu'une vidéo est en cours chez fal (le suivi est gratuit). */
const POLL_MS = 15_000;

/** Classes d'aspect du lecteur pour chaque format. */
const ASPECT: Record<VideoFormat, string> = { "9:16": "aspect-[9/16] max-w-[280px]", "4:5": "aspect-[4/5] max-w-[360px]", "1:1": "aspect-square max-w-[400px]" };

const formatUsd = (amount: number) =>
  amount.toLocaleString("fr-FR", { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 2 });
const formatSeconds = (seconds: number) => `${seconds.toLocaleString("fr-FR", { maximumFractionDigits: 1 })} s`;

type PlaybackUrls = Partial<Record<string, { url: string; expiresAt: string }>>;
type VideoState = { status: string; avatars: AvatarVideos; partnerAvatars: AvatarVideos; urls: PlaybackUrls };

/**
 * Un clip à générer : tout le texte d'un coup, ou une seule réplique avec son locuteur. Une réplique dite par les deux
 * personnages en a deux, un par personnage : `key` les range chacun dans la carte de son personnage, `playbackKey` les
 * distingue à l'écran.
 */
type Clip = { key: string; playbackKey: string; format: VideoFormat; scene: number | null; speaker: Speaker; unison: boolean; seconds: number };

/** Suivi gratuit : le serveur interroge fal, copie les vidéos terminées et renvoie des liens de lecture. */
async function fetchVideoState(projectId: string): Promise<VideoState | "unauthorized" | null> {
  try {
    const response = await fetch(`/api/projects/${projectId}/video`, { cache: "no-store" });
    if (response.status === 401) return "unauthorized";
    return response.ok ? ((await response.json()) as VideoState) : null;
  } catch {
    // Réseau coupé : le prochain suivi réessaiera.
    return null;
  }
}

interface Props {
  projectId: string;
  formats: VideoFormat[];
  script: Script | null;
  voice: Voice | null;
  /** Tenue et pose actuelles de Chris dans ce projet ; null : rien de choisi, la génération est bloquée. */
  appearance: Appearance | null;
  /** Second personnage du projet, s'il y en a un. */
  partner: Appearance | null;
  animationPrompt: string;
  initialAvatars: AvatarVideos;
  /** Clips du second personnage : rangés à part pour qu'une réplique n'écrase jamais celle de l'autre. */
  initialPartnerAvatars: AvatarVideos;
}

export function VideoPanel({
  projectId,
  formats,
  script,
  voice,
  appearance,
  partner,
  animationPrompt: initialPrompt,
  initialAvatars,
  initialPartnerAvatars,
}: Props) {
  const router = useRouter();
  const modal = useModal();
  const [avatars, setAvatars] = useState<AvatarVideos>(initialAvatars);
  const [partnerAvatars, setPartnerAvatars] = useState<AvatarVideos>(initialPartnerAvatars);
  const [urls, setUrls] = useState<PlaybackUrls>({});
  const [starting, setStarting] = useState<string | null>(null);
  const [instructions, setInstructions] = useState(initialPrompt);
  const [gesture, setGesture] = useState<AnimationGesture | "">(gestureForPrompt(initialPrompt));
  // Un seul renouvellement automatique du lien de lecture par clip, pour ne pas boucler si le fichier est absent.
  const retried = useRef(new Set<string>());
  const lastStatus = useRef<string | null>(null);
  const seenAvatars = useRef({ ...initialAvatars, ...initialPartnerAvatars });

  /** Applique l'état renvoyé par le suivi. */
  const apply = useCallback(
    (data: VideoState) => {
      const all = { ...data.avatars, ...data.partnerAvatars };
      const finished = avatarJustFinished(seenAvatars.current, all);
      seenAvatars.current = all;
      setAvatars(data.avatars);
      setPartnerAvatars(data.partnerAvatars ?? {});
      setUrls(data.urls);
      // Le statut ne change pas si le projet était déjà « Vidéo prête ». Les autres panneaux restent alors sur l'ancienne génération.
      if (finished || (lastStatus.current !== null && lastStatus.current !== data.status)) router.refresh();
      lastStatus.current = data.status;
    },
    [router],
  );

  const poll = useCallback(
    () =>
      fetchVideoState(projectId).then((data) => {
        if (data === "unauthorized") router.replace("/connexion");
        else if (data) apply(data);
      }),
    [projectId, router, apply],
  );

  const everyVideo = [...Object.values(avatars), ...Object.values(partnerAvatars)];
  const pending = everyVideo.some((video) => isAvatarPending(video) && !isAvatarStalled(video));
  const hasAny = everyVideo.length > 0;

  // Premier suivi au chargement (liens de lecture demandés dans le navigateur, jamais dans le HTML serveur).
  const mounted = useRef(hasAny);
  useEffect(() => {
    if (!mounted.current) return;
    mounted.current = false;
    void poll();
  }, [poll]);

  // Suivi régulier tant qu'une vidéo est en cours, en pause quand l'onglet est masqué.
  useEffect(() => {
    if (!pending) return;
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") void poll();
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [pending, poll]);

  const onVideoError = (key: string) => {
    // Lien expiré (15 min) : on en redemande un une fois.
    if (retried.current.has(key)) return;
    retried.current.add(key);
    void poll();
  };

  /** Lance un clip et renvoie le code d'erreur, ou null si c'est parti. */
  const submit = useCallback(
    async (clip: Clip): Promise<string | null> => {
      setStarting(clip.playbackKey);
      try {
        const response = await fetch(`/api/projects/${projectId}/video`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            format: clip.format,
            ...(clip.scene == null ? {} : { scene: clip.scene, speaker: clip.speaker }),
            animationPrompt: instructions,
          }),
        });
        if (response.status === 401) {
          router.replace("/connexion");
          return null;
        }
        const data = await response.json().catch(() => null);
        if (!response.ok || !data?.project?.avatars) return typeof data?.error === "string" ? data.error : "provider_error";
        setAvatars(data.project.avatars);
        setPartnerAvatars(data.project.partnerAvatars ?? {});
        retried.current.delete(clip.playbackKey);
        return null;
      } catch {
        return "network";
      } finally {
        setStarting(null);
      }
    },
    [projectId, router, instructions],
  );

  if (!voice || !script) {
    return (
      <section className="mt-10 rounded-lg border border-line px-6 py-8 text-center">
        <Video className="mx-auto size-6 text-quiet" aria-hidden />
        <p className="mt-3 text-sm font-medium">Vidéo</p>
        <p className="mx-auto mt-2 max-w-sm text-sm text-muted">La vidéo sera disponible une fois la voix générée.</p>
      </section>
    );
  }

  const voiceStale = isVoiceStale(voice, script, appearance, partner);
  // Duo : un clip par réplique, avec la voix de cette réplique seule. Jamais de silence envoyé à Kling.
  const duo = partner !== null && hasPartnerLines(script.scenes) && (voice.scenes?.length ?? 0) === script.scenes.length;

  const clipsOf = (format: VideoFormat): Clip[] => {
    if (!duo) return [{ key: format, playbackKey: format, format, scene: null, speaker: "main", unison: false, seconds: voice.durationSeconds }];
    // Réplique dite à deux voix : un clip par personnage, chacun avec sa propre voix.
    return script.scenes.flatMap((line, index) => {
      const timing = voice.scenes![index]!;
      const key = avatarKey(format, index);
      return sceneSpeakers(line).map((speaker) => {
        const unison = speaker === "partner" && isUnison(line);
        return { key, playbackKey: `${key}${unison ? "-duo" : ""}`, format, scene: index, speaker, unison, seconds: timing.end - timing.start };
      });
    });
  };

  const clipAppearance = (clip: Clip) => (clip.speaker === "partner" ? partner : appearance);
  const clipVideo = (clip: Clip) => (clip.speaker === "partner" ? partnerAvatars : avatars)[clip.key];

  const start = async (clip: Clip) => {
    const current = clipVideo(clip);
    const who = CHARACTER_LABELS[voiceCharacter(clipAppearance(clip))];
    const label = clip.scene == null ? clip.format : `${clip.format}, réplique ${sceneNumber(clip.scene)}`;
    const ok = await modal.confirm({
      title: current ? `Relancer la vidéo ${label} ?` : `Générer la vidéo ${label} ?`,
      body: [
        `Kling AI Avatar v2 Pro (fal.ai) anime ${who} sur fond vert avec ${formatSeconds(clip.seconds)} de voix.`,
        `Coût estimé : environ ${formatUsd(estimateAvatarCostUsd(clip.seconds))} (0,115 $ par seconde de vidéo, fin silencieuse comprise), un appel facturé sur ton compte fal.`,
        `Durée estimée : environ ${estimateAvatarMinutes(clip.seconds)} min. Tu peux quitter la page ou fermer l'application : la vidéo est récupérée automatiquement dès qu'elle est prête.`,
        current?.state === "done" ? "La vidéo actuelle de ce clip sera remplacée." : "",
      ]
        .filter(Boolean)
        .join(" "),
      confirmLabel: current ? "Relancer" : "Générer",
      cancelLabel: "Annuler",
    });
    if (!ok) return;
    const error = await submit(clip);
    if (error) await modal.error({ title: "Vidéo impossible à lancer", body: VIDEO_ERRORS[error] ?? "La vidéo n'a pas pu être lancée. Réessaie dans un instant." });
    else router.refresh();
  };

  /** Duo : lance les clips manquants d'un format, un par un (le projet n'accepte qu'une génération à la fois). */
  const startMissing = async (format: VideoFormat, missing: Clip[]) => {
    const seconds = missing.reduce((total, clip) => total + clip.seconds, 0);
    const ok = await modal.confirm({
      title: `Générer les ${missing.length} clips manquants en ${format} ?`,
      body:
        `Un clip par réplique, chacun avec la voix de son personnage : ${formatSeconds(seconds)} de voix en tout, ` +
        `soit environ ${formatUsd(estimateAvatarCostUsd(seconds))} et ${estimateAvatarMinutes(seconds)} min de génération. ` +
        `Les appels partent l'un après l'autre et sont tous facturés sur ton compte fal.`,
      confirmLabel: "Générer",
      cancelLabel: "Annuler",
    });
    if (!ok) return;
    for (const clip of missing) {
      const error = await submit(clip);
      if (error) {
        await modal.error({
          title: "Génération interrompue",
          body: `Réplique ${sceneNumber(clip.scene ?? 0)} : ${VIDEO_ERRORS[error] ?? "la vidéo n'a pas pu être lancée."} Les clips suivants n'ont pas été lancés.`,
        });
        break;
      }
    }
    router.refresh();
  };

  return (
    <section className="mt-10 flex flex-col gap-4" aria-busy={pending || starting !== null}>
      <h2 className="flex items-center gap-2 text-sm font-medium">
        <Clapperboard className="size-4 text-quiet" aria-hidden />
        Vidéo
      </h2>

      {voiceStale && (
        <p className="flex items-center gap-2 rounded-lg border border-danger/60 px-4 py-3 text-sm text-danger">
          <AlertTriangle className="size-4 shrink-0" aria-hidden />
          La voix ne correspond plus au script ou au personnage : régénère-la avant de lancer une vidéo.
        </p>
      )}

      {!appearance && (
        <p className="flex items-center gap-2 rounded-lg border border-accent/60 px-4 py-3 text-sm text-accent-soft">
          <UserRound className="size-4 shrink-0" aria-hidden />
          Choisis un personnage et sa tenue dans le panneau Personnage avant de générer une vidéo.
        </p>
      )}

      <div className="flex flex-col gap-2">
        <label htmlFor="animation-gesture" className="text-sm font-medium">Gestuelle</label>
        <Select
          id="animation-gesture"
          value={gesture}
          disabled={pending || starting !== null}
          onChange={(event) => {
            const next = event.target.value as AnimationGesture | "";
            setGesture(next);
            if (next && next !== "custom") setInstructions(animationPresetText(next, voiceCharacter(appearance)));
            if (!next) setInstructions("");
          }}
        >
          <option value="">Aucune instruction</option>
          {ANIMATION_GESTURES.map((item) => (
            <option key={item} value={item}>{ANIMATION_GESTURE_LABELS[item]}</option>
          ))}
        </Select>
        <label htmlFor="animation-prompt" className="text-sm font-medium">Instructions d&apos;animation</label>
        <textarea
          id="animation-prompt"
          value={instructions}
          maxLength={ANIMATION_PROMPT_MAX}
          disabled={pending || starting !== null}
          rows={3}
          placeholder="Vide : Kling choisit une gestuelle naturelle."
          onChange={(event) => {
            const next = event.target.value;
            setInstructions(next);
            setGesture(gestureForPrompt(next));
          }}
          className={inputClass}
        />
        <p className="text-xs text-quiet">
          Une instruction guide les mouvements et demande de conserver l&apos;identité, le style 3D, la tenue et le cadrage de la référence. Une pose assise ne passe pas en plein pied.
        </p>
      </div>

      {formats.map((format) => {
        const clips = clipsOf(format);
        const missing = clips.filter((clip) => {
          const video = clipVideo(clip);
          return !video || video.state === "failed" || isAvatarStalled(video) || isAvatarStale(video, voice, clipAppearance(clip), instructions);
        });
        return (
          <div key={format} className="flex flex-col gap-2">
            {duo && (
              <div className="flex flex-wrap items-center justify-between gap-3">
                <span className="text-sm font-medium tabular-nums">{format}</span>
                {missing.length > 1 && (
                  <button
                    type="button"
                    onClick={() => startMissing(format, missing)}
                    disabled={!appearance || !partner || voiceStale || pending || starting !== null}
                    className={buttonSecondary}
                  >
                    <Video className="size-4" aria-hidden />
                    Générer les {missing.length} clips manquants ({formatUsd(estimateAvatarCostUsd(missing.reduce((total, clip) => total + clip.seconds, 0)))})
                  </button>
                )}
              </div>
            )}
            <ul className="flex flex-col gap-4">
              {clips.map((clip) => (
                <ClipRow
                  key={clip.playbackKey}
                  clip={clip}
                  video={clipVideo(clip)}
                  voice={voice}
                  appearance={clipAppearance(clip)}
                  animationPrompt={instructions}
                  url={urls[clip.playbackKey]?.url}
                  disabled={!clipAppearance(clip) || voiceStale || starting !== null}
                  starting={starting === clip.playbackKey}
                  onStart={() => start(clip)}
                  onVideoError={() => onVideoError(clip.playbackKey)}
                />
              ))}
            </ul>
          </div>
        );
      })}

      <p className="text-xs text-quiet">
        Kling AI Avatar v2 Pro via fal.ai · fond vert, le détourage viendra au montage · lien de lecture privé, valable 15 min.
        {duo && " Un clip par réplique : chacun ne contient que la voix de son personnage, le montage recollera le tout."}
        {duo && script.scenes.some(isUnison) && " Une réplique dite à deux voix compte deux clips, un par personnage."}
      </p>
    </section>
  );
}

interface RowProps {
  clip: Clip;
  video: AvatarVideo | undefined;
  voice: Voice;
  appearance: Appearance | null;
  animationPrompt: string;
  url: string | undefined;
  disabled: boolean;
  starting: boolean;
  onStart: () => void;
  onVideoError: () => void;
}

function ClipRow({ clip, video, voice, appearance, animationPrompt, url, disabled, starting, onStart, onVideoError }: RowProps) {
  const stalled = video ? isAvatarStalled(video) : false;
  const pending = video ? isAvatarPending(video) && !stalled : false;
  const stale = video ? isAvatarStale(video, voice, appearance, animationPrompt) : false;
  const canStart = !pending && !disabled;
  const title =
    clip.scene == null
      ? clip.format
      : `${clip.format} · réplique ${sceneNumber(clip.scene)} · ${CHARACTER_LABELS[voiceCharacter(appearance)]}${
          clip.unison ? " · à deux voix" : ""
        }`;

  const button = (
    <button type="button" onClick={onStart} disabled={!canStart} className={!video || stale || video.state === "failed" || stalled ? buttonPrimary : buttonSecondary}>
      {starting ? (
        <LoaderCircle className="size-4 animate-spin" aria-hidden />
      ) : video ? (
        <RefreshCw className="size-4" aria-hidden />
      ) : (
        <Video className="size-4" aria-hidden />
      )}
      {starting ? "Lancement…" : video ? "Relancer" : `Générer (${formatUsd(estimateAvatarCostUsd(clip.seconds))})`}
    </button>
  );

  return (
    <li className={`rounded-lg border ${stale && video?.state === "done" ? "border-danger/60" : "border-line"}`}>
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
        <div className="flex min-w-0 flex-col gap-1">
          <span className="text-sm font-medium tabular-nums">{title}</span>
          <RowStatus video={video} voice={voice} appearance={appearance} seconds={clip.seconds} stalled={stalled} stale={stale} />
        </div>
        {!pending && button}
      </div>

      {video?.state === "done" && (
        <div className="border-t border-line p-4">
          {url ? (
            <video
              key={url}
              ref={quietPlayer}
              controls
              playsInline
              preload="metadata"
              src={url}
              onError={onVideoError}
              className={`mx-auto w-full rounded-md bg-surface ${ASPECT[clip.format]}`}
            >
              Ton navigateur ne lit pas la vidéo.
            </video>
          ) : (
            <p className="flex items-center gap-2 text-sm text-muted">
              <LoaderCircle className="size-4 animate-spin" aria-hidden />
              Chargement du lecteur…
            </p>
          )}
        </div>
      )}
    </li>
  );
}

/** Ce qui a changé depuis la génération d'une vidéo périmée : la voix, la tenue ou la pose. */
function staleLabel(video: AvatarVideo, voice: Voice, appearance: Appearance | null) {
  const changed: string[] = [];
  if (video.voiceGeneratedAt !== voice.generatedAt) changed.push("la voix");
  if (isAvatarOtherAppearance(video, appearance)) {
    changed.push(appearance && avatarAppearance(video).outfit === appearance.outfit ? "la pose" : "la tenue");
  }
  return `Périmée : ${changed.join(" et ")} ${changed.length > 1 ? "ont" : "a"} changé`;
}

interface StatusProps {
  video: AvatarVideo | undefined;
  voice: Voice;
  appearance: Appearance | null;
  /** Durée de voix de ce clip : toute la voix, ou la seule réplique. */
  seconds: number;
  stalled: boolean;
  stale: boolean;
}

function RowStatus({ video, voice, appearance, seconds, stalled, stale }: StatusProps) {
  if (!video) {
    return (
      <span className="text-xs text-muted tabular-nums">
        Pas encore générée · {formatSeconds(seconds)} de voix · environ {estimateAvatarMinutes(seconds)} min de génération
      </span>
    );
  }
  if (stalled) {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs text-danger" aria-live="polite">
        <AlertTriangle className="size-3.5" aria-hidden />
        Toujours pas de vidéo (lancée le {formatDate(video.submittedAt)}) : recharge la page pour revérifier chez fal avant de relancer.
      </span>
    );
  }
  if (isAvatarPending(video) && video.falOutput) {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs text-accent-soft" aria-live="polite">
        <LoaderCircle className="size-3.5 animate-spin" aria-hidden />
        Vidéo générée chez fal, récupération en cours
      </span>
    );
  }
  if (video.state === "queued" || video.state === "running") {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs text-accent-soft tabular-nums" aria-live="polite">
        {video.state === "queued" ? <Clock className="size-3.5" aria-hidden /> : <LoaderCircle className="size-3.5 animate-spin" aria-hidden />}
        {video.state === "queued" ? "En file d'attente chez fal" : "Génération en cours"} · lancée le {formatDate(video.submittedAt)} · environ{" "}
        {estimateAvatarMinutes(video.voiceSeconds)} min, {formatUsd(video.estimatedCostUsd)} estimés
      </span>
    );
  }
  if (video.state === "failed") {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs text-danger" aria-live="polite">
        <AlertTriangle className="size-3.5" aria-hidden />
        {video.error ?? "La génération a échoué."}
      </span>
    );
  }
  return (
    <span className={`inline-flex flex-wrap items-center gap-x-1.5 text-xs tabular-nums ${stale ? "text-danger" : "text-ready"}`} aria-live="polite">
      {stale ? <AlertTriangle className="size-3.5" aria-hidden /> : <Check className="size-3.5" aria-hidden />}
      {stale ? staleLabel(video, voice, appearance) : "Prête"}
      <span className="text-quiet">
        · {video.durationSeconds !== null ? formatSeconds(video.durationSeconds) : "durée inconnue"}
        {video.costUsd !== null && ` · ${formatUsd(video.costUsd)} d'après la durée (tarif Studio)`}
        {video.completedAt && ` · le ${formatDate(video.completedAt)}`}
      </span>
    </span>
  );
}
