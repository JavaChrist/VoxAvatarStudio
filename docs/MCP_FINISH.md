# LOT finition — import URL + inspection audiovisuelle

État local (avant livraison). Production Inès : **ne pas modifier**. Pas de génération par cet agent. Pas de 01E.

Catalogues cibles après cet outil : lecture **13** ; write **28** ; execute **34**.

---

## 1. `import_media_from_url` (`mcp.write`, 0 USD)

Contrat : `projectId`, `url`, `clientOperationId`, `durationSeconds?`. Montage du compte MCP seulement (404 opaque sinon). Réponse `{ importId, kind, fileName, contentType, sizeBytes, durationSeconds }` pour `add_clip`. Pas d’URL signée.

Pipeline Studio : sniff `detectImportType`, Storage `projects/{id}/imports/`, `finalizeStagedImport`. PUT signé navigateur conservé au-delà de 20 Mo.

SSRF : HTTPS, pas d’IP littérale, allowlist `javachrist.fr` / `www.javachrist.fr` (code, pas de variable), DNS public A **et** AAAA, refus RFC1918 / loopback / link-local / CGNAT `100.64/10` / multicast / `169.254.169.254`, lookup undici au **connect** (rebinding), ≤ 2 redirections allowlistées, `HEAD` puis `GET` borné, UA Vox, flux GCS sans `arrayBuffer` intégral.

Nettoyage : préfixe `tmp-mcp-imports/{uid}/` balayé après 1 h ; fichier staged supprimé si `finalizeStagedImport` échoue.

Hors outil : YouTube, GitHub raw, base64, hold budgétaire, Short.

Exemple : `https://javachrist.fr/audio/calls/plombier/01.mp3`.

---

## 2. Audit — inspection réelle vs métadonnées

Aujourd’hui MCP **ne montre pas le contenu** : `get_project`, `list_media`, `list_exports`, `get_generation_status` exposent présence, durées, états. `stripSignedUrls` retire toute URL. Léo peut **savoir** qu’un Kling / une voix / un export existe ; il **ne peut pas** l’entendre ni le voir dans ChatGPT.

| Surface | Métadonnées MCP | Lecture du média |
|---|---|---|
| Voix ElevenLabs | durée, stale | Studio `GET /voice` : URL signée 15 min. MCP : non. |
| Avatar Kling | `state`, `hasFile` | Studio poll : URL signée. MCP : non. |
| Inserts / images | présence | Studio cartes. MCP : non. |
| Import / clips | `list_media` | Studio timeline. MCP : non. |
| Export final | `list_exports` `hasFile` | Studio téléchargement signé. MCP : non. |

ChatGPT (constats 2025–2026, à recetter) :

- **JSON texte** : pas de lecteur. Un lien collé n’est **pas** une inspection fiable (souvent pas d’aperçu inline).
- **Image MCP** (`type: image`, base64) : affichage possible, **coûteux** en contexte ; à réserver à une **vignette** (dizaines de Ko), pas au fichier Studio.
- **Audio MCP** : spécifié côté MCP, **non supporté** dans l’extension OpenAI model-context. Pas une recette vocale.
- **`resource_link` + `mimeType` video/mp4** : certains connecteurs affichent une **carte lecture** si l’URL HTTPS est fetchable par ChatGPT. Une URL signée GCS (hôte `storage.googleapis.com`, TTL court) **peut** marcher, **sans garantie** (CSP, expiration, mobile).
- **Studio dans le navigateur** : seul chemin **déjà fiable** pour juger voix, Kling, export (lecture native, volume, cadrage).

Ne pas mettre d’URL signée dans `list_media` / `get_project` (fuite dans le contexte, TTL, élargissement de lecture).

### Solution minimale proposée (lot suivant, pas ce commit)

Un seul outil lecture `inspect_media` (`mcp.read`) :

- Entrée : `projectId` + `kind` (`voice` | `avatar` | `insert` | `import` | `export`) + identifiant de format / scène / `importId` / `renderId`.
- Sortie : métadonnées **et** une URL signée v4 **15 min** (même TTL que la voix Studio), `mimeType`, `expiresAt`.
- Images d’insert **en plus** : vignette JPEG **≤ 48 Ko** en bloc `image` MCP (composition), fichier plein en URL.
- Pas de base64 audio/vidéo. Pas de hold. Pas d’élargissement `list_*`.
- Recette : Léo clique le lien (ou carte `resource_link` si ChatGPT la rend) ; Christian confirme dans le Studio si le client ne joue pas la vidéo.

Tant que `inspect_media` n’est pas livré, la recette artistique Inès se fait **dans le Studio** (Christian / Léo), pas dans le chat.
