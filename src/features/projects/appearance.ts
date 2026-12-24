// Apparence du personnage (Chris ou Inès) dans un projet : tenue et pose (debout ou assis derrière un bureau).
// Un catalogue par personnage, produit par scripts/prepare_outfits.py. Partagé entre le serveur et le navigateur : aucun secret ici.
import chrisCatalog from "../../../characters/chris/tenues.json" with { type: "json" };
import inesCatalog from "../../../characters/ines/tenues.json" with { type: "json" };
import type { VideoFormat } from "./schema";

export const POSES = ["standing", "seated"] as const;
export type Pose = (typeof POSES)[number];

export const POSE_LABELS: Record<Pose, string> = { standing: "Debout", seated: "Assis" };

export const CHARACTERS = ["chris", "ines"] as const;
export type CharacterId = (typeof CHARACTERS)[number];

export const CHARACTER_LABELS: Record<CharacterId, string> = { chris: "Chris", ines: "Inès" };

export interface Appearance {
  /** Identifiant de la tenue, unique tous personnages confondus : la tenue suffit donc à connaître le personnage. */
  outfit: string;
  pose: Pose;
}

/** "full" : personnage debout en pied sur ses images de référence ; absent : cadrage d'origine (pose assise). */
export type Framing = "full";

export interface OutfitPose {
  /** Miniature publique (dossier public/), pour le choix de la tenue dans l'app. */
  thumbnail: string;
  /** Image de référence par format : même chemin dans le dépôt et dans le bucket (npm run upload:character). */
  referenceImages: Record<VideoFormat, string>;
  framing?: Framing;
}

export interface Outfit {
  id: string;
  character: CharacterId;
  name: string;
  poses: Partial<Record<Pose, OutfitPose>>;
}

type CatalogPose = { thumbnail: string; reference_images: Record<VideoFormat, string>; framing?: Framing };

type CatalogOutfit = { id: string; name: string; poses: unknown };

const readCatalog = (character: CharacterId, outfits: CatalogOutfit[]): Outfit[] =>
  outfits.map((outfit) => ({
    id: outfit.id,
    character,
    name: outfit.name,
    poses: Object.fromEntries(
      Object.entries(outfit.poses as Partial<Record<Pose, CatalogPose>>).map(([pose, spec]) => [
        pose,
        { thumbnail: spec!.thumbnail, referenceImages: spec!.reference_images, framing: spec!.framing },
      ]),
    ),
  }));

export const OUTFITS: Outfit[] = [
  ...readCatalog("chris", chrisCatalog.outfits),
  ...readCatalog("ines", inesCatalog.outfits),
];

/** Apparence des projets créés avant l'arrivée des tenues, et de leurs vidéos de Chris. Un projet neuf n'en a aucune. */
export const DEFAULT_APPEARANCE: Appearance = {
  outfit: chrisCatalog.default_outfit,
  pose: chrisCatalog.default_pose as Pose,
};

export const outfitById = (id: string) => OUTFITS.find((outfit) => outfit.id === id);

/** Personnage de cette apparence. Tenue inconnue : Chris, comme les anciens projets. */
export const appearanceCharacter = ({ outfit }: Pick<Appearance, "outfit">): CharacterId => outfitById(outfit)?.character ?? "chris";

/** Images de la tenue dans cette pose, ou undefined si la tenue n'existe pas dans cette pose. */
export const outfitPose = ({ outfit, pose }: Appearance) => outfitById(outfit)?.poses[pose];

export const sameAppearance = (a: Appearance, b: Appearance) => a.outfit === b.outfit && a.pose === b.pose;

const isPose = (value: unknown): value is Pose => typeof value === "string" && (POSES as readonly string[]).includes(value);

/**
 * Lit une apparence enregistrée (Firestore). null : projet neuf, aucune tenue choisie.
 * Champ absent (ancien projet) ou invalide : apparence par défaut.
 */
export function readAppearance(raw: unknown): Appearance | null {
  if (raw === null) return null;
  const data = (typeof raw === "object" && raw ? raw : {}) as Record<string, unknown>;
  const appearance = { outfit: data.outfit, pose: data.pose };
  if (typeof appearance.outfit !== "string" || !isPose(appearance.pose)) return DEFAULT_APPEARANCE;
  return outfitPose(appearance as Appearance) ? (appearance as Appearance) : DEFAULT_APPEARANCE;
}

/** Valide une saisie inconnue (corps JSON) : la tenue doit exister dans la pose demandée. */
export function validateAppearanceInput(raw: unknown): { ok: true; value: Appearance } | { ok: false; error: string } {
  const data = (typeof raw === "object" && raw ? raw : {}) as Record<string, unknown>;
  if (!isPose(data.pose)) return { ok: false, error: "pose_invalid" };
  if (typeof data.outfit !== "string" || !outfitById(data.outfit)) return { ok: false, error: "outfit_invalid" };
  const value: Appearance = { outfit: data.outfit, pose: data.pose };
  if (!outfitPose(value)) return { ok: false, error: "pose_unavailable" };
  return { ok: true, value };
}
