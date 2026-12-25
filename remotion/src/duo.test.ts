import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { duoBoxes, type DuoLayer } from "./duo.ts";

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
