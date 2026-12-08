import { Suspense } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { NewMontageForm } from "./NewMontageForm";

export const metadata: Metadata = { title: "Nouveau montage" };

export default function NewMontagePage() {
  return (
    <div className="mx-auto max-w-3xl">
      <Link href="/" className="inline-flex items-center gap-2 text-sm text-muted transition-colors duration-150 hover:text-ink">
        <ArrowLeft className="size-4" aria-hidden />
        Studio de montage
      </Link>
      <h1 className="mt-6 text-4xl font-normal tracking-[-0.04em]">Nouveau montage</h1>
      <p className="mt-2 text-sm text-muted">Titre et format seulement. Tu importeras les médias ensuite, sans avatar ni génération.</p>
      <div className="mt-10">
        <Suspense>
          <NewMontageForm />
        </Suspense>
      </div>
    </div>
  );
}
