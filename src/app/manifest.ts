import type { MetadataRoute } from "next";

export const dynamic = "force-static";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "VoxAvatar Studio",
    short_name: "VoxAvatar",
    description: "Vidéos courtes présentées par Chris ou Inès, du script à l'export MP4.",
    lang: "fr",
    start_url: "/",
    display: "standalone",
    theme_color: "#0b0b0c",
    background_color: "#0b0b0c",
    icons: [
      { src: "/logo192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/logo512.png", sizes: "512x512", type: "image/png", purpose: "any" },
    ],
  };
}
