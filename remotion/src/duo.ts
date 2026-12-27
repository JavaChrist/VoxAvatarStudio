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
 * Ecart maximal entre les deux corps, en fractions de la largeur. Dans un cadre large (16:9), remplir
 * la largeur les collerait aux bords et un gros plan sur l'un ferait sortir l'autre : le groupe reste
 * groupe au centre, et tout le monde tient dans le cadre agrandi.
 */
export const DUO_GAP_MAX = 0.05;

/**
 * Pose les personnages cote a cote, pieds sur la meme ligne.
 *
 * Posee dans une boite de hauteur `avatarHeight` et ajustee en `contain`, l'image d'un personnage
 * occupe exactement `avatarHeight` de la composition. Chacun garde en plus son facteur commun de taille.
 * Si les deux corps sont trop larges, tout le monde retrecit d'autant.
 *
 * `widthRatio` est la largeur que prend l'image entiere quand sa hauteur vaut 1, soit le rapport de
 * son format a celui de la composition : 1 quand les deux coincident, 0,316 pour un clip 9:16 pose
 * dans un cadre 16:9.
 */
export function duoBoxes(layers: readonly DuoLayer[], avatarHeight: number, widthRatio = 1): DuoBox[] {
  const scales = layers.map((layer) => avatarHeight * layer.scale);
  const widths = layers.map((layer, index) => layer.body.width * scales[index]! * widthRatio);
  const total = widths.reduce((sum, width) => sum + width, 0);
  const fit = total > DUO_WIDTH ? DUO_WIDTH / total : 1;
  const gap = Math.min((1 - total * fit) / (layers.length + 1), DUO_GAP_MAX);

  // Ligne des pieds du plus grand, telle qu'elle serait s'il etait seul.
  // Si le plus petit est le personnage principal, caler sur lui ferait dépasser l'adulte en haut
  // et laisserait du vide sous les pieds.
  const tallest = layers.reduce((current, layer) => (layer.scale > current.scale ? layer : current));
  const foot = 1 - avatarHeight + avatarHeight * tallest.scale * (tallest.body.y + tallest.body.height);

  // Groupe centre : avec l'ecart plafonne, les marges ne sont plus egales aux ecarts interieurs.
  let cursor = (1 - (total * fit + gap * (layers.length - 1))) / 2;
  return layers.map((layer, index) => {
    const scale = scales[index]! * fit;
    const width = widths[index]! * fit;
    const center = cursor + width / 2;
    cursor += width + gap;
    return {
      left: center - scale * widthRatio * (layer.body.x + layer.body.width / 2),
      top: foot - scale * (layer.body.y + layer.body.height),
      width: scale * widthRatio,
      height: scale,
    };
  });
}

/** Bornes horizontales du groupe : du bord gauche du corps le plus a gauche au bord droit du plus a droite. */
export interface DuoSpan {
  left: number;
  right: number;
}

export function duoSpan(layers: readonly DuoLayer[], boxes: readonly DuoBox[]): DuoSpan {
  const sides = layers.map((layer, index) => {
    const box = boxes[index]!;
    return [box.left + box.width * layer.body.x, box.left + box.width * (layer.body.x + layer.body.width)] as const;
  });
  return { left: Math.min(...sides.map(([left]) => left)), right: Math.max(...sides.map(([, right]) => right)) };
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
/** Cadrage d'un gros plan : agrandissement et point fixe, en fractions de la composition. */
export interface DuoCloseUp {
  scale: number;
  originX: number;
  originY: number;
}

/**
 * Gros plan sur un personnage du duo : son corps retrouve la taille qu'un gros plan lui donnerait
 * s'il etait seul en pied, son milieu arrive au centre de l'image et le sommet de sa tete a `headTop`.
 *
 * L'agrandissement se fait autour d'un point fixe : un point p devient `o + scale * (p - o)`.
 * De la ou chaque coordonnee doit arriver se deduit son point fixe.
 * `fullBodyScale` est l'agrandissement d'un gros plan sur un personnage seul en pied, et le duo le
 * montre deja plus petit : l'ecart entre `avatarHeight` et la hauteur de son cadre le rattrape.
 *
 * `group` borne le cadrage horizontal : si le groupe tient dans le cadre agrandi, personne n'en sort sur les côtés.
 * `neighbors` : les autres personnages. Un gros plan sur le plus petit ne doit pas faire sortir leur tête du haut.
 */
export function duoCloseUp(
  box: DuoBox,
  body: DuoBody,
  avatarHeight: number,
  fullBodyScale: number,
  headTop: number,
  group?: DuoSpan,
  neighbors: readonly { box: DuoBox; body: DuoBody }[] = [],
): DuoCloseUp {
  const desired = (fullBodyScale * avatarHeight) / box.height;
  const speakerHead = box.top + box.height * body.y;
  // Tête d'un voisin après agrandissement qui pose la tête du locuteur à `headTop` :
  // headTop + scale * (voisin − locuteur). Si le voisin est plus grand, trop zoomer le coupe en haut.
  let scale = desired;
  for (const other of neighbors) {
    const otherHead = other.box.top + other.box.height * other.body.y;
    const rise = speakerHead - otherHead;
    if (rise > 1e-6) scale = Math.min(scale, headTop / rise);
  }
  // Sans agrandissement, le point fixe ne veut rien dire : le cadrage ne bouge pas.
  if (!(scale > 1 + 1e-6)) return { scale: 1, originX: 0.5, originY: 0.5 };
  const center = box.left + box.width * (body.x + body.width / 2);
  let originX = (scale * center - 0.5) / (scale - 1);
  // Un point p arrive en scale * p - (scale - 1) * originX : on fait glisser le cadrage
  // juste assez pour ramener le groupe dans l'image, quand il peut y tenir.
  if (group && (group.right - group.left) * scale <= 1) {
    const left = scale * group.left - (scale - 1) * originX;
    const right = scale * group.right - (scale - 1) * originX;
    if (left < 0) originX += left / (scale - 1);
    else if (right > 1) originX += (right - 1) / (scale - 1);
  }
  return {
    scale,
    originX,
    originY: (scale * speakerHead - headTop) / (scale - 1),
  };
}
