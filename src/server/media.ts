import "server-only";
import type { MediaListDeps, MediaResolveDeps } from "@/features/projects/media";
import { handleResolveHttp, runListMedia } from "@/features/projects/media";
import { listBackgrounds } from "./backgrounds";
import { adminBucket } from "./firebase-admin";
import { listMusic } from "./music";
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
    fileExists: async (path) => {
      const [exists] = await adminBucket().file(path).exists();
      return exists;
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
