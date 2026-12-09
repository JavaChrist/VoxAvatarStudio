# MCP 01B.2 — écriture sans dépense

Cadrage MCP 01A. Lecture 01B.1 conservée. Ce lot ajoute `mcp.write` sur `/api/mcp`.

## Scopes

Côté serveur uniquement. `mcp.execute` n’est jamais émis.

| Variable | Effet |
|---|---|
| `VOX_MCP_SCOPES` | Liste du **jeton principal** `VOX_MCP_TOKEN`. Défaut : `mcp.read` seulement. |
| `VOX_MCP_WRITE_TOKEN` | Jeton **distinct** (≠ REST, ≠ `VOX_MCP_TOKEN`) qui reçoit `mcp.read` + `mcp.write`. |

Un jeton 01B.1 déjà en Production **ne gagne pas** l’écriture tant que `VOX_MCP_SCOPES` ne contient pas `mcp.write` et qu’on n’utilise pas `VOX_MCP_WRITE_TOKEN`.

Catalogue : un jeton lecture seule ne voit que les 9 outils de lecture. Un jeton write voit lecture + écriture.

## Preview lecture+écriture

1. Générer un secret ≥ 32 caractères, distinct du REST et du jeton lecture.
2. Vercel Preview, branche `feat/mcp-01b2-write` :
   - `VOX_MCP_WRITE_TOKEN` = ce secret (recommandé), **ou**
   - `VOX_MCP_SCOPES=mcp.read,mcp.write` sur le jeton principal (change aussi la lecture existante de cette Preview).
3. Redeploy Preview.
4. Cursor : URL Preview `/api/mcp`, `Authorization: Bearer` du jeton **write**. Exemple : `docs/mcp-cursor-preview-write.example.json`. Bypass Preview seulement si la protection Vercel l’exige.

Production : conserver `VOX_MCP_TOKEN` en lecture seule (pas de `VOX_MCP_SCOPES` write). `VOX_MCP_WRITE_TOKEN` est un secret **distinct** (≠ REST, ≠ lecture, ≠ Preview). Cursor lecture : `docs/mcp-cursor.example.json`. Cursor écriture Production : `docs/mcp-cursor-production-write.example.json`.

## Catalogue write

Toutes les mutations exigent `expectedUpdatedAt` (ISO du `updatedAt` lu), sauf les créations.

| Outil | Contrat | Idempotence |
|---|---|---|
| `create_project` | `clientOperationId`, `kind` short\|montage, `topic`, notes, dossier, format composition | `clientOperationId` obligatoire |
| `update_project` | notes, ton, durée, showTitle/showCaptions, animationPrompt, folderId | version |
| `create_folder` | nom, parent | `clientOperationId` |
| `update_folder` | nom et/ou parent | version dossier |
| `archive_project` | `archived` true/false | version |
| `update_script` | titre + scènes, `model=manual` si création | version ; 409 `in_progress` |
| `update_appearance` | outfit + pose du catalogue | version ; 409 `video_in_progress` |
| `update_timeline` | timeline v2 complète ou `null` | version ; refs déclarées |
| `add_clip` / `update_clip` / `move_clip` / `remove_clip` | clips v2, médias déjà déclarés | version |

Pas de `delete_project` / `delete_folder`. Pas de generate_*. Pas de catalogue ElevenLabs.

Créations de recette : préfixer le sujet `MCP-01B2-…` (projets de test, pas les montages de Christian).

## Idempotence atomique

`create_project` et `create_folder` : document `mcpIdempotency/{sha256(uid:assistant:tool:clientOperationId)}` réservé **dans une transaction** avant la création.

- Une seule création : l’identifiant de ressource est cet empreinte (40 hex). Un pending concurrent → `in_progress` (rejeu après complétion).
- Même clé + même contenu → même id et même JSON.
- Même clé + contenu différent → `idempotency_conflict`.
- Même `clientOperationId` entre `create_project` et `create_folder` : **isolé** (le type d’outil entre dans la clé).
- Isolation `ownerUid` + `assistantId`.
- Échec de création : le pending est **supprimé** (reprise possible). Pending périmé (> 60 s) : reprise sur le **même** id (pas de doublon).
- Apparence projet ≠ pixels d’un clip vidéo réutilisé (voir ci-dessous).

## Concurrence

`commitOwnedProject` : lecture `ownerUid` + `updatedAt` puis écriture dans la **même** transaction Firestore. 409 `conflict` si la version a bougé (Studio ou autre MCP).

Le Studio envoie `expectedUpdatedAt` sur réglages, script, apparence, dossiers (renommer/déplacer) et déjà sur la timeline.

### REST historique sans `expectedUpdatedAt`

Les PATCH/PUT Studio **envoient** `expectedUpdatedAt` et passent alors par `commitOwnedProject`. Si le champ **manque**, les routes REST gardent l’ancien chemin (rétrocompatibilité 01B.2, **non cassée**) : lecture puis `update` hors comparaison de version. Un client REST ancien peut donc écraser une écriture MCP. Mitigation : toujours envoyer `expectedUpdatedAt` (Studio actuel). Ce lot ne rend pas le champ obligatoire sur REST.

### Recette Studio/MCP (Christian)

1. Ouvrir `MCP-01B2-Montage recette` (`XUrigTUkgkYBcpVnh18A`) dans le Studio.
2. Noter `updatedAt` via MCP `get_project`.
3. Déplacer un clip dans le Studio et enregistrer.
4. Relancer MCP `add_clip` / `update_timeline` avec l’**ancien** `expectedUpdatedAt` → `conflict`.
5. Relire `updatedAt` et réessayer → OK.

## Apparence vs clip (recette visuelle)

`update_appearance` écrit la tenue/pose du **projet** (catalogue Chris, pour une future génération). Un clip `avatar-9x16.mp4` déjà posé **affiche les pixels du fichier source**, pas l’apparence du montage.

Sur `XUrigTUkgkYBcpVnh18A` : apparence `t-shirt-gris` / `standing` ; le clip réutilise `rioID64HLcdtnDRzDHVq` (TEST-01, tenue **blazer marine** dans la vidéo). Ce n’est pas une régénération MCP. Pas de recadrage ajouté : le lecteur Studio utilise `object-contain` dans le cadre de composition (`16:9` vs source `9:16` → bandes). MCP aligne désormais `trim` / `sourceSeconds` / `snapStart` sur le Studio, **sans** `object-cover` ni crop.

## Journal

`[mcp]` : assistantId, uid, outil, resource, operationId, result, date. Pas de jetons ni d’URLs signées.

## Recette Production (clôture)

Effectuée le 9 décembre 2026 sur `dpl_CJQE6NRovEMdkovkwuexJB369Vto` (`288553c`).

1. `VOX_MCP_WRITE_TOKEN` (secret Preview write, distinct du REST) : `tools/list` = 21 outils, `create_project` présent. Idempotence `create_project` / `create_folder`. `update_project` version périmée → `conflict`. Script, apparence, timeline, clips titre, archive : OK. GET `/api/mcp` 405. Jeton MCP sur REST : 401.
2. `VOX_MCP_SCOPES` absent : le jeton principal reste lecture seule. L’ancien Bearer Cursor Production est 401 après restauration du coffre : réaligner `docs/mcp-cursor.example.json` sur `VOX_MCP_TOKEN` puis recharger (9 outils, pas d’écriture).
3. Studio sans session : `/` et `/dev-montage` → `/connexion` ; `/connexion` 200.
4. Projets `MCP-01B2-*` archivés, pas de suppression définitive. Dossiers conservés.

## Recette Preview (après déploiement)

1. Jeton lecture (`VOX_MCP_TOKEN` sans `mcp.write`) : `tools/list` = 9 outils ; `create_project` **absent** du catalogue (refus effectif). Jeton `VOX_MCP_WRITE_TOKEN` : 21 outils.
2. Jeton write : 21 outils ; `create_project` kind montage topic `MCP-01B2-recette` + `clientOperationId` stable ; rejouer la même clé → même id.
3. `update_project` avec un `expectedUpdatedAt` périmé → `conflict`.
4. `add_clip` sur un média déclaré du compte de test ; clip / média étranger → erreur.
5. Studio : modifier le même projet → MCP 409.
6. Aucun appel Anthropic / fal / ElevenLabs / GitHub Actions.
