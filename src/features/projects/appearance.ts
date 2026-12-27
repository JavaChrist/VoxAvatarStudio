// Apparence du personnage (Chris, Inès ou un invité) dans un projet : tenue et pose.
// Catalogues produits par scripts/prepare_outfits.py. Invités : Personnage/Invité + characters/invites.json.
// Partagé entre le serveur et le navigateur : aucun secret ici.
import chrisCatalog from "../../../characters/chris/tenues.json" with { type: "json" };
import inesCatalog from "../../../characters/ines/tenues.json" with { type: "json" };
import invitesIndex from "../../../characters/invites.json" with { type: "json" };
import type { VideoFormat } from "./schema";

export const POSES = ["standing", "seated", "desk"] as const;
export type Pose = (typeof POSES)[number];

export const POSE_LABELS: Record<Pose, string> = { standing: "Debout", seated: "Assis", desk: "Au bureau" };

type CatalogOutfit = { id: string; name: string; poses: unknown };

export const HOST_CHARACTERS = ["chris", "ines"] as const;
export type HostCharacterId = (typeof HOST_CHARACTERS)[number];
/** Identifiant de personnage : chris, ines, ou le slug d'un dossier Personnage/Invité. */
export type CharacterId = string;

type GuestEntry = {
  id: string;
  name: string;
  relative_height: number;
  identity?: string;
  outfits: CatalogOutfit[];
};

const GUESTS: GuestEntry[] = (invitesIndex as { guests?: GuestEntry[] }).guests ?? [];

export const GUEST_CHARACTERS: readonly CharacterId[] = GUESTS.map((guest) => guest.id);
export const CHARACTERS: readonly CharacterId[] = [...HOST_CHARACTERS, ...GUEST_CHARACTERS];

export const CHARACTER_LABELS: Record<string, string> = {
  chris: "Chris",
  ines: "Inès",
  ...Object.fromEntries(GUESTS.map((guest) => [guest.id, guest.name])),
};

export const characterLabel = (id: CharacterId) => CHARACTER_LABELS[id] ?? id;

export const isHostCharacter = (id: CharacterId): id is HostCharacterId =>
  (HOST_CHARACTERS as readonly string[]).includes(id);

export const isGuestCharacter = (id: CharacterId) => GUEST_CHARACTERS.includes(id);

export interface Appearance {
  /** Identifiant de la tenue, unique tous personnages confondus : la tenue suffit donc à connaître le personnage. */
  outfit: string;
  pose: Pose;
}

/** "full" : personnage debout en pied sur ses images de référence ; absent : cadrage d'origine (pose assise). */
export type Framing = "full";

/** Place du corps sur le vert d'une image de référence, en pixels de cette image. */
export interface BodyBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface OutfitPose {
  /** Miniature publique (dossier public/), pour le choix de la tenue dans l'app. */
  thumbnail: string;
  /** Image de référence par format : même chemin dans le dépôt et dans le bucket (npm run upload:character). */
  referenceImages: Record<VideoFormat, string>;
  /** Place du corps dans chaque image de référence. Absente hors pose debout : seule celle-ci garantit un corps entier. */
  bodyBoxes?: Record<VideoFormat, BodyBox>;
  framing?: Framing;
}

export interface Outfit {
  id: string;
  character: CharacterId;
  name: string;
  poses: Partial<Record<Pose, OutfitPose>>;
}

type CatalogPose = {
  thumbnail: string;
  reference_images: Record<VideoFormat, string>;
  body_boxes?: Record<VideoFormat, [number, number, number, number]>;
  framing?: Framing;
};

const readBoxes = (boxes: CatalogPose["body_boxes"]): Record<VideoFormat, BodyBox> | undefined =>
  boxes &&
  (Object.fromEntries(
    Object.entries(boxes).map(([format, [x, y, width, height]]) => [format, { x, y, width, height }]),
  ) as Record<VideoFormat, BodyBox>);

const readCatalog = (character: CharacterId, outfits: CatalogOutfit[]): Outfit[] =>
  outfits.map((outfit) => ({
    id: outfit.id,
    character,
    name: outfit.name,
    poses: Object.fromEntries(
      Object.entries(outfit.poses as Partial<Record<Pose, CatalogPose>>).map(([pose, spec]) => [
        pose,
        {
          thumbnail: spec!.thumbnail,
          referenceImages: spec!.reference_images,
          bodyBoxes: readBoxes(spec!.body_boxes),
          framing: spec!.framing,
        },
      ]),
    ),
  }));

export const OUTFITS: Outfit[] = [
  ...readCatalog("chris", chrisCatalog.outfits),
  ...readCatalog("ines", inesCatalog.outfits),
  ...GUESTS.flatMap((guest) => readCatalog(guest.id, guest.outfits)),
];

/**
 * Taille d'un personnage à côté des autres, le plus grand valant 1.
 * Chaque image de référence cadre son personnage sur toute la hauteur du vert : côte à côte telles quelles,
 * elles les rendraient tous de la même taille. C'est ce nombre, et lui seul, qui porte la différence.
 * Il vient de scripts/prepare_outfits.py, qui l'écrit dans chaque catalogue.
 */
export const CHARACTER_HEIGHTS: { chris: number; ines: number } & Record<string, number> = {
  chris: chrisCatalog.relative_height,
  ines: inesCatalog.relative_height,
  ...Object.fromEntries(GUESTS.map((guest) => [guest.id, guest.relative_height])),
};

export const CHARACTER_IDENTITIES: Record<string, string> = Object.fromEntries(
  GUESTS.filter((guest) => guest.identity).map((guest) => [guest.id, guest.identity!]),
);

export interface ScaledBody {
  /** Facteur à appliquer à l'image de référence entière. Le personnage le plus grand reste à 1. */
  scale: number;
  /** Place du corps une fois l'image mise à l'échelle. Les pieds sont à y + height. */
  body: BodyBox;
}

/**
 * Échelle commune à plusieurs personnages dans un même plan : leurs corps s'y retrouvent dans le rapport
 * de CHARACTER_HEIGHTS, et aucune image n'est agrandie. Pour poser les pieds sur une même ligne,
 * décaler chaque image de (ligne − body.y − body.height).
 * null si une apparence n'a pas de boîte de corps dans ce format : pose assise, ou catalogue à regénérer.
 */
export function commonScale(appearances: Appearance[], format: VideoFormat): ScaledBody[] | null {
  const bodies: { box: BodyBox; height: number }[] = [];
  for (const appearance of appearances) {
    const box = outfitPose(appearance)?.bodyBoxes?.[format];
    if (!box) return null;
    bodies.push({ box, height: CHARACTER_HEIGHTS[appearanceCharacter(appearance)] ?? 1 });
  }
  // L'image qui rend déjà son personnage le plus petit pour sa taille réelle donne l'échelle 1.
  const reference = Math.min(...bodies.map(({ box, height }) => box.height / height));
  return bodies.map(({ box, height }) => {
    const scale = (reference * height) / box.height;
    return { scale, body: { x: box.x * scale, y: box.y * scale, width: box.width * scale, height: box.height * scale } };
  });
}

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

/**
 * Lit le second personnage enregistre (Firestore). null : projet a un seul personnage, champ absent,
 * ou valeur invalide. Aucune valeur par defaut ici, contrairement a readAppearance : un duo se choisit.
 */
export function readPartner(raw: unknown): Appearance | null {
  if (!raw || typeof raw !== "object") return null;
  const data = raw as Record<string, unknown>;
  if (typeof data.outfit !== "string" || !isPose(data.pose)) return null;
  const partner: Appearance = { outfit: data.outfit, pose: data.pose };
  return outfitPose(partner) ? partner : null;
}

/** Personnages d'un plan, le principal d'abord. Un seul hors duo, aucun si le projet n'a pas de tenue. */
export const castOf = (appearance: Appearance | null, partner: Appearance | null): Appearance[] =>
  appearance ? (partner ? [appearance, partner] : [appearance]) : [];

/** Vrai si ces deux apparences forment un duo : deux personnages differents. */
export const isDuoCast = (main: Appearance, partner: Appearance) =>
  appearanceCharacter(main) !== appearanceCharacter(partner);

/**
 * Vrai si le duo peut etre place dans ce format : commonScale a besoin d'une boite de corps pour chacun,
 * que seule la pose debout fournit aujourd'hui.
 */
export const canPlaceDuo = (main: Appearance, partner: Appearance, format: VideoFormat) =>
  commonScale([main, partner], format) !== null;

export type PartnerInputResult = { ok: true; value: Appearance | null } | { ok: false; error: string };

/**
 * Valide le second personnage envoye (corps JSON). null le retire.
 * La tenue doit exister dans la pose demandee et appartenir a un autre personnage que le principal.
 */
export function validatePartnerInput(raw: unknown, main: Appearance | null): PartnerInputResult {
  if (raw === null) return { ok: true, value: null };
  const result = validateAppearanceInput(raw);
  if (!result.ok) return result;
  if (!main) return { ok: false, error: "main_missing" };
  if (!isDuoCast(main, result.value)) return { ok: false, error: "same_character" };
  return { ok: true, value: result.value };
}
