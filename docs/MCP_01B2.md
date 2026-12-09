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

Production : ne pas poser `VOX_MCP_SCOPES` write ni `VOX_MCP_WRITE_TOKEN` dans ce lot.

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

## Concurrence

`commitOwnedProject` : lecture `ownerUid` + `updatedAt` puis écriture dans la **même** transaction Firestore. 409 `conflict` si la version a bougé (Studio ou autre MCP).

Le Studio envoie `expectedUpdatedAt` sur réglages, script, apparence, dossiers (renommer/déplacer) et déjà sur la timeline.

## Journal

`[mcp]` : assistantId, uid, outil, resource, operationId, result, date. Pas de jetons ni d’URLs signées.

## Recette Preview (après déploiement)

1. Jeton lecture : `tools/list` = 9 outils ; `create_project` absent ou rejeté.
2. Jeton write : 21 outils ; `create_project` kind montage topic `MCP-01B2-recette` + `clientOperationId` stable ; rejouer la même clé → même id.
3. `update_project` avec un `expectedUpdatedAt` périmé → `conflict`.
4. `add_clip` sur un média déclaré du compte de test ; clip / média étranger → erreur.
5. Studio : modifier le même projet → MCP 409.
6. Aucun appel Anthropic / fal / ElevenLabs / GitHub Actions.
