# Chris

The presenter of VoxAvatar Studio videos. Photoreal look, like Inès (the 3D cartoon version was replaced on 2026-12-25,
because its proportions clashed with Inès side by side: see `b5231c9..c7cbd2b` for the old catalog).
Machine-readable settings are in `character.json`. Outfits and poses are listed in `tenues.json`.

## Identity lock
Chris's identity is set by the images in `Personnage/Tenues/<outfit>/`: `debout.png` (standing), `assis.png`
(seated on a chair) and `bureau.png` (seated behind a desk). Every outfit keeps the same face, glasses and goatee. The default look is
`Personnage/Tenues/Polo et jean/debout.png`.

- Short grey-brown hair, swept back
- Thin dark rectangular glasses
- Short white goatee and moustache
- Default outfit: black JavaChrist polo, blue jeans, black trainers
- Friendly smile, facing the viewer, hands in the pockets

The trade outfits (plumber, electrician, heating engineer, carpenter, hairdresser, technician, firefighter, doctor) all
carry the JavaChrist black-and-orange branding.

## Reference images
One image per outfit, pose and format: `tenues/<outfit id>/standing/chris-full-<9x16|4x5|1x1>.png`,
`tenues/<outfit id>/seated/chris-<9x16|4x5|1x1>.png` and `tenues/<outfit id>/desk/chris-<9x16|4x5|1x1>.png`.

| Pose | 9:16 (1080×1920) | 4:5 (1080×1350) | 1:1 (1080×1080) |
|---|---|---|---|
| standing | full body, head to feet | same | same |
| seated | on a chair, full body, nothing in front | same, feet cropped | same, legs cropped |
| desk | desk across the bottom, empty space above the head for image cards | same | same |

Standing is the only pose every outfit has. Four of them, added on 2026-12-25, also come seated and at a desk:
blue shirt, burgundy jumper, green hoodie, denim jacket. A pose appears as soon as its source image is dropped
into the outfit folder.

A desk image is framed on two lines rather than fitted whole: the top of the head and the desk edge (`DESK` in
`scripts/prepare_outfits.py`). The whole scene is in the source, floor included, and fitting it whole would leave
the presenter small; this way the desk runs past both sides and the floor falls below the frame.

Standing outfits carry `"framing": "full"` in the catalog. It follows the Chris video to the montage, which zooms further
on a full-body Chris in close-ups. Videos made before keep their half-body framing.

All are on pure green `#00FF00`. Chris's pixels are cut out locally and are never redrawn by AI.
The cut uses rembg. When Windows application control blocks it (a `numba` DLL), `scripts/cutout_plain.py` takes over
with the same model; it needs a plain backdrop and has only been checked on standing images.
To add an outfit: drop `debout.png`, `assis.png` and/or `bureau.png` in a new `Personnage/Tenues/<name>/` folder, then run
`python scripts/prepare_outfits.py --missing` (needs `python -m pip install "rembg[cpu]"`) and `npm run upload:character`.
Without `--missing`, every outfit already built is cut out again. `--recompose` rebuilds every reference image from its
saved `cutout.png` without cutting anything out again.
A project uses one outfit and one pose; a Chris video made with another one must be generated again.

## Height next to the others

`relative_height` in `tenues.json`: **1.0**, the tallest character being 1. Every reference image frames its own
character over the whole green, so side by side they would all come out the same size; this number, and only this
number, tells them apart. `commonScale()` in `src/features/projects/appearance.ts` turns it into a scale per character,
with the body box each image records in `body_boxes`. Measured on the three pair images of 25 December 2026.

## Voice
Always addresses viewers with "vous", never "tu".
ElevenLabs library voice. Its ID is read from `ELEVENLABS_VOICE_ID` (in `.env.local`, not versioned). Model `eleven_multilingual_v2`, French.

## Known behaviour (tests of 2026-11-22)
- Measured on the old cartoon images; to be checked again on the photoreal ones.
- Kling AI Avatar v2 Pro keeps the identity and the style. The mouth moves well, with small natural head and hand gestures.
- The output ratio follows the input image: 1080×1920 in gives 1072×1920 out, at 30 fps.
- Kling adds about 1.6 s of silent, billed tail where Chris smiles with his mouth closed. Trim it at assembly.
- Kling's green drifts slightly, from (3,245,1) to (26,215,39), and still keys cleanly with `chromakey=0x00FF00:0.28:0.08,despill=type=green`.
- Generation takes about 40 s per second of video.
