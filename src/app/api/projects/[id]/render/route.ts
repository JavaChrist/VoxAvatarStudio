import { isRenderPending, isRenderStalled, solidHex, type BackdropMode } from "@/features/projects/render";
import { VIDEO_FORMATS, type Project, type VideoFormat } from "@/features/projects/schema";
import { isCompositionFormat, usesClassicShort } from "@/features/projects/timeline";
import { hasEnv } from "@/server/env";
import { errorCode } from "@/server/firebase-admin";
import { deleteStoredRender, getProject, saveRender } from "@/server/projects";
import { RENDER_ERROR_STATUS, RenderError, refreshRender, renderUrls, startMontageRender, startRender } from "@/server/render";
import { isVideoBusy, isVoiceBusy, withRenderLock } from "@/server/script-lock";
import { getSessionUser } from "@/server/session";
import { estimateExportCostUsd, exportIsMetered } from "@/features/projects/pricing";
import { usdToMicros } from "@/features/budget/money";
import { runStudioPaid, SpendBusyError, spendErrorResponse } from "@/server/spend";
import { getSignature } from "@/server/signatures";
import type { Signature } from "@/features/signatures/schema";
import type { Background } from "@/features/backgrounds/schema";
import { getBackground } from "@/server/backgrounds";
import { MUSIC_VOLUME_DEFAULT, parseMusicVolume, type Music } from "@/features/music/schema";
import { getMusic } from "@/server/music";

// Le lancement et le suivi ne font que des appels courts (GitHub, Storage) ; le rendu lui-même tourne sur GitHub Actions.
export const maxDuration = 60;

type Context = { params: Promise<{ id: string }> };
type RenderLinks = Record<string, { url: string; downloadUrl: string; expiresAt: string }>;

const NO_STORE = { "Cache-Control": "private, no-store" };

const isFormat = (value: unknown): value is VideoFormat => typeof value === "string" && (VIDEO_FORMATS as readonly string[]).includes(value);

async function loadProject(uid: string, id: string, scope: string): Promise<Project | null | Response> {
  try {
    return await getProject(uid, id);
  } catch (error) {
    console.error(`[render] ${scope} project read failed`, errorCode(error));
    return Response.json({ error: "server_error" }, { status: 500 });
  }
}

/**
 * Lance le rendu final d'un format sur GitHub Actions (gratuit).
 * Corps : { format: "9:16" | "4:5" | "1:1" | "16:9", signatureId?: string | null, backgroundId?: string | null,
 *   musicId?: string | null, musicVolume?: number } (null ou absent : pas de signature de fin, dégradé par défaut, pas de musique).
 */
export async function POST(request: Request, { params }: Context) {
  const user = await getSessionUser();
  if (!user) return Response.json({ error: "unauthorized" }, { status: 401 });
  if (!hasEnv("GITHUB_RENDER_TOKEN")) return Response.json({ error: "not_configured" }, { status: 503 });
  const { id } = await params;

  const body = (await request.json().catch(() => null)) as {
    format?: unknown;
    signatureId?: unknown;
    backgroundId?: unknown;
    backdrop?: unknown;
    solidColor?: unknown;
    musicId?: unknown;
    musicVolume?: unknown;
  } | null;
  if (typeof body?.format !== "string") return Response.json({ error: "format_invalid" }, { status: 422 });
  const format = body.format;
  const signatureId = body.signatureId ?? null;
  if (signatureId !== null && typeof signatureId !== "string") return Response.json({ error: "invalid_input" }, { status: 400 });
  const backgroundId = body.backgroundId ?? null;
  if (backgroundId !== null && typeof backgroundId !== "string") return Response.json({ error: "invalid_input" }, { status: 400 });
  const backdrop: BackdropMode = body.backdrop === "solid" || body.backdrop === "transparent" || body.backdrop === "decor" ? body.backdrop : "decor";
  const solidColor = backdrop === "solid" ? solidHex(typeof body.solidColor === "string" ? body.solidColor : "") : null;
  if (backdrop === "solid" && !solidColor) return Response.json({ error: "invalid_input" }, { status: 400 });
  const musicId = body.musicId ?? null;
  if (musicId !== null && typeof musicId !== "string") return Response.json({ error: "invalid_input" }, { status: 400 });
  const musicVolume = body.musicVolume === undefined ? MUSIC_VOLUME_DEFAULT : parseMusicVolume(body.musicVolume);
  if (musicVolume === null) return Response.json({ error: "invalid_input" }, { status: 400 });

  const project = await loadProject(user.uid, id, "start");
  if (project instanceof Response) return project;
  if (!project) return Response.json({ error: "not_found" }, { status: 404 });
  // Voix ou vidéo de Chris en train de changer : le rendu partirait sur des fichiers en cours de remplacement.
  if (isVoiceBusy(id) || isVideoBusy(id)) return Response.json({ error: "in_progress" }, { status: 409 });

  let signature: Signature | null = null;
  if (signatureId !== null) {
    try {
      // getSignature vérifie le propriétaire : on ne peut pas monter la signature d'un autre compte.
      signature = await getSignature(user.uid, signatureId);
    } catch (error) {
      console.error("[render] signature read failed", errorCode(error));
      return Response.json({ error: "server_error" }, { status: 500 });
    }
    if (!signature) return Response.json({ error: "signature_not_found" }, { status: 422 });
  }

  let background: Background | null = null;
  if (backdrop === "decor" && backgroundId !== null) {
    try {
      // getBackground vérifie le propriétaire : on ne peut pas monter le fond d'un autre compte.
      background = await getBackground(user.uid, backgroundId);
    } catch (error) {
      console.error("[render] background read failed", errorCode(error));
      return Response.json({ error: "server_error" }, { status: 500 });
    }
    if (!background) return Response.json({ error: "background_not_found" }, { status: 422 });
  }

  let music: Music | null = null;
  if (musicId !== null) {
    try {
      // getMusic vérifie le propriétaire : on ne peut pas monter la musique d'un autre compte.
      music = await getMusic(user.uid, musicId);
    } catch (error) {
      console.error("[render] music read failed", errorCode(error));
      return Response.json({ error: "server_error" }, { status: 500 });
    }
    if (!music) return Response.json({ error: "music_not_found" }, { status: 422 });
  }

  const estimateUsd = estimateExportCostUsd();
  const estimateMicros = usdToMicros(estimateUsd) ?? 0;

  try {
    const paid = await runStudioPaid({
      uid: user.uid,
      projectId: id,
      operation: "start_export",
      estimateMicros,
      actor: { type: "session", id: user.uid },
      submit: async ({ markSubmitted }) => {
        if (exportIsMetered()) markSubmitted();
        const locked = await withRenderLock(id, async () => {
          if (!usesClassicShort(project)) {
            if (!isCompositionFormat(format)) throw new RenderError("format_invalid", "format");
            return saveRender(id, await startMontageRender(user.uid, project, format, { mode: backdrop, color: solidColor ?? undefined }));
          }
          if (!isFormat(format)) throw new RenderError("format_invalid", "format");
          return saveRender(id, await startRender(project, format, signature, background, music ? { music, volume: musicVolume } : null, { mode: backdrop, color: solidColor ?? undefined }));
        });
        if (!locked) throw new SpendBusyError();
        return locked.value;
      },
      actualMicros: () => estimateMicros,
    });
    if (!paid.ok) {
      const mapped = spendErrorResponse(paid.error);
      return Response.json({ error: paid.error }, { status: mapped.status });
    }
    return Response.json({ project: paid.result, holdId: paid.holdId }, { headers: NO_STORE });
  } catch (error) {
    if (error instanceof SpendBusyError) return Response.json({ error: "in_progress" }, { status: 409 });
    if (error instanceof RenderError) {
      console.error("[render] start failed", error.code, error.message);
      return Response.json({ error: error.code }, { status: RENDER_ERROR_STATUS[error.code] });
    }
    console.error("[render] start failed", errorCode(error));
    return Response.json({ error: "server_error" }, { status: 500 });
  }
}

/**
 * Suivi (gratuit) : met à jour les rendus en cours (fichier de résultat dans Storage, exécution GitHub),
 * puis renvoie l'état de chaque format et des liens temporaires de lecture et de téléchargement.
 */
export async function GET(_request: Request, { params }: Context) {
  const user = await getSessionUser();
  if (!user) return Response.json({ error: "unauthorized" }, { status: 401 });
  const { id } = await params;

  const found = await loadProject(user.uid, id, "poll");
  if (found instanceof Response) return found;
  if (!found) return Response.json({ error: "not_found" }, { status: 404 });
  let project = found;

  try {
    if (hasEnv("GITHUB_RENDER_TOKEN")) {
      // Si un autre suivi tourne déjà sur ce projet, on renvoie simplement l'état enregistré.
      await withRenderLock(id, async () => {
        for (const render of project.renderLibrary) {
          const updated = await refreshRender(id, render);
          if (updated) project = await saveRender(id, updated);
        }
      });
    }
    const urls: RenderLinks = {};
    for (const render of project.renderLibrary) {
      const link = await renderUrls(render, project.topic);
      if (link) urls[render.renderId] = link;
    }
    return Response.json(
      {
        status: project.status,
        renders: project.renders,
        transparentRenders: project.transparentRenders,
        renderLibrary: project.renderLibrary,
        urls,
      },
      { headers: NO_STORE },
    );
  } catch (error) {
    console.error("[render] poll failed", errorCode(error));
    return Response.json({ error: "server_error" }, { status: 500 });
  }
}

/** Supprime un rendu et son fichier. L'avatar sur fond vert, la voix et les autres rendus restent. */
export async function DELETE(request: Request, { params }: Context) {
  const user = await getSessionUser();
  if (!user) return Response.json({ error: "unauthorized" }, { status: 401 });
  const { id } = await params;
  const body = (await request.json().catch(() => null)) as { renderId?: unknown } | null;
  if (typeof body?.renderId !== "string") return Response.json({ error: "invalid_input" }, { status: 400 });
  const project = await loadProject(user.uid, id, "delete");
  if (project instanceof Response) return project;
  if (!project) return Response.json({ error: "not_found" }, { status: 404 });
  const render = project.renderLibrary.find((item) => item.renderId === body.renderId);
  if (!render) return Response.json({ error: "not_found" }, { status: 404 });
  if (isRenderPending(render) && !isRenderStalled(render)) return Response.json({ error: "already_running" }, { status: 409 });
  try {
    await deleteStoredRender(id, render);
    return Response.json({ project: await getProject(user.uid, id) }, { headers: NO_STORE });
  } catch (error) {
    console.error("[render] delete failed", errorCode(error));
    return Response.json({ error: "server_error" }, { status: 500 });
  }
}
