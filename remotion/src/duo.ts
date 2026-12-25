/**
 * Placement des deux personnages d'un duo sur la scene, en fractions de la composition.
 * Pas de JSX ici : Node peut executer ce module tel quel pour les tests.
 */

/** Place du corps sur l'image de reference, en fractions de cette image. */
export interface DuoBody {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Un clip Kling : une replique, a sa place sur la voix. */
export interface DuoClip {
  src: string;
  start: number;
  end: number;
}

/** Un personnage du duo et ses repliques. Le principal vient en premier. */
export interface DuoLayer {
  speaker: "main" | "partner";
  /** Facteur commun de taille (commonScale) : 1 pour le plus grand. */
  scale: number;
  body: DuoBody;
  clips: DuoClip[];
}

/** Cadre d'un calque, en fractions de la composition. */
export interface DuoBox {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** Largeur laissee aux deux corps reunis : le reste fait les marges. */
export const DUO_WIDTH = 0.94;

/**
 * Pose les personnages cote a cote, pieds sur la meme ligne.
 *
 * L'image d'un personnage a le meme rapport que la composition : posee dans une boite
 * de hauteur `avatarHeight` et ajustee en `contain`, elle occupe exactement
 * `avatarHeight` de la composition. Chacun garde en plus son facteur commun de taille.
 * Si les deux corps sont trop larges, tout le monde retrecit d'autant.
 */
export function duoBoxes(layers: readonly DuoLayer[], avatarHeight: number): DuoBox[] {
  const scales = layers.map((layer) => avatarHeight * layer.scale);
  const widths = layers.map((layer, index) => layer.body.width * scales[index]!);
  const total = widths.reduce((sum, width) => sum + width, 0);
  const fit = total > DUO_WIDTH ? DUO_WIDTH / total : 1;
  const gap = (1 - total * fit) / (layers.length + 1);

  // Ligne des pieds du personnage principal, telle qu'elle serait s'il etait seul.
  const main = layers[0]!;
  const foot = 1 - avatarHeight + avatarHeight * main.scale * (main.body.y + main.body.height);

  let cursor = gap;
  return layers.map((layer, index) => {
    const scale = scales[index]! * fit;
    const width = widths[index]! * fit;
    const center = cursor + width / 2;
    cursor += width + gap;
    return {
      left: center - scale * (layer.body.x + layer.body.width / 2),
      top: foot - scale * (layer.body.y + layer.body.height),
      width: scale,
      height: scale,
    };
  });
}

/** Style a passer a `Avatar` pour poser son calque : il ecrase le cadre par defaut. */
export const duoBoxStyle = (box: DuoBox) => ({
  left: `${box.left * 100}%`,
  top: `${box.top * 100}%`,
  right: "auto" as const,
  bottom: "auto" as const,
  width: `${box.width * 100}%`,
  height: `${box.height * 100}%`,
  transform: "none" as const,
});
