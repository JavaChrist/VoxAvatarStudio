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
