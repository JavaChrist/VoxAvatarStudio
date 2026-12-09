# MCP 01B.1 — lecture seule

Cadrage MCP 01A clôturé. Ce lot expose `/api/mcp` (Streamable HTTP stateless) avec le scope `mcp.read` uniquement.

## Versions

- `mcp-handler` 2.5.0
- `@modelcontextprotocol/server` 2.5.0
- Protocole négocié en recette : `2025-03-26` si le client le propose ; `2025-11-25` si le client propose `2026-07-28` (repli Streamable HTTP)
- `zod` 4.6.x
- Next.js 16.4.6, Node 24

## Catalogue (`mcp.read`)

1. `list_projects`
2. `get_project`
3. `list_folders`
4. `list_media`
5. `get_timeline`
6. `list_exports`
7. `get_generation_status`
8. `get_project_capabilities`
9. `list_outfits`

Pas d’outils d’écriture ni d’exécution. Pas d’OAuth. Pas d’appel fournisseur.

### `list_media.projectId`

Ce paramètre **pose un contexte de bibliothèque**, il **ne filtre pas** la liste. S’il est fourni, le serveur vérifie que le projet appartient au compte MCP (`not_found` sinon) puis renvoie la bibliothèque **du compte** (même contrat que `GET /api/media`). Sans `projectId`, la bibliothèque complète du compte est renvoyée. Pagination `limit` / `cursor` ensuite.

## Isolation entre propriétaires

L’identité MCP est `VOX_MCP_UID` (compte Firebase, allowlist). Toutes les lectures passent par `getProject(uid, …)`, `listProjectCards(uid)`, `listFolders(uid)` et `listMediaForUser({ uid })`. Un identifiant d’un autre propriétaire répond `not_found`, identique à un id inexistant. Le jeton MCP est refusé sur les routes REST (`looksLikeMcpToken` → session nulle). Le jeton REST est refusé sur `/api/mcp`.

Couverture : contrat `src/server/mcp-server.test.ts`, vues sans `ownerUid`, `runListMedia` autre propriétaire → 404 (`media.test.ts`), `getProject` si `ownerUid !== uid`.

## Variables (jamais dans le dépôt)

Générer un secret distinct de `VOX_API_TOKEN` **et** distinct entre Preview et Production :

```
node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"
```

- `VOX_MCP_TOKEN` — au moins 32 caractères
- `VOX_MCP_UID` — uid Firebase du compte propriétaire (Christian)
- `VOX_MCP_ASSISTANT_ID` — Preview : `cursor` ; Production : `grok-cursor`
- `VOX_MCP_REVOKED` — laisser vide
- `VOX_MCP_ALLOWED_ORIGINS` — optionnel
- `VOX_MCP_PUBLIC_ORIGIN` — optionnel

Ne pas réutiliser `VOX_API_TOKEN`. Un secret identique est refusé des deux côtés.

Production : ne pas copier le secret Bypass Preview. L’ajouter seulement si Deployment Protection l’exige sur Production.

## Cursor (sans secret réel)

Copier `docs/mcp-cursor.example.json`. Preview : hôte de branche + jeton Preview. Production : hôte Production + jeton Production, sans en-tête bypass sauf protection Vercel.

## Révocation

1. Poser `VOX_MCP_REVOKED=1` sur l’environnement visé (indépendant de `VOX_API_TOKEN`).
2. Ou remplacer `VOX_MCP_TOKEN`.
3. **Redeploy** pour injecter l’env (Next inline `process.env` au build). Les clients reçoivent 401.
4. Pour rétablir : retirer `VOX_MCP_REVOKED` (ou poser le nouveau jeton) puis redeploy.

## `legacy-peer-deps=true`

`mcp-handler` 2.5.0 déclare des peer dependencies optionnelles `@opentelemetry/api` ^1.9.0 et `@vercel/otel` ^2.0.0. npm 10 (`ERESOLVE`) refuse l’arbre à cause du graphe OpenTelemetry déjà tiré par `firebase-admin`, alors que Vox n’utilise pas l’export OTel de `mcp-handler`.

`.npmrc` contient `legacy-peer-deps=true` pour installer malgré ce conflit. Conséquences : npm n’applique plus les peer deps strictes **sur tout le projet** ; un vrai désaccord de peers futur peut passer inaperçu. Ne pas y ajouter d’autres contournements. À retirer si `mcp-handler` assouplit ces peers ou si OTel Vercel est installé volontairement.

OAuth et `/.well-known/oauth-protected-resource` : volontairement absents (lot 01C). Les sous-titres Studio restent en réserve.

## Clôture Production (9 décembre 2026)

- Fusion PR #5, commit `2593387246a1b1fb7ff9f23be0fb1811f1f1e068`.
- Recette Preview : révocation effective puis rétablie ; 9 outils ; isolation documentée.
- Recette Production : initialize `2025-03-26`, 9 outils, `list_projects` / `get_project`, 401 sans auth, séparation REST/MCP, Studio inchangé (`/` → `/connexion`).
- Cursor Production : URL `https://vox-avatar-studio.vercel.app/api/mcp`, jeton Production, **sans** bypass Preview. Recharger le connecteur après mise à jour de `mcp.json`.
