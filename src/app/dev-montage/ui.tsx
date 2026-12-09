"use client";

import dynamic from "next/dynamic";

const MontageDemoPage = dynamic(() => import("@/app/(studio)/montage-demo/page"), {
  ssr: false,
  loading: () => <p className="grid min-h-dvh place-items-center text-sm text-muted">Chargement du studio…</p>,
});

export function DevMontageClient() {
  return <MontageDemoPage />;
}
