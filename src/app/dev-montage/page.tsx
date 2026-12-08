import { notFound } from "next/navigation";
import { DevMontageClient } from "@/app/dev-montage/ui";

/** Harnais local hors connexion. Inaccessible sur Vercel (Preview compris) et en production. */
export default function DevMontagePage() {
  if (process.env.VERCEL || process.env.NODE_ENV === "production") notFound();
  return <DevMontageClient />;
}
