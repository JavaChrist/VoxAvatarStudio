import { SIGNATURE_SECONDS } from "./schema";
import { QR_QUIET_ZONE, qrMatrix } from "./qr-matrix";

export interface PreviewContent {
  displayName: string;
  tagline: string;
  website: string;
  handle: string;
  qrUrl: string;
  logoUrl: string | null;
}

function SignatureQr({ url, className = "" }: { url: string; className?: string }) {
  const { path, count } = qrMatrix(url);
  const box = count + QR_QUIET_ZONE * 2;
  return (
    <svg
      className={className}
      viewBox={`${-QR_QUIET_ZONE} ${-QR_QUIET_ZONE} ${box} ${box}`}
      shapeRendering="crispEdges"
      aria-label={`Code-barres vers ${url}`}
      role="img"
    >
      <rect x={-QR_QUIET_ZONE} y={-QR_QUIET_ZONE} width={box} height={box} fill="#ffffff" />
      <path d={path} fill="#0b0b0c" />
    </svg>
  );
}

/** Carte graphique réelle : logo, textes, couleurs, disposition et QR encodé (niveau M). */
export function SignatureCard({ content }: { content: PreviewContent }) {
  const { displayName, tagline, website, handle, qrUrl, logoUrl } = content;
  const link = [website, handle].filter(Boolean).join("  ·  ");
  const empty = !logoUrl && !displayName && !tagline && !link && !qrUrl;

  return (
    <div
      className="flex h-full w-full flex-col items-center justify-center gap-[3.5%] overflow-hidden px-[6%] text-center"
      style={{ background: "radial-gradient(circle at 50% 45%, #3a1d08 0%, #0b0b0c 62%)" }}
    >
      {empty ? (
        <p className="text-xs text-quiet">Remplis au moins un champ pour voir la carte.</p>
      ) : (
        <>
          {logoUrl ? (
            // Lien signé temporaire ou image locale : next/image n'apporterait rien ici.
            // eslint-disable-next-line @next/next/no-img-element
            <img src={logoUrl} alt="" className="max-h-[20%] max-w-[60%] object-contain" />
          ) : null}
          {displayName ? (
            <div className="flex flex-col items-center">
              <p className="text-[clamp(1rem,5cqw,2.4rem)] leading-[1.05] font-bold tracking-tight break-words text-white">{displayName}</p>
              <span className="mt-[0.4em] h-1.5 w-20 rounded-sm bg-accent" aria-hidden />
            </div>
          ) : null}
          {tagline ? <p className="max-w-[86%] text-[clamp(0.7rem,2.8cqw,1.1rem)] leading-snug font-semibold break-words text-[#b8b8bd]">{tagline}</p> : null}
          {link ? (
            <p className="max-w-[90%] rounded-full bg-accent px-[0.9em] py-[0.45em] text-[clamp(0.65rem,2.4cqw,0.95rem)] font-semibold break-words text-black">
              {link}
            </p>
          ) : null}
          {qrUrl ? <SignatureQr url={qrUrl} className="aspect-square w-[min(42%,14rem)] rounded-[6%] bg-white" /> : null}
        </>
      )}
    </div>
  );
}

/**
 * Aperçu fixe de la carte de fin, en 9:16 : la mise en page de la vidéo, sans l'animation.
 */
export function SignaturePreview({ content, className = "" }: { content: PreviewContent; className?: string }) {
  return (
    <div
      className={`relative aspect-9/16 overflow-hidden rounded-lg border border-line ${className}`}
      aria-label={`Aperçu de la carte de fin (${SIGNATURE_SECONDS} s)`}
      role="img"
    >
      <SignatureCard content={content} />
      <span className="absolute right-2 bottom-2 rounded-sm bg-black/60 px-1.5 py-0.5 text-[10px] text-muted tabular-nums">
        {SIGNATURE_SECONDS} s
      </span>
    </div>
  );
}
