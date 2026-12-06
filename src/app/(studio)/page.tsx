import Link from "next/link";
import { Clapperboard, TriangleAlert } from "lucide-react";
import { ProjectLibrary } from "@/features/projects/ProjectLibrary";
import { errorCode } from "@/server/firebase-admin";
import { listFolders } from "@/server/folders";
import { listProjectCards } from "@/server/projects";
import { getSessionUser } from "@/server/session";
import { redirect } from "next/navigation";

export default async function ProjectsPage() {
  const user = await getSessionUser();
  if (!user) redirect("/connexion");
  let projects: Awaited<ReturnType<typeof listProjectCards>> | null = null;
  let folders: Awaited<ReturnType<typeof listFolders>> | null = null;
  try {
    [projects, folders] = await Promise.all([listProjectCards(user.uid), listFolders(user.uid)]);
  } catch (error) {
    console.error("[projects] list failed", errorCode(error));
  }
  if (!projects || !folders) {
    return (
      <div className="flex flex-col items-center gap-3 px-6 py-16 text-center">
        <TriangleAlert className="size-6 text-quiet" aria-hidden />
        <p className="text-sm font-medium">Projets indisponibles</p>
        <p className="max-w-sm text-sm text-muted">La base de données n&apos;a pas répondu. Recharge la page dans un instant.</p>
        <Link href="/" className="text-sm text-accent">
          <Clapperboard className="mr-2 inline size-4" aria-hidden />
          Réessayer
        </Link>
      </div>
    );
  }
  return <ProjectLibrary initialProjects={projects} initialFolders={folders} />;
}
