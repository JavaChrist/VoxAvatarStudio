import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { duoBoxes, duoCloseUp, duoSpan, type DuoLayer } from "./duo.ts";

/** Boites mesurees sur les images de reference 9:16 (1080 x 1920), en fractions. */
const CHRIS = { x: 229 / 1080, y: 134 / 1920, width: 622 / 1080, height: 1728 / 1920 };
const INES = { x: 294 / 1080, y: 134 / 1920, width: 491 / 1080, height: 1728 / 1920 };

const layers: DuoLayer[] = [
  { speaker: "main", scale: 1, body: CHRIS, clips: [] },
  { speaker: "partner", scale: 0.95, body: INES, clips: [] },
];

const close = (value: number, expected: number, message: string) => {
  assert.ok(Math.abs(value - expected) < 1e-9, `${message} : ${value} au lieu de ${expected}`);
};

describe("placement d'un duo", () => {
  it("pose les pieds sur la ligne du personnage seul", () => {
    const [chris, ines] = duoBoxes(layers, 0.86);
    const foot = 1 - 0.86 + 0.86 * (CHRIS.y + CHRIS.height);
    close(chris!.top + chris!.height * (CHRIS.y + CHRIS.height), foot, "pieds de Chris");
    close(ines!.top + ines!.height * (INES.y + INES.height), foot, "pieds d'Ines");
  });

  it("garde l'echelle commune entre les deux", () => {
    const [chris, ines] = duoBoxes(layers, 0.86);
    close(chris!.width, 0.86, "taille de Chris");
    close(ines!.width, 0.86 * 0.95, "taille d'Ines");
  });

  it("laisse trois marges egales autour des corps", () => {
    const [chris, ines] = duoBoxes(layers, 0.86);
    const left = chris!.left + chris!.width * CHRIS.x;
    const right = chris!.left + chris!.width * (CHRIS.x + CHRIS.width);
    const nextLeft = ines!.left + ines!.width * INES.x;
    const nextRight = ines!.left + ines!.width * (INES.x + INES.width);
    close(left, nextLeft - right, "marge de gauche");
    close(left, 1 - nextRight, "marge de droite");
    assert.ok(left > 0, "les deux corps tiennent dans le cadre");
  });

  it("cale les pieds sur l'adulte si l'enfant est le personnage principal", () => {
    const childFirst: DuoLayer[] = [
      { speaker: "main", scale: 0.62, body: INES, clips: [] },
      { speaker: "partner", scale: 1, body: CHRIS, clips: [] },
    ];
    const [jules, chris] = duoBoxes(childFirst, 0.86);
    const foot = 1 - 0.86 + 0.86 * (CHRIS.y + CHRIS.height);
    close(chris!.top + chris!.height * (CHRIS.y + CHRIS.height), foot, "pieds de Chris");
    close(jules!.top + jules!.height * (INES.y + INES.height), foot, "pieds de Jules");
    assert.ok(chris!.top >= -1e-9, `Chris ne depasse pas en haut : ${chris!.top}`);
    assert.ok(foot > 0.9, `les pieds restent en bas du cadre : ${foot}`);
  });

  it("retrecit tout le monde quand les deux corps sont trop larges", () => {
    const large = [
      { ...layers[0]!, body: { ...CHRIS, width: 0.6 } },
      { ...layers[1]!, body: { ...INES, width: 0.6 } },
    ];
    const [chris, ines] = duoBoxes(large, 1);
    close(chris!.width * 0.6 + ines!.width * 0.6, 0.94, "largeur des deux corps");
    close(ines!.width / chris!.width, 0.95, "rapport de taille conserve");
  });
});
describe("gros plan sur un personnage du duo", () => {
  const avatarHeight = 0.86;
  const headTop = 0.18;
  /** Ou arrive un point de la composition apres l'agrandissement. */
  const moved = (point: number, origin: number, scale: number) => origin + scale * (point - origin);

  it("centre le corps et pose la tete a la hauteur demandee", () => {
    const [chris, ines] = duoBoxes(layers, avatarHeight);
    for (const [box, body, who] of [
      [chris!, CHRIS, "Chris"],
      [ines!, INES, "Ines"],
    ] as const) {
      const { scale, originX, originY } = duoCloseUp(box, body, avatarHeight, 1.7, headTop);
      const center = box.left + box.width * (body.x + body.width / 2);
      close(moved(center, originX, scale), 0.5, `milieu de ${who}`);
      close(moved(box.top + box.height * body.y, originY, scale), headTop, `tete de ${who}`);
    }
  });

  it("rend au corps la taille d'un gros plan sur un personnage seul", () => {
    const [chris, ines] = duoBoxes(layers, avatarHeight);
    for (const [box, body, who] of [
      [chris!, CHRIS, "Chris"],
      [ines!, INES, "Ines"],
    ] as const) {
      const { scale } = duoCloseUp(box, body, avatarHeight, 1.7, headTop);
      close(scale * box.height * body.height, 1.7 * avatarHeight * body.height, `hauteur du corps de ${who}`);
    }
  });

  it("ne bouge pas le cadrage quand il n'y a rien a agrandir", () => {
    const [chris] = duoBoxes(layers, avatarHeight);
    const frame = duoCloseUp(chris!, CHRIS, avatarHeight, 1, headTop);
    assert.deepEqual(frame, { scale: 1, originX: 0.5, originY: 0.5 });
  });
});

/**
 * Cadre large : les clips restent au format 9:16, seule la composition s'elargit.
 * Un clip de rapport 9:16 pose dans un cadre 16:9 occupe (1080/1920) / (1920/1080) de la largeur.
 */
const WIDE_RATIO = (1080 / 1920) / (1920 / 1080);

describe("duo dans un cadre 16:9", () => {
  const avatarHeight = 1;
  const fullBodyScale = 1.55;
  const headTop = 0.16;
  const boxes = () => duoBoxes(layers, avatarHeight, WIDE_RATIO);
  const moved = (point: number, origin: number, scale: number) => origin + scale * (point - origin);

  it("garde le rapport du clip : la boite est moins large que haute", () => {
    for (const box of boxes()) close(box.width / box.height, WIDE_RATIO, "rapport de la boite");
  });

  it("groupe les deux personnages au centre", () => {
    const span = duoSpan(layers, boxes());
    close((span.left + span.right) / 2, 0.5, "milieu du groupe");
    assert.ok(span.left > 0 && span.right < 1, "les deux corps tiennent dans le cadre");
  });

  it("garde l'autre personnage entier pendant un gros plan", () => {
    const places = boxes();
    const span = duoSpan(layers, places);
    for (const [index, body, who] of [
      [0, CHRIS, "Chris"],
      [1, INES, "Ines"],
    ] as const) {
      const { scale, originX } = duoCloseUp(places[index]!, body, avatarHeight, fullBodyScale, headTop, span);
      close(scale, fullBodyScale / layers[index]!.scale, `agrandissement sur ${who}`);
      const left = moved(span.left, originX, scale);
      const right = moved(span.right, originX, scale);
      assert.ok(left >= -1e-9, `bord gauche du groupe pendant le gros plan sur ${who} : ${left}`);
      assert.ok(right <= 1 + 1e-9, `bord droit du groupe pendant le gros plan sur ${who} : ${right}`);
    }
  });

  it("agrandit le corps comme un gros plan sur un personnage seul", () => {
    const places = boxes();
    for (const [index, body, who] of [
      [0, CHRIS, "Chris"],
      [1, INES, "Ines"],
    ] as const) {
      const { scale } = duoCloseUp(places[index]!, body, avatarHeight, fullBodyScale, headTop);
      close(scale * places[index]!.height * body.height, fullBodyScale * avatarHeight * body.height, `hauteur du corps de ${who}`);
    }
  });

  it("ne coupe pas la tete de l'adulte pendant un gros plan sur l'enfant", () => {
    const child: DuoLayer[] = [
      { speaker: "main", scale: 1, body: CHRIS, clips: [] },
      { speaker: "partner", scale: 0.62, body: INES, clips: [] },
    ];
    const places = duoBoxes(child, avatarHeight, WIDE_RATIO);
    const span = duoSpan(child, places);
    const neighbors = [{ box: places[0]!, body: CHRIS }];
    const { scale, originY } = duoCloseUp(places[1]!, INES, avatarHeight, fullBodyScale, headTop, span, neighbors);
    const chrisHead = places[0]!.top + places[0]!.height * CHRIS.y;
    const mapped = originY + scale * (chrisHead - originY);
    assert.ok(scale <= 1 + 1e-9, `gros plan sur l'enfant : ${scale}`);
    assert.ok(mapped >= -1e-9, `tete de Chris pendant le gros plan sur l'enfant : ${mapped}`);
  });
});
