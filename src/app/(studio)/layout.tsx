import type { ReactNode } from "react";
import Image from "next/image";
import Link from "next/link";
import { redirect } from "next/navigation";
import { getSessionUser } from "@/server/session";
import { LogoutButton } from "@/features/auth/LogoutButton";
import { StudioNav } from "./StudioNav";
import { ScrollButtons } from "@/ui/ScrollButtons";

export default async function StudioLayout({ children }: { children: ReactNode }) {
  const user = await getSessionUser();
  if (!user) redirect("/connexion");

  return (
    <div className="min-h-dvh">
      <header data-app-header className="sticky top-0 z-10 border-b border-line bg-black pt-[env(safe-area-inset-top)]">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-2 px-4 sm:gap-4 sm:px-6">
          <Link href="/" className="flex min-w-0 items-center gap-3 text-sm font-medium" aria-label="VoxAvatar Studio, mes projets">
            <Image src="/logo192.png" alt="" width={28} height={28} className="shrink-0 rounded-md" />
            <span className="hidden truncate sm:inline">VoxAvatar Studio</span>
          </Link>
          <div className="flex shrink-0 items-center gap-2 lg:gap-4">
            <StudioNav />
            <span className="hidden max-w-56 truncate text-sm text-muted lg:block">{user.email}</span>
            <LogoutButton />
          </div>
        </div>
      </header>
      {/* La marge du bas laisse la place aux flèches, sans recouvrir la fin de la page. */}
      <main className="mx-auto max-w-6xl px-4 pt-10 pb-[calc(8rem+env(safe-area-inset-bottom))] sm:px-6">{children}</main>
      <ScrollButtons />
    </div>
  );
}
