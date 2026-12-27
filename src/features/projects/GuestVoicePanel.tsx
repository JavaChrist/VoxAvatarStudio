"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { AudioLines, LoaderCircle, Mic, Pause, Play, Square, Trash2 } from "lucide-react";
import { characterLabel, type CharacterId } from "@/features/projects/appearance";
import type { GuestVoiceAssignment, GuestVoiceLibraryItem } from "@/features/projects/guest-voice";
import { GUEST_VOICE_MAX_BYTES, GUEST_VOICE_READING_TEXT } from "@/features/projects/guest-voice";
import {
  downsample,
  encodeMonoWav,
  GUEST_VOICE_RECORD_MAX_SECONDS,
  GUEST_VOICE_RECORD_MIN_SECONDS,
  GUEST_VOICE_WAV_RATE,
  mixToMono,
  recordingSecondsOk,
} from "@/features/projects/guest-voice-wav";
import { buttonDanger, buttonSecondary } from "@/ui/buttons";
import { inputClass, textareaClass } from "@/ui/fields";
import { Select } from "@/ui/Select";
import { DEFAULT_PLAYER_VOLUME, quietPlayer } from "@/ui/media";
import { useModal } from "@/ui/modal/ModalProvider";

const ERRORS: Record<string, string> = {
  not_configured: "La clé ElevenLabs n'est pas configurée sur le serveur.",
  not_a_guest: "Seuls les invités ont une voix réglable ici. Chris et Inès restent sur le coffre.",
  voice_invalid: "Cette voix n'est pas reconnue.",
  voice_unknown: "Cette voix n'est plus sur le compte ElevenLabs. Recharge la liste.",
  sample_missing: "Ajoute un fichier audio (MP3, WAV ou M4A).",
  sample_too_large: "L'extrait dépasse 4 Mo. Exporte-le en MP3 (1 à 2 min).",
  sample_invalid: "Le fichier n'est pas un MP3, WAV ou M4A lisible.",
  mic_denied: "Le navigateur a refusé le micro. Autorise-le pour cet onglet, puis réessaie.",
  mic_unavailable: "Aucun micro n'est disponible sur cet appareil.",
  record_too_short: `Lis au moins ${GUEST_VOICE_RECORD_MIN_SECONDS} secondes, d'une traite, dans un endroit calme.`,
  provider_busy: "ElevenLabs est saturé pour le moment. Réessaie dans une minute.",
  provider_error: "ElevenLabs n'a pas pu créer ou lister la voix. Réessaie.",
  quota: "Le quota ElevenLabs (crédits ou opérations voix) est épuisé. Vérifie l'abonnement, puis réessaie.",
  permission:
    "La clé API ElevenLabs n'a pas le droit de créer des voix. Dans elevenlabs.io → API Keys, passe Voices en Write (Instant Voice Clone) sur la clé de Vox, puis réessaie. En attendant, tu peux associer une voix déjà dans la liste.",
  slots: "Plus de place pour une voix custom sur le compte ElevenLabs. Supprime une voix dans My Voices, puis réessaie.",
  plan: "Ce forfait ElevenLabs n'inclut pas le clone depuis un extrait. Associe une voix déjà dans la liste, ou change de forfait.",
  preview_unavailable: "ElevenLabs n'a pas d'extrait pour cette voix. Tu peux l'associer quand même.",
};

async function blobToWavFile(blob: Blob): Promise<File> {
  const ctx = new AudioContext();
  try {
    const decoded = await ctx.decodeAudioData(await blob.arrayBuffer());
    const samples = downsample(mixToMono(decoded), decoded.sampleRate, GUEST_VOICE_WAV_RATE);
    return new File([encodeMonoWav(samples, GUEST_VOICE_WAV_RATE)], "extrait.wav", { type: "audio/wav" });
  } finally {
    await ctx.close();
  }
}

const formatElapsed = (seconds: number) => {
  const whole = Math.min(GUEST_VOICE_RECORD_MAX_SECONDS, Math.max(0, Math.floor(seconds)));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
};

interface Props {
  characterId: CharacterId;
}

export function GuestVoicePanel({ characterId }: Props) {
  const router = useRouter();
  const modal = useModal();
  const name = characterLabel(characterId);
  const [assignment, setAssignment] = useState<GuestVoiceAssignment | null>(null);
  const [voices, setVoices] = useState<GuestVoiceLibraryItem[]>([]);
  const [listError, setListError] = useState<string | null>(null);
  const [selected, setSelected] = useState("");
  const [consent, setConsent] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [script, setScript] = useState(GUEST_VOICE_READING_TEXT);
  const [recording, setRecording] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [previewFile, setPreviewFile] = useState<File | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const streamRef = useRef<MediaStream | null>(null);
  const startedAtRef = useRef(0);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const previewUrlRef = useRef<string | null>(null);
  const listenRef = useRef<HTMLAudioElement | null>(null);
  const [listening, setListening] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const [assigned, library] = await Promise.all([
        fetch(`/api/characters/${encodeURIComponent(characterId)}/voice`, { cache: "no-store" }),
        fetch("/api/characters/voices", { cache: "no-store" }),
      ]);
      if (cancelled) return;
      if (assigned.status === 401 || library.status === 401) {
        router.replace("/connexion");
        return;
      }
      const assignedBody = await assigned.json().catch(() => null);
      const libraryBody = await library.json().catch(() => null);
      if (cancelled) return;
      if (assigned.ok) {
        const next = (assignedBody?.assignment ?? null) as GuestVoiceAssignment | null;
        setAssignment(next);
        setSelected(next?.voiceId ?? "");
      }
      setVoices(Array.isArray(libraryBody?.voices) ? libraryBody.voices : []);
      setListError(typeof libraryBody?.listError === "string" ? libraryBody.listError : library.ok ? null : (libraryBody?.error ?? "provider_error"));
      setLoading(false);
    })();
    return () => {
      cancelled = true;
    };
  }, [characterId, router]);

  const fail = async (error: string | undefined) => {
    await modal.error({
      title: "Voix de l'invité",
      body: ERRORS[error ?? ""] ?? "L'opération n'a pas abouti. Réessaie dans un instant.",
    });
  };

  const assignLibrary = async () => {
    if (!selected) return;
    const voice = voices.find((item) => item.id === selected);
    const ok = await modal.confirm({
      title: `Utiliser « ${voice?.name ?? selected} » pour ${name} ?`,
      body: "Cette voix servira à toutes les synthèses de cet invité, dans tous les projets. Ce n'est pas débité sur l'enveloppe du projet.",
      confirmLabel: "Associer",
      cancelLabel: "Annuler",
    });
    if (!ok) return;
    setBusy(true);
    try {
      const response = await fetch(`/api/characters/${encodeURIComponent(characterId)}/voice`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ voiceId: selected }),
      });
      if (response.status === 401) return router.replace("/connexion");
      const data = await response.json().catch(() => null);
      if (!response.ok) return fail(data?.error);
      setAssignment(data.assignment);
    } finally {
      setBusy(false);
    }
  };

  const cloneFromFile = async (file: File) => {
    if (file.size > GUEST_VOICE_MAX_BYTES) {
      await fail("sample_too_large");
      return;
    }
    if (!consent) {
      await modal.error({
        title: "Consentement requis",
        body: "Coche d'abord que tu as le droit d'utiliser cette voix (pour un enfant : accord parental).",
      });
      return;
    }
    const ok = await modal.confirm({
      title: `Créer la voix de ${name} depuis cet extrait ?`,
      body: [
        "ElevenLabs va cloner la voix (Instant Voice Clone) à partir du fichier.",
        "Cela utilise un slot de voix et une opération voix de l'abonnement ElevenLabs, pas l'enveloppe du projet.",
        "L'extrait n'est pas conservé dans Vox.",
        "Tu confirmes avoir le droit d'utiliser cette voix.",
      ].join(" "),
      confirmLabel: "Créer la voix",
      cancelLabel: "Annuler",
    });
    if (!ok) return;
    setBusy(true);
    try {
      const body = new FormData();
      body.set("file", file);
      const response = await fetch(`/api/characters/${encodeURIComponent(characterId)}/voice/clone`, { method: "POST", body });
      if (response.status === 401) return router.replace("/connexion");
      const data = await response.json().catch(() => null);
      if (!response.ok) return fail(data?.error);
      setAssignment(data.assignment);
      setSelected(data.assignment?.voiceId ?? "");
      if (data.assignment) {
        setVoices((current) =>
          current.some((voice) => voice.id === data.assignment.voiceId)
            ? current
            : [{ id: data.assignment.voiceId, name: data.assignment.voiceName }, ...current],
        );
      }
      if (data.requiresVerification) {
        await modal.info({
          title: "Vérification ElevenLabs",
          body: "Le clone est enregistré, mais ElevenLabs demande une vérification avant la synthèse. Termine-la sur elevenlabs.io, puis reviens générer la voix.",
        });
      }
    } finally {
      setBusy(false);
    }
  };

  const unlink = async () => {
    const cloned = assignment?.source === "ivc";
    const ok = await modal.destructive({
      title: `Supprimer la voix de ${name} ?`,
      body: cloned
        ? "Le clone sera retiré d'ElevenLabs. Tu pourras ensuite enregistrer un nouvel extrait et recréer la voix."
        : "Les projets avec cet invité ne pourront plus générer de voix tant qu'une autre n'est pas associée.",
      confirmLabel: "Supprimer",
      cancelLabel: "Annuler",
    });
    if (!ok) return;
    setBusy(true);
    try {
      const response = await fetch(`/api/characters/${encodeURIComponent(characterId)}/voice`, { method: "DELETE" });
      if (response.status === 401) return router.replace("/connexion");
      const data = await response.json().catch(() => null);
      if (!response.ok) return fail(data?.error);
      const removedId = assignment?.voiceId;
      setAssignment(null);
      setSelected("");
      if (cloned && removedId) {
        setVoices((current) => current.filter((voice) => voice.id !== removedId));
      }
    } finally {
      setBusy(false);
    }
  };

  const stopTracks = () => {
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
  };

  const clearPreview = () => {
    if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current);
    previewUrlRef.current = null;
    setPreviewUrl(null);
    setPreviewFile(null);
  };

  const stopListen = () => {
    listenRef.current?.pause();
    listenRef.current = null;
    setListening(false);
  };

  const toggleListen = async () => {
    if (!selected) return;
    if (listening) {
      stopListen();
      return;
    }
    const voice = voices.find((item) => item.id === selected);
    const src = voice?.previewUrl ?? `/api/characters/voices/${encodeURIComponent(selected)}/preview`;
    const audio = new Audio(src);
    audio.volume = DEFAULT_PLAYER_VOLUME;
    listenRef.current = audio;
    audio.onended = () => {
      listenRef.current = null;
      setListening(false);
    };
    audio.onerror = () => {
      listenRef.current = null;
      setListening(false);
      void fail("preview_unavailable");
    };
    setListening(true);
    try {
      await audio.play();
    } catch {
      listenRef.current = null;
      setListening(false);
      await fail("preview_unavailable");
    }
  };

  useEffect(
    () => () => {
      if (recorderRef.current?.state === "recording") recorderRef.current.stop();
      streamRef.current?.getTracks().forEach((track) => track.stop());
      if (timerRef.current) clearInterval(timerRef.current);
      if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current);
      listenRef.current?.pause();
    },
    [],
  );

  const stopRecording = () => {
    if (recorderRef.current?.state === "recording") recorderRef.current.stop();
  };

  const startRecording = async () => {
    if (!consent) {
      await modal.error({
        title: "Consentement requis",
        body: "Coche d'abord que tu as le droit d'utiliser cette voix (pour un enfant : accord parental).",
      });
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      await fail("mic_unavailable");
      return;
    }
    clearPreview();
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
    } catch (error) {
      const name = error instanceof DOMException ? error.name : "";
      await fail(name === "NotAllowedError" || name === "PermissionDeniedError" ? "mic_denied" : "mic_unavailable");
      return;
    }
    streamRef.current = stream;
    chunksRef.current = [];
    const mime = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4"].find((type) => MediaRecorder.isTypeSupported(type));
    const recorder = mime ? new MediaRecorder(stream, { mimeType: mime }) : new MediaRecorder(stream);
    recorderRef.current = recorder;
    recorder.ondataavailable = (event) => {
      if (event.data.size > 0) chunksRef.current.push(event.data);
    };
    recorder.onstop = () => {
      const blob = new Blob(chunksRef.current, { type: recorder.mimeType || "audio/webm" });
      const seconds = (Date.now() - startedAtRef.current) / 1000;
      stopTracks();
      setRecording(false);
      if (!recordingSecondsOk(seconds) && seconds < GUEST_VOICE_RECORD_MIN_SECONDS) {
        void fail("record_too_short");
        return;
      }
      void blobToWavFile(blob)
        .then((file) => {
          const url = URL.createObjectURL(file);
          previewUrlRef.current = url;
          setPreviewFile(file);
          setPreviewUrl(url);
        })
        .catch(() => fail("sample_invalid"));
    };
    recorder.start(250);
    startedAtRef.current = Date.now();
    setElapsed(0);
    setRecording(true);
    timerRef.current = setInterval(() => {
      const seconds = (Date.now() - startedAtRef.current) / 1000;
      setElapsed(seconds);
      if (seconds >= GUEST_VOICE_RECORD_MAX_SECONDS) stopRecording();
    }, 200);
  };

  const options = voices.slice();
  if (assignment && !options.some((voice) => voice.id === assignment.voiceId)) {
    options.unshift({ id: assignment.voiceId, name: assignment.voiceName });
  }

  return (
    <div className="rounded-lg border border-line p-4">
      <h3 className="flex items-center gap-2 text-sm font-medium">
        <AudioLines className="size-4 text-quiet" aria-hidden />
        Voix de {name}
      </h3>
      {loading ? (
        <p className="mt-3 flex items-center gap-2 text-sm text-muted">
          <LoaderCircle className="size-4 animate-spin" aria-hidden />
          Chargement des voix ElevenLabs…
        </p>
      ) : (
        <div className="mt-3 flex flex-col gap-4">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-sm text-muted">
              {assignment
                ? `Voix actuelle : ${assignment.voiceName}${assignment.source === "ivc" ? " (créée depuis un extrait)" : " (compte ElevenLabs)"}.`
                : "Aucune voix associée : la synthèse restera bloquée tant que tu n'en choisis pas une."}
            </p>
            {assignment && (
              <button type="button" className={buttonDanger} disabled={busy} onClick={() => void unlink()}>
                <Trash2 className="size-4" aria-hidden />
                Supprimer cette voix
              </button>
            )}
          </div>

          {listError && <p className="text-sm text-danger">{ERRORS[listError] ?? ERRORS.provider_error}</p>}

          <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
            <label className="flex min-w-0 flex-1 flex-col gap-1 text-sm">
              <span className="text-muted">Voix du compte</span>
              {options.length > 0 ? (
                <Select
                  value={selected}
                  disabled={busy}
                  onChange={(event) => {
                    stopListen();
                    setSelected(event.target.value);
                  }}
                  aria-label={`Voix ElevenLabs pour ${name}`}
                >
                  <option value="">Choisir une voix</option>
                  {options.map((voice) => (
                    <option key={voice.id} value={voice.id}>
                      {voice.name}
                    </option>
                  ))}
                </Select>
              ) : (
                <input
                  className={inputClass}
                  value={selected}
                  disabled={busy}
                  placeholder="Colle un identifiant de voix ElevenLabs"
                  onChange={(event) => {
                    stopListen();
                    setSelected(event.target.value.trim());
                  }}
                  aria-label={`Identifiant de voix ElevenLabs pour ${name}`}
                />
              )}
            </label>
            <button type="button" className={buttonSecondary} disabled={busy || !selected} onClick={() => void toggleListen()}>
              {listening ? <Pause className="size-4" aria-hidden /> : <Play className="size-4" aria-hidden />}
              {listening ? "Arrêter" : "Écouter"}
            </button>
            <button type="button" className={buttonSecondary} disabled={busy || !selected} onClick={() => void assignLibrary()}>
              Associer
            </button>
          </div>

          <div className="flex flex-col gap-2">
            <label className="flex items-start gap-2 text-sm text-muted">
              <input
                type="checkbox"
                className="mt-1 size-4 accent-accent"
                checked={consent}
                disabled={busy}
                onChange={(event) => setConsent(event.target.checked)}
              />
              <span>J&apos;ai le droit d&apos;utiliser cette voix (accord de la personne, ou parental s&apos;il s&apos;agit d&apos;un enfant).</span>
            </label>
            <label className="text-sm">
              <span className="text-muted">Fichier déjà enregistré (MP3 de préférence, 4 Mo max)</span>
              <input
                type="file"
                accept="audio/mpeg,audio/wav,audio/mp4,.mp3,.wav,.m4a"
                disabled={busy || recording}
                className="mt-1 block w-full text-sm text-ink file:mr-3 file:rounded-md file:border-0 file:bg-hover file:px-3 file:py-2 file:text-sm file:text-ink"
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  event.target.value = "";
                  if (file) void cloneFromFile(file);
                }}
              />
            </label>

            <div className="flex flex-col gap-2 rounded-lg border border-line p-3">
              <p className="text-sm text-muted">Ou lis ce texte à voix haute (au moins {GUEST_VOICE_RECORD_MIN_SECONDS} s, {GUEST_VOICE_RECORD_MAX_SECONDS} s max). Tu peux le modifier.</p>
              <textarea
                className={textareaClass}
                value={script}
                disabled={busy || recording}
                rows={8}
                onChange={(event) => setScript(event.target.value)}
                aria-label={`Texte à lire pour cloner la voix de ${name}`}
              />
              <div className="flex flex-wrap items-center gap-2">
                {recording ? (
                  <button type="button" className={buttonSecondary} onClick={stopRecording}>
                    <Square className="size-4 fill-current" aria-hidden />
                    Arrêter
                  </button>
                ) : (
                  <button type="button" className={buttonSecondary} disabled={busy} onClick={() => void startRecording()}>
                    <Mic className="size-4" aria-hidden />
                    Enregistrer la lecture
                  </button>
                )}
                <span className={`text-sm tabular-nums ${recording ? "text-accent-soft" : "text-quiet"}`}>
                  {formatElapsed(elapsed)}
                  {recording ? " · en cours" : ""}
                </span>
              </div>
              {previewUrl && previewFile && (
                <div className="flex flex-col gap-2">
                  <audio ref={quietPlayer} controls preload="metadata" src={previewUrl} className="w-full" />
                  <button type="button" className={buttonSecondary} disabled={busy} onClick={() => void cloneFromFile(previewFile)}>
                    Créer la voix avec cet enregistrement
                  </button>
                </div>
              )}
            </div>
          </div>

        </div>
      )}
    </div>
  );
}
