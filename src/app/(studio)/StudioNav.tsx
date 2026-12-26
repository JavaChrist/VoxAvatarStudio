"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Images, Music, Signature, Wallet } from "lucide-react";

const LINKS = [
  { href: "/fonds", label: "Fonds", Icon: Images },
  { href: "/musiques", label: "Musiques", Icon: Music },
  { href: "/depenses", label: "Dépenses", Icon: Wallet },
  { href: "/signatures", label: "Signatures", Icon: Signature },
] as const;

/** Rubriques de l'en-tête. Sur petit écran, seules les icônes restent : le nom est lu par les lecteurs d'écran. */
export function StudioNav() {
  const pathname = usePathname();
  return (
    <nav aria-label="Rubriques" className="flex items-center lg:gap-1">
      {LINKS.map(({ href, label, Icon }) => {
        const active = pathname === href || pathname.startsWith(`${href}/`);
        return (
          <Link
            key={href}
            href={href}
            title={label}
            aria-current={active ? "page" : undefined}
            className={`inline-flex h-10 min-w-10 items-center justify-center gap-2 rounded-lg text-sm transition-colors duration-150 hover:text-ink focus-visible:outline-2 focus-visible:outline-accent md:px-2.5 ${active ? "text-ink" : "text-muted"}`}
          >
            <Icon className={`size-4 ${active ? "text-accent" : ""}`} aria-hidden />
            <span className="sr-only md:not-sr-only">{label}</span>
          </Link>
        );
      })}
    </nav>
  );
}
