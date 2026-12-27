"""Build every reference image of a character (Chris, Inès or a guest), one per outfit, pose and output format, on pure green.

Sources live in Personnage/Tenues/<outfit name>/ for Chris and Personnage/Inès/Tenues/<outfit name>/ for Inès,
one image per pose:
  debout.png  standing, full body, facing the viewer
  assis.png   seated on a chair, full body, nothing in front of the character
  bureau.png  seated behind a desk, the whole scene (desk, chair, floor) in the image
Guests: Personnage/Invité/<name>/debout.png (and optional assis.png / bureau.png), or a single
Personnage/Invité/<name>.png treated as standing. Drop a folder or a file, then run
`python scripts/prepare_outfits.py --character guests`. Removing the folder (or file) and running
again drops the guest from characters/invites.json. An optional guest.json next to the poses sets
name, relative_height and identity.
Every source is one cut-out subject on a plain or transparent backdrop: the script never adds scenery.
The folder name is the name shown in the app. A missing pose image just means that pose is not offered.
An optional retouches.json fixes what the cut got wrong, as polygons in source pixels, for example
{"standing": {"keep": [[[x, y], ...]], "clear": [[[x, y], ...]]}}: "keep" restores the source inside the
polygon (a grey reflective stripe taken for backdrop), "clear" removes the backdrop colour left inside it.

Characters are cut out locally with rembg and never redrawn, so their identity stays as in the source.
If Windows application control blocks rembg (numba DLL), cutout_plain.py does the cut with the same model.
Kling AI Avatar keeps the input image's aspect ratio, so each format gets its own image.

Usage: add --character ines for Inès (Chris by default), --character guests for Personnage/Invité.
       python scripts/prepare_outfits.py              (needs python -m pip install "rembg[cpu]")
       python scripts/prepare_outfits.py --missing    (only builds the outfits and poses not built yet)
       python scripts/prepare_outfits.py --recompose  (also recomposes the standing images from their cutout.png)
Output, with <c> the character: characters/<c>/tenues/<id>/<pose>/<c>-<format>.png, <c>-full-<format>.png when standing (+ cutout.png),
        public/characters/<c>/<id>-<pose>.webp (thumbnail for the app),
        characters/<c>/tenues.json (catalog read by the app and the upload script),
        characters/invites.json (guest index read by the app)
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
INVITES = ROOT / "Personnage" / "Invité"
INVITES_INDEX = ROOT / "characters" / "invites.json"
POSE_IMAGE_SUFFIXES = {".png", ".jpg", ".jpeg", ".webp"}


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
POSE_FILES = {"standing": "debout.png", "seated": "assis.png", "desk": "bureau.png"}
THUMB_HEIGHT = 320

# Per pose and format: the canvas, and how much of the subject's height the frame shows.
# 1.0 keeps all of it, feet included, under the head and over the feet the margins below. Less than that
# crops from the bottom, so a seated pose fills a square instead of floating in the middle of it: the
# subject then hangs from the top margin and its lower part falls past the bottom edge.
FRAMES = {
    "standing": {"9:16": ((1080, 1920), 1.0), "4:5": ((1080, 1350), 1.0), "1:1": ((1080, 1080), 1.0)},
    "seated": {"9:16": ((1080, 1920), 1.0), "4:5": ((1080, 1350), 0.85), "1:1": ((1080, 1080), 0.72)},
}

# At a desk the whole scene is in the source, floor and chair base included, so fitting it whole would
# leave the presenter small. The frame hangs on two lines instead: head_top is where the top of the hair
# lands and desk_below how much desk shows under its edge, both as a share of canvas height. Above the
# head: room for the image cards; on the desk: the captions. The desk then runs past both sides, which is
# what we want, and the floor falls below the frame.
DESK = {
    "9:16": {"size": (1080, 1920), "head_top": 0.40, "desk_below": 0.17},
    "4:5": {"size": (1080, 1350), "head_top": 0.34, "desk_below": 0.14},
    "1:1": {"size": (1080, 1080), "head_top": 0.26, "desk_below": 0.15},
}
TOP_MARGIN = 0.07  # empty space above the head, as a share of canvas height
BOTTOM_MARGIN = 0.03  # empty space under the feet
SIDE_MARGIN = 0.05  # minimum empty space on each side
FULL_BODY = "full"  # framing recorded in the catalog; the montage zooms further on these in close-ups

BACKDROP_RANGE = (22, 62)  # colour distance to the backdrop: removed below the first value, kept above the second


def slug(name: str) -> str:
    ascii_name = unicodedata.normalize("NFKD", name).encode("ascii", "ignore").decode()
    return re.sub(r"[^a-z0-9]+", "-", ascii_name.lower()).strip("-")


def rel(path: Path) -> str:
    return path.relative_to(ROOT).as_posix()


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


def desk_edge(cutout: Image.Image) -> int:
    """Row where the desk starts, the first one almost as wide as the widest: the top of its surface.

    The desk is by far the widest thing in the scene, so the cut-out's own width says where it begins.
    Reading the wood's colour instead fails on a source whose transparent pixels kept a colour underneath.
    """
    widths = (np.asarray(cutout.getchannel("A")) > 16).sum(axis=1)
    rows = np.nonzero(widths > 0.85 * widths.max())[0]
    if not len(rows):
        raise SystemExit("desk edge not found")
    return int(rows[0])


def at_desk(cutout: Image.Image, out: Path) -> dict[str, str]:
    """One reference image per format, hung on the desk edge and the top of the head."""
    box = cutout.getchannel("A").point(lambda a: 255 if a > 16 else 0).getbbox()
    body = cutout.crop(box)
    head_to_desk = desk_edge(cutout) - box[1]
    refs = {}
    for fmt, spec in DESK.items():
        cw, ch = spec["size"]
        # Big enough for the wanted gap between the head and the desk, and never so small that the desk
        # stops short of the sides.
        scale = max(ch * (1 - spec["head_top"] - spec["desk_below"]) / head_to_desk, cw / body.width)
        resized = body.resize((round(body.width * scale), round(body.height * scale)), Image.LANCZOS)
        canvas = Image.new("RGB", (cw, ch), GREEN)
        # The desk edge sits desk_below above the bottom; the floor under it falls outside the frame.
        y = round(ch * (1 - spec["desk_below"]) - head_to_desk * scale)
        canvas.paste(resized, ((cw - resized.width) // 2, y), resized)
        refs[fmt] = save(canvas, out, fmt, CHARACTER)
    return refs


def compose(cutout: Image.Image, out: Path, pose: str) -> tuple[dict[str, str], dict[str, list[int]]]:
    """One reference image per format: the cut-out subject, centred on pure green."""
    body = cutout.crop(cutout.getchannel("A").point(lambda a: 255 if a > 16 else 0).getbbox())
    refs, boxes = {}, {}
    for fmt, ((cw, ch), visible) in FRAMES[pose].items():
        room = ch * (1 - TOP_MARGIN - BOTTOM_MARGIN if visible == 1 else 1 - TOP_MARGIN)
        # Biggest scale that fits the width (with side margins) and the share of the height shown.
        scale = min(cw * (1 - 2 * SIDE_MARGIN) / body.width, room / (body.height * visible))
        resized = body.resize((round(body.width * scale), round(body.height * scale)), Image.LANCZOS)
        canvas = Image.new("RGB", (cw, ch), GREEN)
        x = (cw - resized.width) // 2
        y = ch - round(ch * BOTTOM_MARGIN) - resized.height if visible == 1 else round(ch * TOP_MARGIN)
        canvas.paste(resized, (x, y), resized)  # what falls past the bottom edge is cropped off
        refs[fmt] = save(canvas, out, fmt, f"{CHARACTER}-full" if pose == "standing" else CHARACTER)
        # Where the character sits on the green, as [x, y, width, height]: a shot with two of them needs
        # the feet line and the body height, which the margins alone do not give once a pose is wide.
        boxes[fmt] = [x, y, resized.width, resized.height]
    return refs, boxes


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


def box_keys(pose: str, boxes: dict[str, list[int]] | None) -> dict[str, object]:
    """Where the body sits, recorded for the standing pose alone: the only one framed whole.

    A shot with two characters scales them from these boxes, and a seated one would need its own
    measurement, so the others say nothing rather than say something unchecked.
    """
    return {"body_boxes": boxes, "framing": FULL_BODY} if pose == "standing" and boxes else {}


def bind_character(character: str, *, default_outfit: str, height: float) -> None:
    """Points the paths below at one character, hosts or guests."""
    global CHARACTER, SOURCES, OUT, THUMBS, CATALOG, DEFAULT_OUTFIT, HEIGHT
    CHARACTER = character
    SOURCES = CHARACTERS[character]["sources"] if character in CHARACTERS else INVITES
    DEFAULT_OUTFIT = default_outfit
    HEIGHT = height
    OUT = ROOT / "characters" / character / "tenues"
    THUMBS = ROOT / "public" / "characters" / character
    CATALOG = ROOT / "characters" / character / "tenues.json"


def load_guest_meta(folder: Path | None) -> dict:
    path = folder / "guest.json" if folder else None
    if not path or not path.exists():
        return {}
    data = json.loads(path.read_text(encoding="utf-8"))
    return data if isinstance(data, dict) else {}


def guest_pose_sources(folder: Path | None, loose: Path | None) -> dict[str, Path]:
    if loose is not None:
        return {"standing": loose}
    found: dict[str, Path] = {}
    if folder is None:
        return found
    for pose, file_name in POSE_FILES.items():
        path = folder / file_name
        if path.exists():
            found[pose] = path
    return found


def discover_guests() -> list[dict]:
    """Folders and loose images in Personnage/Invité, except files already covered by a folder."""
    if not INVITES.exists():
        return []
    guests: list[dict] = []
    seen: set[str] = set()
    compact: set[str] = set()
    reserved = set(CHARACTERS) | {"guests"}

    def register(character_id: str, name: str, folder: Path | None, loose: Path | None, meta: dict) -> None:
        if character_id in reserved:
            raise SystemExit(f"guest id {character_id} is reserved for a host character")
        if character_id in seen:
            raise SystemExit(f"duplicate guest id {character_id}")
        poses = guest_pose_sources(folder, loose)
        if "standing" not in poses:
            print(f"skip {name}: no standing image (debout.png)")
            return
        seen.add(character_id)
        compact.add(character_id.replace("-", ""))
        guests.append({
            "id": character_id,
            "name": str(meta.get("name") or name),
            "relative_height": float(meta.get("relative_height") or 0.62),
            "identity": str(meta.get("identity") or "").strip() or None,
            "folder": folder,
            "loose": loose,
            "poses": poses,
        })

    for folder in sorted(p for p in INVITES.iterdir() if p.is_dir() and not p.name.startswith(".")):
        register(slug(folder.name), folder.name, folder, None, load_guest_meta(folder))
    for path in sorted(p for p in INVITES.iterdir() if p.is_file() and p.suffix.lower() in POSE_IMAGE_SUFFIXES):
        character_id = slug(path.stem)
        if character_id.replace("-", "") in compact:
            continue
        register(character_id, path.stem, None, path, {})
    return guests


def process_poses(outfit_id: str, display_name: str, pose_paths: dict[str, Path], args: argparse.Namespace, cutter):
    """One outfit's poses. Returns (poses, cutter)."""
    poses = {}
    retouch_dir = next(iter(pose_paths.values())).parent
    for pose, source_path in pose_paths.items():
        out = OUT / outfit_id / pose
        entry = built(outfit_id, pose) if args.missing or args.recompose else None
        if entry:
            entry = {**entry, "source": rel(source_path)}
            stale = pose == "standing" and "body_boxes" not in entry
            if args.recompose or stale:
                print(f"{display_name} / {pose} ({'recomposed' if args.recompose else 'body box added'})")
                cutout = Image.open(out / "cutout.png").convert("RGBA")
                if pose == "desk":
                    refs, boxes = at_desk(cutout, out), None
                else:
                    refs, boxes = compose(cutout, out, pose)
                entry = {**entry, "reference_images": refs, **box_keys(pose, boxes)}
            poses[pose] = entry
            continue
        print(f"{display_name} / {pose}")
        out.mkdir(parents=True, exist_ok=True)
        original = Image.open(source_path).convert("RGBA")
        source = original.convert("RGB")
        if original.getchannel("A").getextrema()[0] < 255:
            cutout = original  # Preserve an existing transparent cutout.
        else:
            cutter = cutter or load_cutter()
            cutout = cutter(source)
        retouches = retouch_dir / "retouches.json"
        if retouches.exists():
            cutout = retouch(source, cutout, json.loads(retouches.read_text(encoding="utf-8")).get(pose, {}))
        cutout.save(out / "cutout.png")
        if pose == "desk":
            refs, boxes = at_desk(cutout, out), None
        else:
            refs, boxes = compose(cutout, out, pose)
        poses[pose] = {
            "source": rel(source_path),
            "thumbnail": thumbnail(cutout, THUMBS / f"{outfit_id}-{pose}.webp"),
            "reference_images": refs,
            **box_keys(pose, boxes),
        }
    return poses, cutter


def write_catalog(outfits: list[dict], extra: dict | None = None) -> None:
    if not any(o["id"] == DEFAULT_OUTFIT and "standing" in o["poses"] for o in outfits):
        raise SystemExit(f"default outfit {DEFAULT_OUTFIT} needs a standing image")
    outfits.sort(key=lambda o: (o["id"] != DEFAULT_OUTFIT, o["name"].lower()))
    catalog = {
        "character": CHARACTER,
        "relative_height": HEIGHT,
        "default_outfit": DEFAULT_OUTFIT,
        "default_pose": "standing",
        "outfits": outfits,
        **(extra or {}),
    }
    CATALOG.parent.mkdir(parents=True, exist_ok=True)
    CATALOG.write_text(json.dumps(catalog, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"{rel(CATALOG)}: {len(outfits)} outfits")


def build_host(args: argparse.Namespace) -> None:
    cutter = None
    THUMBS.mkdir(parents=True, exist_ok=True)
    outfits = []
    for folder in sorted(p for p in SOURCES.iterdir() if p.is_dir()):
        outfit_id = slug(folder.name)
        pose_paths = {pose: folder / name for pose, name in POSE_FILES.items() if (folder / name).exists()}
        poses, cutter = process_poses(outfit_id, folder.name, pose_paths, args, cutter)
        if poses:
            outfits.append({"id": outfit_id, "name": folder.name, "poses": poses})
    write_catalog(outfits)


def build_guests(args: argparse.Namespace) -> None:
    cutter = None
    guests = discover_guests()
    index = []
    for guest in guests:
        bind_character(guest["id"], default_outfit=guest["id"], height=guest["relative_height"])
        THUMBS.mkdir(parents=True, exist_ok=True)
        poses, cutter = process_poses(guest["id"], guest["name"], guest["poses"], args, cutter)
        outfits = [{"id": guest["id"], "name": guest["name"], "poses": poses}]
        extra = {"guest": True, "label": guest["name"]}
        if guest["identity"]:
            extra["identity"] = guest["identity"]
        write_catalog(outfits, extra)
        index.append({
            "id": guest["id"],
            "name": guest["name"],
            "relative_height": guest["relative_height"],
            "outfits": outfits,
            **({"identity": guest["identity"]} if guest["identity"] else {}),
        })
    INVITES_INDEX.parent.mkdir(parents=True, exist_ok=True)
    INVITES_INDEX.write_text(json.dumps({"guests": index}, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"{rel(INVITES_INDEX)}: {len(index)} guests")


def main() -> None:
    parser = argparse.ArgumentParser(description="Build the reference images of a character.")
    parser.add_argument("--character", choices=[*sorted(CHARACTERS), "guests"], default="chris")
    parser.add_argument("--missing", action="store_true", help="keep the images already built")
    parser.add_argument("--recompose", action="store_true", help="rebuild the reference images from their saved cutouts")
    args = parser.parse_args()
    if args.character == "guests":
        build_guests(args)
        return
    select_character(args.character)
    build_host(args)


if __name__ == "__main__":
    main()
