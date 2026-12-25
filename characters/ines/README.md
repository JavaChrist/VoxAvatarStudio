# Inès

Voice assistant of JavaChrist and second presenter of VoxAvatar Studio videos. Realistic look, like Chris (photoreal since 2026-12-25).
Outfits and poses are listed in `tenues.json`. Sources: `Personnage/Inès/Tenues/<outfit>/debout.png`.

- Long curly brown hair, thin round glasses, gold hoop earrings, pendant and bracelet
- Default outfit: black suit with orange piping, orange satin shirt, "JC" on the lapel
- Standing only for now
- Always addresses viewers with "vous", like Chris

To add an outfit: drop `debout.png` and/or `assis.png` in a new `Personnage/Inès/Tenues/<name>/` folder, then run
`python scripts/prepare_outfits.py --character ines --missing` and `npm run upload:character`.

Voice: ElevenLabs, ID read from `ELEVENLABS_VOICE_ID_INES`.
Not tested with Kling yet (2026-12-25).

## Height next to the others

`relative_height` in `tenues.json`: **0.95**, the tallest character being 1. Every reference image frames its own
character over the whole green, so side by side they would all come out the same size; this number, and only this
number, tells them apart. `commonScale()` in `src/features/projects/appearance.ts` turns it into a scale per character,
with the body box each image records in `body_boxes`. Measured on the three pair images of 25 December 2026.
