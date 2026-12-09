# MCP 01C — OAuth intégré (ChatGPT)

Référence : AS Cadence JavaChrist, réécrit pour Vox (scopes `mcp.read` / `mcp.write`, ressource `/api/mcp`, grantor `VOX_MCP_UID`). Cadence n’est pas modifié. Pas de WorkOS / Auth0.

## Flux

1. ChatGPT appelle `/api/mcp` sans Bearer.
2. 401 + `WWW-Authenticate` → `/.well-known/oauth-protected-resource/api/mcp`.
3. Métadonnées AS : `/.well-known/oauth-authorization-server`.
4. CIMD (`https://chatgpt.com/…`) ou DCR `POST /api/oauth/register` (redirections `chatgpt.com`, `claude.ai`, loopback seulement).
5. Autorisation : `/oauth/autoriser` (PKCE S256, `resource` = `https://<origine>/api/mcp`).
6. Login Firebase du **seul** uid `VOX_MCP_UID`, e-mail vérifié, allowlist.
7. Code 5 min, usage unique. Access 1 h, refresh 30 j, rotation. Audience = `/api/mcp`.
8. Chaque requête MCP vérifie signature, iss, aud, exp, scopes, et que le grant Firestore `mcpOauthGrants/{id}` n’est pas révoqué.

Les Bearer Cursor (`VOX_MCP_TOKEN`, `VOX_MCP_WRITE_TOKEN`) restent valides. REST inchangé. `mcp.execute` n’existe pas.

## Catalogue

9 lectures : `readOnlyHint=true`. 12 écritures : `readOnlyHint=false` (`remove_clip` : `destructiveHint=true`). Jamais d’écriture annotée en lecture.

## Identité OAuth

`assistantId` = `oauth-` + 16 hex du `client_id` (idempotence distincte de Cursor).

## Configuration (après validation Christian)

Voir `docs/ENV_REGISTRY.md`. Secret à créer : **`VOX_MCP_OAUTH_SECRET`**. Paramètre public déjà nommé : **`VOX_MCP_PUBLIC_ORIGIN`**. Aucune rotation des Bearer Cursor.

Preview : protection Vercel. ChatGPT ne peut pas envoyer le bypass ; la recette ChatGPT se fait **sur Production**, autorisation séparée.

## Recette ChatGPT (Production, plus tard)

1. Variables Production posées + redeploy.
2. ChatGPT Pro → Applications et connecteurs → ajouter `https://vox-avatar-studio.vercel.app/api/mcp`.
3. Autoriser avec le compte Firebase habilité.
4. `tools/list` : 21 outils si l’hôte Pro expose l’écriture (confirmé Cadence ; à revérifier ici).
5. Une lecture (`list_projects`) et une écriture (`create_project` préfixe `MCP-01C-`) puis archive.
6. Ne pas coller de jeton dans le chat.

## Révocation individuelle

Document `mcpOauthGrants/{grantId}` : `revoked=true`, ou `POST /api/oauth/revoke` avec le refresh. `VOX_MCP_REVOKED=1` coupe Bearer **et** OAuth (redeploy).
