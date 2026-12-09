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
7. Code 5 min, **une** consommation atomique (PKCE faux = grant né révoqué). Access 1 h, refresh 30 j rotatif. Audience = `/api/mcp`. Réponse d’autorisation : 302 classique, ou JSON `{ redirect }` si `Accept: application/json` (évite l’opaqueredirect `fetch`). `Cache-Control: no-store`. Le code n’est pas journalisé.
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

Aucun `allow` générique n’ouvre `mcpOauthGrants` ni `mcpOauthLoginAttempts`. L’Admin SDK contourne. Les documents grant n’incluent pas de champs `undefined` (`revokedAt` / `revokedReason` seulement si révoqué). **Pas de diff de règles à déployer** pour activer OAuth. Snapshot : `firestore.rules`. Un deny dédié n’empêcherait pas un futur catch-all permissif (OU des `allow` Firestore).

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

## Recette interactive (Christian, Preview, protection Vercel conservée)

Branche `feat/mcp-01c-oauth`. Aucune variable nouvelle. Mot de passe Firebase **uniquement** dans le navigateur.

1. L’agent lance `node scripts/recette-oauth-loopback-01c.mjs` (écoute `http://127.0.0.1:4181/callback`).
2. Christian ouvre **uniquement** l’URL `/oauth/autoriser?...` affichée dans le terminal.
3. Si Vercel Authentication : se connecter avec le compte Vercel du projet (la protection reste active).
4. Formulaire « Autoriser VoxAvatar Studio » : e-mail + mot de passe du **compte Firebase habilité** (grantor). Autoriser.
5. L’onglet revient sur 127.0.0.1 « Recette reçue » : fermer. Ne coller aucun code ni jeton dans Cursor.

Le script enchaîne alors : code → access/refresh → 21 outils → lecture → écriture `MCP-01C-LIVE` + archive → refresh → révocation → 401 → contrôle Cursor Production et Preview 01B.2.

## Recette Preview (9 déc. 2026, commit `2e9c938`)

Alias : `https://vox-avatar-studio-git-feat-mcp-01c-oauth-javachrist-projects.vercel.app`

- Six variables MCP présentes sur la branche (inventaire Vercel). `vercel env pull` masque les secrets : ne pas s’en servir pour juger l’absence.
- Issuer / resource **sans** query après correctif code (un `utm_source=chatgpt.com` collé dans `VOX_MCP_PUBLIC_ORIGIN` est ignoré). Nettoyer la valeur Vercel quand possible, sans rotation.
- Métadonnées AS, DCR loopback 200, DCR hostile 400, page `/oauth/autoriser` 200, mot de passe faux 401.
- 21 outils MCP sur cet alias avec le Bearer Cursor Preview. Lecture `list_projects`, écriture `create_project` `MCP-01C-RECETTE` puis `archive_project`.
- Jeton Cursor Production **refusé** sur 01C (401). REST Production 200. MCP Bearer sur REST 401. REST Bearer sur MCP 401.
- Cursor Production et Preview `feat/mcp-01b2-write` : 21 outils, inchangés.
- OAuth Production **absent** (well-known → `/connexion`).
- Échange code / refresh / révocation d’un **vrai** grant : non joué ici (pas de mot de passe grantor dans l’agent ; secret OAuth chiffré). `revoke` d’un jeton inconnu → 200.

La protection Vercel de la Preview bloque ChatGPT (pas d’en-tête bypass). Ne pas pointer ChatGPT sur cet alias tant que la protection n’est pas levée **ou** que l’on recette en Production.

## Procédure ChatGPT (Preview, si Christian lève la protection Vercel)

1. ChatGPT Pro → Paramètres → Applications et connecteurs → créer un connecteur.
2. URL du serveur MCP : `https://vox-avatar-studio-git-feat-mcp-01c-oauth-javachrist-projects.vercel.app/api/mcp`
3. Laisser ChatGPT suivre `WWW-Authenticate` → métadonnées ressource → AS.
4. Sur `/oauth/autoriser`, se connecter **uniquement** avec le compte Firebase du grantor (`VOX_MCP_UID`, e-mail allowlist, e-mail vérifié).
5. Confirmer 21 outils, créer un montage `MCP-01C-…`, puis l’archiver.
6. Ne pas coller de Bearer dans le chat. Ne pas utiliser Production.

## Recette ChatGPT Pro Production (9 déc. 2026, Léo)

URL : `https://vox-avatar-studio.vercel.app/api/mcp`. OAuth, compte Firebase habilité. Pas de Bearer collé.

- 21 outils (9 lecture, 12 écriture).
- Lecture : 36 projets non archivés.
- Création : montage `MCP-01C-RECETTE-LEO`, id `5ec6a7d130c589c875a2bc8959211991f830c589`.
- `update_project` notes seules : OK. Archivage : OK.
- Aucune dépense fournisseur. Aucun projet existant modifié.
- `update_project` avec `notes` + `showTitle=false` : `invalid_input` — le serveur exigeait **les deux** booléens `showTitle` et `showCaptions` dès que l’un était présent (héritage REST Studio). Le schéma MCP les déclare pourtant indépendants. Correctif : conserver la valeur déjà enregistrée pour le drapeau omis.

Fusion : PR #8, `main` `f679bab`. Issuer Production = `https://vox-avatar-studio.vercel.app`.

Cursor Production : depuis 01C, un **GET** `/api/mcp` sans Bearer recevait `WWW-Authenticate` (absent en 01B.2). Cursor abandonnait alors le Bearer de `mcp.json`. Les 200 Production post-fusion sont des `assistantId` `oauth-*` (ChatGPT). Les 401 Cursor sont des GET puis POST. Correctif : ne pas défier OAuth sur GET/HEAD ; POST sans Bearer conserve le défi ChatGPT. Aucune rotation de secret.

## Après recette interactive OK — fusion et Production (ne pas exécuter avant feu vert Christian)

Fusion PR #8 (`feat/mcp-01c-oauth` → `main`) : pas de squash destructif des règles ; Preview uniquement jusqu’au merge ; **ne pas** poser OAuth Production dans le même geste que la fusion si Christian veut un redeploy Production séparé.

Configuration Production (**valeurs nouvelles**, distinctes de la Preview, générées hors chat) :

1. Coffre : nouvelle entrée `VOX_MCP_OAUTH_SECRET` Production (≠ Preview).
2. Vercel Production : `VOX_MCP_OAUTH_SECRET` (cette valeur).
3. Vercel Production : `VOX_MCP_PUBLIC_ORIGIN=https://vox-avatar-studio.vercel.app` (public, **sans** query).
4. Ne pas copier le secret Preview. Ne pas tourner `VOX_MCP_TOKEN` / `VOX_MCP_WRITE_TOKEN` / `VOX_API_TOKEN`.
5. Redeploy Production. Vérifier `/.well-known/oauth-authorization-server` → `issuer` = origine Production.
6. Recette ChatGPT Production : connecteur `https://vox-avatar-studio.vercel.app/api/mcp`.

## Procédure ChatGPT (Production, plus tard, autorisation séparée)

1. Variables Production posées + redeploy (ci-dessus).
2. ChatGPT Pro → connecteur → `https://vox-avatar-studio.vercel.app/api/mcp`.
3. Autoriser avec le compte Firebase habilité.
4. Confirmer 21 outils et une écriture `MCP-01C-…`, puis archive.

## Révocation

`POST /api/oauth/revoke` avec access **ou** refresh → `mcpOauthGrants.revoked=true`. Les access JWT encore non expirés sont alors refusés. `VOX_MCP_REVOKED=1` coupe Bearer et OAuth (redeploy).
