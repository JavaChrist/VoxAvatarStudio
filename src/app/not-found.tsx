import Link from "next/link";
import { buttonPrimary } from "@/ui/buttons";

export default function NotFound() {
  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col items-center justify-center gap-3 px-6 text-center">
      <h1 className="text-lg font-medium">Page introuvable</h1>
      <p className="text-sm text-muted">Ce lien ne mène nulle part, ou le projet a été supprimé.</p>
      <Link href="/" className={`${buttonPrimary} mt-2`}>
        Mes projets
      </Link>
    </main>
  );
}
