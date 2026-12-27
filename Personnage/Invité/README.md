# Invités

Personnages ponctuels pour un montage, distincts de Chris et d’Inès.

## Ajouter un invité

1. Créez un dossier `Personnage/Invité/<Nom>/`.
2. Placez-y `debout.png` (détourage transparent de préférence). Optionnel : `assis.png`, `bureau.png`.
3. Optionnel : `guest.json` avec `name`, `relative_height` (Chris = 1, Inès = 0,95, enfant ≈ 0,62) et `identity`.
4. Générez les images : `python scripts/prepare_outfits.py --character guests --missing`
5. Envoyez les références : `npm run upload:character`

Un fichier unique `Personnage/Invité/<nom>.png` compte aussi comme pose debout, sauf s’un dossier du même nom existe déjà.

## Retirer un invité

Supprimez le dossier (ou le fichier), relancez `python scripts/prepare_outfits.py --character guests`, puis `npm run upload:character`. L’invité disparaît de `characters/invites.json` et du sélecteur Studio. Les montages déjà enregistrés avec cette tenue restent lisibles tant que les fichiers de référence existent.

## Voix

Dans le Studio, panneau Personnage, une fois l’invité choisi :

- **Voix du compte** : une voix déjà présente sur ElevenLabs.
- **Créer depuis un extrait** : Instant Voice Clone (MP3 / WAV / M4A, 1 à 2 min), ou **lecture à voix haute** dans le Studio (micro). L’extrait n’est pas stocké dans Vox.

L’association est enregistrée en Firestore (`characterVoices`), pas dans Vercel. Chris et Inès restent sur `ELEVENLABS_VOICE_ID` / `ELEVENLABS_VOICE_ID_INES`. Sans voix associée, la synthèse de l’invité reste `not_configured`.
