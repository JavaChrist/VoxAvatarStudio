# MCP 01B.1 — lecture seule

Cadrage MCP 01A clôturé. Ce lot expose `/api/mcp` (Streamable HTTP stateless) avec le scope `mcp.read` uniquement.

## Versions

- `mcp-handler` 2.5.0
- `@modelcontextprotocol/server` 2.5.0 (protocole natif 2026-07-28, repli Streamable HTTP 2025)
- `zod` 4.6.x
- Next.js 16.4.6, Node 24

## Variables (Preview / local, jamais dans le dépôt)

Générer un secret distinct de `VOX_API_TOKEN` :

```
node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"
```

À poser sur Vercel Preview (et `.env.local`) :

- `VOX_MCP_TOKEN` — au moins 32 caractères
- `VOX_MCP_UID` — uid Firebase du compte propriétaire
- `VOX_MCP_ASSISTANT_ID` — identifiant d’assistant (ex. `cursor`)
- `VOX_MCP_REVOKED` — laisser vide
- `VOX_MCP_ALLOWED_ORIGINS` — optionnel, origines navigateur en plus de l’URL du déploiement
- `VOX_MCP_PUBLIC_ORIGIN` — optionnel, origine publique du MCP (https)

Ne pas réutiliser `VOX_API_TOKEN`. Un secret identique est refusé des deux côtés.

## Cursor (sans secret réel)

Copier `docs/mcp-cursor.example.json` vers la config MCP Cursor. Remplacer `PREVIEW-HOST` et `REMPLACER_PAR_VOX_MCP_TOKEN`. Ne jamais committer le jeton.

Claude Code : même URL Streamable HTTP et en-tête `Authorization: Bearer …`.

## Révocation

1. Mettre `VOX_MCP_REVOKED=1` sur le déploiement (indépendant de `VOX_API_TOKEN`).
2. Ou remplacer `VOX_MCP_TOKEN` par une nouvelle valeur.
3. Redeploy Preview pour prendre l’env. Les clients reçoivent 401.

OAuth et métadonnées `/.well-known/oauth-protected-resource` : volontairement absents (lot 01C).
