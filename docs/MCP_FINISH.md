# LOT finition — import URL + inspection audiovisuelle

`inspect_media` livré en Production. Retour arrière : `a591bb5`. Production Inès : **ne pas modifier**. Pas de génération par cet agent. Pas de 01E.

Catalogues Production : lecture **14** ; write **29** ; execute **35**.

---

## 1. `import_media_from_url` (`mcp.write`, 0 USD)

Contrat : `projectId`, `url`, `clientOperationId`, `durationSeconds?`. Montage du compte MCP seulement (404 opaque sinon). Réponse `{ importId, kind, fileName, contentType, sizeBytes, durationSeconds }` pour `add_clip`. Pas d’URL signée.

Pipeline Studio : sniff `detectImportType`, Storage `projects/{id}/imports/`, `finalizeStagedImport`. PUT signé navigateur conservé au-delà de 20 Mo.

SSRF : HTTPS, pas d’IP littérale, allowlist `javachrist.fr` / `www.javachrist.fr` (code, pas de variable), DNS public A **et** AAAA, refus RFC1918 / loopback / link-local / CGNAT `100.64/10` / multicast / `169.254.169.254`, lookup HTTPS au **connect** (`importDispatcher`, rebinding), ≤ 2 redirections allowlistées, `HEAD` puis `GET` borné, UA Vox, flux GCS sans `arrayBuffer` intégral.

Nettoyage : préfixe `tmp-mcp-imports/{uid}/` balayé après 1 h ; fichier staged supprimé si `finalizeStagedImport` échoue.

Hors outil : YouTube, GitHub raw, base64, hold budgétaire, Short.

Exemple : `https://javachrist.fr/audio/calls/plombier/01.mp3`.

---

## 2. Audit — inspection réelle vs métadonnées

`get_project`, `list_media`, `list_exports`, `get_generation_status` exposent présence, durées, états. `stripSignedUrls` retire toute URL de ces listes. L’inspection ciblée passe par `inspect_media`.

| Surface | Métadonnées MCP | Lecture du média |
|---|---|---|
| Voix ElevenLabs | durée, stale | `inspect_media` kind=voice : URL 15 min + transcription si alignement déjà stocké. Pas d’écoute ChatGPT revendiquée. |
| Avatar Kling | `state`, `hasFile` | `inspect_media` kind=avatar : URL 15 min + sondage MP4. Pas de planche FFmpeg. |
| Inserts / images | présence | `inspect_media` kind=insert : dimensions ; image MCP si ≤ 48 Ko. |
| Import / clips | `list_media` | `inspect_media` kind=import. |
| Export final | `list_exports` `hasFile` | `inspect_media` kind=export. |

ChatGPT (constats 2025–2026, à recetter) :

- **JSON texte** : pas de lecteur. Un lien collé n’est **pas** une inspection fiable (souvent pas d’aperçu inline).
- **Image MCP** (`type: image`, base64) : affichage possible, **coûteux** en contexte ; à réserver à une **vignette** (dizaines de Ko), pas au fichier Studio.
- **Audio MCP** : spécifié côté MCP, **non supporté** dans l’extension OpenAI model-context. Pas une recette vocale.
- **`resource_link` + `mimeType` video/mp4** : certains connecteurs affichent une **carte lecture** si l’URL HTTPS est fetchable par ChatGPT. Une URL signée GCS (hôte `storage.googleapis.com`, TTL court) **peut** marcher, **sans garantie** (CSP, expiration, mobile).
- **Studio dans le navigateur** : seul chemin **déjà fiable** pour juger voix, Kling, export (lecture native, volume, cadrage).

Ne pas mettre d’URL signée dans `list_media` / `get_project` (fuite dans le contexte, TTL, élargissement de lecture).

### `inspect_media` (`mcp.read`, 0 USD)

Entrée : `projectId` + `kind` (`voice` | `avatar` | `insert` | `import` | `export`) + `format` / `scene` / `importId` / `renderId`.

Sortie :
- URL signée v4 **15 min**, `mimeType`, `expiresAt`.
- Images : dimensions (PNG/JPEG/WebP) ; bloc MCP `image` seulement si le fichier **≤ 48 Ko** (pas de Sharp : pas de vignette recodée).
- Vidéo : sondage **MP4** (durée `mvhd`, résolution `tkhd`, pistes `hdlr` vide/soun). WebM : durée déclarée seulement.
- Planche 6–9 images : **indisponible** (`ffmpeg_absent_mcp_runtime`), reportée. FFmpeg n’existe que dans GitHub Actions de rendu, pas dans la fonction MCP Vercel. Les instants suggérés sont renvoyés sans extraction.
- Transcription horodatée si `voice-alignment.json` est déjà en Storage (scènes + mots). Aucun appel ElevenLabs.
- `playback.chatgptAudioListenVerified` / `chatgptFullVideoWatchVerified` = **false**.

Pas de base64 audio/vidéo. Pas de hold. `list_*` restent sans URL. L’écoute audio et le visionnage intégral dans ChatGPT ne sont pas revendiqués tant qu’ils n’ont pas été testés depuis ChatGPT.
