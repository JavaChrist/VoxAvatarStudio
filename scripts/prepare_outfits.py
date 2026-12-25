"""Build every reference image of a character (Chris or Inès), one per outfit, pose and output format, on pure green.

Sources live in Personnage/Tenues/<outfit name>/ for Chris and Personnage/Inès/Tenues/<outfit name>/ for Inès,
one image per pose:
  debout.png  standing, full body, facing the viewer (framing of the grey T-shirt one)
  assis.png   seated behind a desk, desk across the bottom (framing of the "portrait 3D au bureau" ones)
The folder name is the name shown in the app. A missing pose image just means that pose is not offered.
An optional retouches.json fixes what the cut got wrong, as polygons in source pixels, for example
{"standing": {"keep": [[[x, y], ...]], "clear": [[[x, y], ...]]}}: "keep" restores the source inside the
polygon (a grey reflective stripe taken for backdrop), "clear" removes the backdrop colour left inside it.

Characters are cut out locally with rembg and never redrawn, so their identity stays as in the source.
If Windows application control blocks rembg (numba DLL), cutout_plain.py does the cut with the same model.
Kling AI Avatar keeps the input image's aspect ratio, so each format gets its own image.

Usage: add --character ines for Inès (Chris by default).
       python scripts/prepare_outfits.py              (needs python -m pip install "rembg[cpu]")
       python scripts/prepare_outfits.py --missing    (only builds the outfits and poses not built yet)
       python scripts/prepare_outfits.py --recompose  (also recomposes the standing images from their cutout.png)
Output, with <c> the character: characters/<c>/tenues/<id>/<pose>/<c>-<format>.png, <c>-full-<format>.png when standing (+ cutout.png),
        public/characters/<c>/<id>-<pose>.webp (thumbnail for the app),
        characters/<c>/tenues.json (catalog read by the app and the upload script)
"""

import argparse
import json
import re
import unicodedata
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageOps

ROOT = Path(__file__).resolve().parent.parent
# Outfit ids must stay unique across characters: a project only stores the outfit id.
# "height" is how tall the character stands next to the others, the tallest being 1. Each reference image
# frames its own character over the whole canvas, so side by side they would all come out the same size;
# this is what tells a shot with several of them apart. Measured on the three images Christian drew the pair
# in (Desktop/Inès Chris, 25 December 2026): Inès reaches 0.949, 0.953 and, in heeled boots, 0.973 of Chris.
CHARACTERS = {
    "chris": {"sources": ROOT / "Personnage" / "Tenues", "default_outfit": "polo-et-jean", "height": 1.0},
    "ines": {"sources": ROOT / "Personnage" / "Inès" / "Tenues", "default_outfit": "tailleur-noir-et-orange", "height": 0.95},
}


def select_character(character: str) -> None:
    """Points the paths below at one character."""
    global CHARACTER, SOURCES, OUT, THUMBS, CATALOG, DEFAULT_OUTFIT, HEIGHT
    CHARACTER = character
    SOURCES = CHARACTERS[character]["sources"]
    DEFAULT_OUTFIT = CHARACTERS[character]["default_outfit"]
    HEIGHT = CHARACTERS[character]["height"]
    OUT = ROOT / "characters" / character / "tenues"
    THUMBS = ROOT / "public" / "characters" / character
    CATALOG = ROOT / "characters" / character / "tenues.json"


select_character("chris")
GREEN = (0, 255, 0)
POSE_FILES = {"standing": "debout.png", "seated": "assis.png"}
THUMB_HEIGHT = 320

# Standing: the whole body, from the hair to the feet, in every format.
STANDING = {"9:16": (1080, 1920), "4:5": (1080, 1350), "1:1": (1080, 1080)}
TOP_MARGIN = 0.07  # empty space above the head, as a share of canvas height
BOTTOM_MARGIN = 0.03  # empty space under the feet
SIDE_MARGIN = 0.05  # minimum empty space on each side
FULL_BODY = "full"  # framing recorded in the catalog; the montage zooms further on these in close-ups

# Seated: head_top is where the top of the hair lands, desk_below how much desk shows under its top edge,
# both as a share of canvas height. Above the head: room for the image cards; on the desk: the captions.
SEATED = {
    "9:16": {"size": (1080, 1920), "head_top": 0.40, "desk_below": 0.17},
    "4:5": {"size": (1080, 1350), "head_top": 0.34, "desk_below": 0.14},
    "1:1": {"size": (1080, 1080), "head_top": 0.26, "desk_below": 0.15},
}
OPAQUE_BELOW_EDGE = 4  # rows under the desk edge forced opaque (rembg can thin out flat wood)
ARMS_ON_EDGE_ROWS = 75  # source rows under that where the elbows and hands (with their shadow) rest on the desk
BACKDROP_RANGE = (22, 62)  # colour distance to the backdrop: removed below the first value, kept above the second


def slug(name: str) -> str:
    ascii_name = unicodedata.normalize("NFKD", name).encode("ascii", "ignore").decode()
    return re.sub(r"[^a-z0-9]+", "-", ascii_name.lower()).strip("-")


def rel(path: Path) -> str:
    return path.relative_to(ROOT).as_posix()


def is_wood(pixel: tuple[int, int, int]) -> bool:
    r, g, b = pixel
    return r - b > 60


def desk_top(image: Image.Image) -> int:
    """First row, scanning both edges from the middle down, where the wall turns into wood."""
    for y in range(image.height // 2, image.height):
        if is_wood(image.getpixel((3, y))) and is_wood(image.getpixel((image.width - 4, y))):
            return y
    raise SystemExit("desk edge not found")


def coverage(polygon: list, size: tuple[int, int]) -> np.ndarray:
    """How much of each pixel the polygon covers, 0 to 1."""
    big = Image.new("L", (size[0] * 4, size[1] * 4), 0)
    ImageDraw.Draw(big).polygon([(x * 4, y * 4) for x, y in polygon], fill=255)
    return np.asarray(big.resize(size, Image.BOX), np.float32) / 255


def retouch(source: Image.Image, cutout: Image.Image, areas: dict) -> Image.Image:
    """The cutout with the polygons of retouches.json applied."""
    rgb = np.asarray(source, np.float32)
    pixels = np.asarray(cutout, np.float32)
    color, alpha = pixels[..., :3].copy(), pixels[..., 3] / 255
    for polygon in areas.get("clear", []):
        inside = coverage(polygon, source.size)
        ys, xs = np.nonzero(inside)
        near = (slice(max(ys.min() - 20, 0), ys.max() + 21), slice(max(xs.min() - 20, 0), xs.max() + 21))
        backdrop = np.median(rgb[near][alpha[near] == 0], axis=0)  # the backdrop already cut out around the area
        low, high = BACKDROP_RANGE
        kept = np.clip((np.linalg.norm(rgb - backdrop, axis=-1) - low) / (high - low), 0, 1)
        thinner = (inside > 0.5) & (kept < alpha)
        alpha[thinner] = kept[thinner]
        unmixed = (rgb - (1 - alpha[..., None]) * backdrop) / np.maximum(alpha, 0.15)[..., None]
        color[thinner] = np.clip(unmixed, 0, 255)[thinner]
    for polygon in areas.get("keep", []):
        inside = coverage(polygon, source.size)
        color[inside > 0] = rgb[inside > 0]
        alpha = np.maximum(alpha, inside)
    return Image.fromarray(np.dstack([color, alpha * 255]).round().astype(np.uint8), "RGBA")


def standing(cutout: Image.Image, out: Path) -> tuple[dict[str, str], dict[str, list[int]]]:
    body = cutout.crop(cutout.getchannel("A").point(lambda a: 255 if a > 16 else 0).getbbox())
    refs, boxes = {}, {}
    for fmt, (cw, ch) in STANDING.items():
        # Biggest scale that fits the width (with side margins) and the height (with both margins).
        scale = min(cw * (1 - 2 * SIDE_MARGIN) / body.width, ch * (1 - TOP_MARGIN - BOTTOM_MARGIN) / body.height)
        resized = body.resize((round(body.width * scale), round(body.height * scale)), Image.LANCZOS)
        canvas = Image.new("RGB", (cw, ch), GREEN)
        x, y = (cw - resized.width) // 2, ch - round(ch * BOTTOM_MARGIN) - resized.height
        canvas.paste(resized, (x, y), resized)
        refs[fmt] = save(canvas, out, fmt, f"{CHARACTER}-full")
        # Where the character sits on the green, as [x, y, width, height]: a shot with two of them needs
        # the feet line and the body height, which the margins alone do not give once a pose is wide.
        boxes[fmt] = [x, y, resized.width, resized.height]
    return refs, boxes


def seated(source: Image.Image, cutout: Image.Image, out: Path) -> dict[str, str]:
    edge = desk_top(source)
    hair_top = cutout.getchannel("A").point(lambda a: 255 if a > 16 else 0).getbbox()[1]
    refs = {}
    for fmt, spec in SEATED.items():
        cw, ch = spec["size"]
        scale = ch * (1 - spec["head_top"] - spec["desk_below"]) / (edge - hair_top)
        bottom = edge + round(spec["desk_below"] * ch / scale)
        if bottom > cutout.height:
            print(f"  warning: {fmt} needs {bottom - cutout.height} more desk rows than the source has")
            bottom = cutout.height
        body = cutout.crop((0, hair_top, cutout.width, bottom))
        body = body.resize((round(body.width * scale), round(body.height * scale)), Image.LANCZOS)

        canvas = Image.new("RGB", (cw, ch), GREEN)
        x = (cw - body.width) // 2
        y = ch - body.height

        # Desk band widened with mirrored copies on each side, so the desk reaches both edges.
        band_top = round((edge + OPAQUE_BELOW_EDGE - hair_top) * scale)
        band = body.crop((0, band_top, body.width, body.height)).convert("RGB")
        # Elbows and hands rest on the desk: in the copies, the top rows are replaced by plain wood from just below.
        arms = min(band.height // 2, round(ARMS_ON_EDGE_ROWS * scale))
        if arms:
            band.paste(band.crop((0, arms, band.width, 2 * arms)), (0, 0))
        mirrored = ImageOps.mirror(band)
        for offset in range(-body.width, cw + body.width, body.width):
            tile = band if (offset // body.width) % 2 == 0 else mirrored
            canvas.paste(tile, (x + offset, y + band_top))

        canvas.paste(body, (x, y), body)
        refs[fmt] = save(canvas, out, fmt, CHARACTER)
    return refs


def save(canvas: Image.Image, out: Path, fmt: str, name: str) -> str:
    path = out / f"{name}-{fmt.replace(':', 'x')}.png"
    canvas.save(path)
    print(f"  {rel(path)}")
    return rel(path)


def thumbnail(cutout: Image.Image, path: Path) -> str:
    """Transparent WebP of the cut-out character, shown in the app's outfit picker."""
    box = cutout.getchannel("A").point(lambda a: 255 if a > 16 else 0).getbbox()
    image = cutout.crop(box)
    image = image.resize((round(image.width * THUMB_HEIGHT / image.height), THUMB_HEIGHT), Image.LANCZOS)
    image.save(path, "WEBP", quality=85)
    return "/" + path.relative_to(ROOT / "public").as_posix()


def load_cutter():
    """Function that turns a source image into a transparent cut-out of the character."""
    try:
        from rembg import new_session, remove
    except ImportError as error:
        from cutout_plain import PlainBackdropCutter

        print(f"rembg unavailable ({str(error).splitlines()[0]}): using cutout_plain.py")
        return PlainBackdropCutter()
    session = new_session("isnet-general-use")  # keeps fine hair and beard edges better than u2net
    return lambda source: remove(source, session=session, alpha_matting=True)


def built(outfit_id: str, pose: str) -> dict | None:
    """The catalog entry of an outfit pose whose images all exist already, or None."""
    if not CATALOG.exists():
        return None
    for outfit in json.loads(CATALOG.read_text(encoding="utf-8"))["outfits"]:
        entry = outfit["poses"].get(pose) if outfit["id"] == outfit_id else None
        if entry:
            files = [ROOT / path for path in entry["reference_images"].values()]
            files.append(ROOT / "public" / entry["thumbnail"].lstrip("/"))
            return entry if all(path.exists() for path in files) else None
    return None


def main() -> None:
    parser = argparse.ArgumentParser(description="Build the reference images of a character.")
    parser.add_argument("--character", choices=sorted(CHARACTERS), default="chris")
    parser.add_argument("--missing", action="store_true", help="keep the images already built")
    parser.add_argument("--recompose", action="store_true", help="rebuild the standing images from their saved cutouts")
    args = parser.parse_args()
    select_character(args.character)
    cutter = None
    THUMBS.mkdir(parents=True, exist_ok=True)
    outfits = []
    for folder in sorted(p for p in SOURCES.iterdir() if p.is_dir()):
        outfit_id = slug(folder.name)
        poses = {}
        for pose, file_name in POSE_FILES.items():
            source_path = folder / file_name
            if not source_path.exists():
                continue
            out = OUT / outfit_id / pose
            entry = built(outfit_id, pose) if args.missing or args.recompose else None
            if entry:
                entry = {**entry, "source": rel(source_path)}
                # A standing entry built before the body box was recorded is recomposed from its saved
                # cutout, which costs nothing, rather than cut again.
                stale = pose == "standing" and "body_boxes" not in entry
                if pose == "standing" and (args.recompose or stale):
                    print(f"{folder.name} / {pose} ({'recomposed' if args.recompose else 'body box added'})")
                    refs, boxes = standing(Image.open(out / "cutout.png").convert("RGBA"), out)
                    entry = {**entry, "reference_images": refs, "body_boxes": boxes, "framing": FULL_BODY}
                poses[pose] = entry
                continue
            print(f"{folder.name} / {pose}")
            out.mkdir(parents=True, exist_ok=True)
            original = Image.open(source_path).convert("RGBA")
            source = original.convert("RGB")
            if original.getchannel("A").getextrema()[0] < 255:
                cutout = original  # Preserve an existing transparent cutout.
            else:
                cutter = cutter or load_cutter()
                cutout = cutter(source)
            retouches = folder / "retouches.json"
            if retouches.exists():
                cutout = retouch(source, cutout, json.loads(retouches.read_text(encoding="utf-8")).get(pose, {}))
            if pose == "seated":
                # Everything under the desk edge is desk: original pixels, fully opaque. Alpha matting can
                # fail on flat wood and shift its colours, so the cutout's own pixels are not kept there.
                below = (0, desk_top(source) + OPAQUE_BELOW_EDGE, cutout.width, cutout.height)
                cutout.paste(source.crop(below).convert("RGBA"), below[:2])
            cutout.save(out / "cutout.png")
            boxes = None
            if pose == "standing":
                refs, boxes = standing(cutout, out)
            else:
                refs = seated(source, cutout, out)
            poses[pose] = {
                "source": rel(source_path),
                "thumbnail": thumbnail(cutout, THUMBS / f"{outfit_id}-{pose}.webp"),
                "reference_images": refs,
                **({"body_boxes": boxes, "framing": FULL_BODY} if pose == "standing" else {}),
            }
        if poses:
            outfits.append({"id": outfit_id, "name": folder.name, "poses": poses})

    if not any(o["id"] == DEFAULT_OUTFIT and "standing" in o["poses"] for o in outfits):
        raise SystemExit(f"default outfit {DEFAULT_OUTFIT} needs a standing image")
    # The default outfit first, then the others in alphabetical order.
    outfits.sort(key=lambda o: (o["id"] != DEFAULT_OUTFIT, o["name"].lower()))
    catalog = {
        "character": CHARACTER,
        "relative_height": HEIGHT,
        "default_outfit": DEFAULT_OUTFIT,
        "default_pose": "standing",
        "outfits": outfits,
    }
    CATALOG.write_text(json.dumps(catalog, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"{rel(CATALOG)}: {len(outfits)} outfits")


if __name__ == "__main__":
    main()
