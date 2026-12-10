import type { Metadata } from "next";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import Image from "next/image";
import { inspectAuthorize } from "@/features/mcp/oauth/http";
import { AuthorizeForm } from "./AuthorizeForm";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Autoriser · VoxAvatar Studio" };

export default async function AuthorizePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (typeof value === "string") query.set(key, value);
    else if (Array.isArray(value) && value[0]) query.set(key, value[0]);
  }
  const headerList = await headers();
  const host = headerList.get("x-forwarded-host") ?? headerList.get("host") ?? "localhost";
  const proto = headerList.get("x-forwarded-proto") ?? "https";
  const request = new Request(`${proto}://${host}/oauth/autoriser?${query}`);
  const inspection = await inspectAuthorize(request);
  if (!inspection.ok && inspection.kind === "redirect") redirect(inspection.location);

  return (
    <main className="flex min-h-dvh items-center justify-center px-4">
      <div className="w-full max-w-sm">
        <Image src="/logo192.png" alt="" width={48} height={48} className="mb-8 rounded-xl" priority />
        <h1 className="text-3xl font-normal tracking-[-0.04em]">Autoriser VoxAvatar Studio</h1>
        {inspection.ok ? (
          <>
            <p className="mt-2 mb-8 text-sm text-muted">
              Le code d&apos;accès repart vers <strong className="text-ink">{inspection.host}</strong>. Droits demandés :{" "}
              {inspection.scopes.join(", ")}.
              {inspection.scopes.includes("mcp.execute")
                ? " mcp.execute autorise les générations payantes (script, voix, avatar, images, export) sur l'enveloppe du projet."
                : ""}{" "}
              N&apos;accepte que si tu viens de lancer cette connexion dans ChatGPT ou Claude.
              Seul le compte Firebase habilité peut accepter.
            </p>
            <AuthorizeForm query={Object.fromEntries(inspection.query.entries())} />
          </>
        ) : (
          <p className="mt-2 text-sm text-danger">{inspection.kind === "page" ? inspection.message : "Demande OAuth invalide."}</p>
        )}
      </div>
    </main>
  );
}
