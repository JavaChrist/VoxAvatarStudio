import "server-only";
import type { MediaListDeps, MediaResolveDeps } from "@/features/projects/media";
import { handleResolveHttp, runListMedia } from "@/features/projects/media";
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

export function listMediaForUser(user: SessionUser | null, projectIdParam: string | null) {
  return runListMedia(user, projectIdParam, listDeps());
}

export function resolveMediaFromRequest(user: SessionUser | null, request: Request) {
  return handleResolveHttp(user, request, resolveDeps());
}
