# MCP 01C — OAuth intégré (ChatGPT)

Référence : AS Cadence JavaChrist, réécrit pour Vox. Cadence n’est pas modifié. Pas de WorkOS / Auth0.

Noms définitifs (Léo, 9 déc. 2026) : `VOX_MCP_OAUTH_SECRET`, `VOX_MCP_PUBLIC_ORIGIN`.

## Flux

1. ChatGPT appelle `/api/mcp` sans Bearer.
2. 401 + `WWW-Authenticate` (`resource_metadata`, `scope`, `error="invalid_token"`, `error_description`).
3. Métadonnées ressource : `/.well-known/oauth-protected-resource` et `.../api/mcp`.
4. Métadonnées AS : `/.well-known/oauth-authorization-server`.
5. CIMD (`chatgpt.com` / `claude.ai` uniquement, pas de redirection HTTP) ou DCR `POST /api/oauth/register`.
6. `/oauth/autoriser` : PKCE S256, `resource` = `{origine}/api/mcp`. Login Firebase du seul `VOX_MCP_UID`. Limitation persistante : 5 échecs / 15 min → verrou 15 min (`mcpOauthLoginAttempts`, transaction Firestore).
7. Code 5 min, **une** consommation atomique (PKCE faux = grant né révoqué). Access 1 h, refresh 30 j rotatif. Audience = `/api/mcp`.
8. Chaque requête MCP : signature, iss, aud, exp, scopes, **et** grant `mcpOauthGrants/{id}` non révoqué (invalide l’access token avant expiration).

Les Bearer Cursor restent valides. REST inchangé. `mcp.execute` n’existe pas.

## Catalogue

9 lectures : `readOnlyHint=true`, `_meta.securitySchemes` oauth2 `mcp.read`.
12 écritures : `readOnlyHint=false`, oauth2 `mcp.read` + `mcp.write`. Pas de `noauth`.

## Isolation Preview / Production

Issuer et audience = `VOX_MCP_PUBLIC_ORIGIN`. Secret OAuth **distinct** par environnement. Un JWT Preview est refusé en Production (iss/aud), même si le secret était identique par erreur.

## Firestore

Règles **déployées** (projet `voxavatarstudio`, 9 déc. 2026) : deny-all client.

```
match /{document=**} { allow read, write: if false; }
```

Aucun `allow` générique n’ouvre `mcpOauthGrants` ni `mcpOauthLoginAttempts`. L’Admin SDK contourne. **Pas de diff à déployer** pour activer OAuth. Snapshot : `firestore.rules`. Un deny dédié n’empêcherait pas un futur catch-all permissif (OU des `allow` Firestore).

## Procédure de configuration (ne pas exécuter avant validation Christian)

Générer le secret **hors chat**, deux valeurs différentes :

```
node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"
```

### Preview (PR #8, branche `feat/mcp-01c-oauth`)

1. Coffre-fort : entrée **`VOX_MCP_OAUTH_SECRET`** étiquetée Preview / `feat/mcp-01c-oauth` (secret).
2. Vercel : `VOX_MCP_OAUTH_SECRET` → **Preview**, branche `feat/mcp-01c-oauth` uniquement. Ne pas l’ajouter en Production.
3. `VOX_MCP_PUBLIC_ORIGIN` : paramètre **public**, pas une entrée secrète du coffre. Valeur **exacte** de l’alias Preview PR #8, **sans** slash final : `https://vox-avatar-studio-git-feat-mcp-01c-oauth-javachrist-projects.vercel.app`.
4. Redeploy **Preview** seulement.
5. Vérifier : `GET {PUBLIC_ORIGIN}/.well-known/oauth-authorization-server` → `issuer` identique ; Cursor Bearer inchangé ; aucun jeton collé dans un chat.

### Production (plus tard, autorisation séparée)

1. Coffre-fort : **autre** entrée `VOX_MCP_OAUTH_SECRET` Production (valeur **différente**).
2. `VOX_MCP_PUBLIC_ORIGIN` = `https://vox-avatar-studio.vercel.app` (public).
3. Redeploy Production **uniquement** après autorisation de recette ChatGPT.

Ne pas modifier `VOX_MCP_TOKEN`, `VOX_MCP_WRITE_TOKEN`, `VOX_MCP_UID`, `VOX_MCP_ASSISTANT_ID`, `VOX_API_TOKEN`.

## Recette ChatGPT (Production, plus tard)

1. Variables Production posées + redeploy.
2. ChatGPT Pro → Applications et connecteurs → `https://vox-avatar-studio.vercel.app/api/mcp`.
3. Autoriser avec le compte Firebase habilité.
4. Confirmer 21 outils et une écriture `MCP-01C-…`, puis archive.

## Révocation

`POST /api/oauth/revoke` avec access **ou** refresh → `mcpOauthGrants.revoked=true`. Les access JWT encore non expirés sont alors refusés. `VOX_MCP_REVOKED=1` coupe Bearer et OAuth (redeploy).
