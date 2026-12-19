import "server-only";
import type { MediaListDeps, MediaResolveDeps } from "@/features/projects/media";
import { handleResolveHttp, runListMedia, type MediaLibraryItem } from "@/features/projects/media";
import { fillMissingImportDurations } from "./imports";
import { getBackground, listBackgrounds } from "./backgrounds";
import { adminBucket, errorCode } from "./firebase-admin";
import { getMusic, listMusic } from "./music";
import { getProject, listProjects } from "./projects";
import type { SessionUser } from "./session";
import { getSignature, listSignatures } from "./signatures";
import { signedReadUrl } from "./video";

function listDeps(): MediaListDeps {
  return { getProject, listProjects, listMusic, listBackgrounds, listSignatures };
}

function resolveDeps(): MediaResolveDeps {
  return {
    getProject,
    getSignature,
    getMusic,
    getBackground,
    fileMeta: async (path) => {
      try {
        const [metadata] = await adminBucket().file(path).getMetadata();
        const generation = metadata.generation == null ? null : String(metadata.generation);
        return { exists: true, generation: generation && generation.length > 0 ? generation : null };
      } catch (error) {
        const code = errorCode(error);
        if (code === "404" || code.startsWith("404")) return { exists: false, generation: null };
        throw error;
      }
    },
    signRead: (path, ttlSeconds, contentType) => signedReadUrl(path, ttlSeconds, contentType),
  };
}

export async function listMediaForUser(user: SessionUser | null, projectIdParam: string | null) {
  const listed = await runListMedia(user, projectIdParam, listDeps());
  if (listed.status === 200 && user && listed.body && typeof listed.body === "object" && "items" in listed.body) {
    const items = (listed.body as { items: MediaLibraryItem[] }).items;
    if (Array.isArray(items)) await fillMissingImportDurations(user.uid, items);
  }
  return listed;
}

export function resolveMediaFromRequest(user: SessionUser | null, request: Request) {
  return handleResolveHttp(user, request, resolveDeps());
}
