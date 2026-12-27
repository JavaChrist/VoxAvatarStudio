# VoxAvatarStudio — registre des variables d’environnement

Aucune valeur de secret n’est écrite dans ce fichier.

Avant toute création, modification, suppression ou révocation : vérifier l’existant, respecter les noms ci-dessous, distinguer Production / Preview / Development, aligner coffre-fort · Vercel · Cursor · GitHub, faire valider toute appellation nouvelle par Christian, puis vérifier le déploiement concerné.

Le nom officiel, le nom technique et le nom coffre-fort d’un secret **sont identiques**.

## Règle d’or Git et Vercel (JavaChrist, 10 déc. 2026)

Développement **sur `main` uniquement**. Plus de Preview pour les lots suivants. Variables **Production** seulement pour le travail nouveau.

- Consulter ce registre avant tout `vercel env add` / `update` / `rm`.
- Aucun nom nouveau sans validation Christian. Pas de rotation ni ressaisie d’un secret déjà en coffre.
- Tests locaux, puis **validation avant push** (le push déploie Production).
- Retour arrière : redeploy du SHA `version.json` précédent. Pas de force-push.
- Reliquats Preview / anciennes branches : **ne pas supprimer** tant que l’inventaire ci-dessous n’a pas été validé.

## Inventaire

| Nom officiel | Environnements Vercel constatés (9 déc. 2026) | Rôle |
|---|---|---|
| `VOX_MCP_TOKEN` | Production ; Preview `feat/mcp-01b2-write` ; Preview `feat/mcp-01c-oauth` ; reliquat `feat/mcp-01b1-read` | Jeton MCP principal (`/api/mcp`) |
| `VOX_MCP_WRITE_TOKEN` | Production ; Preview `feat/mcp-01c-oauth` (plus listé sur `feat/mcp-01b2-write` au 9 déc. 19h) | Jeton MCP lecture + écriture |
| `VOX_MCP_UID` | Production ; Preview `feat/mcp-01c-oauth` | Compte Firebase de l’identité MCP |
| `VOX_MCP_ASSISTANT_ID` | Production ; Preview `feat/mcp-01c-oauth` | Identifiant d’assistant MCP |
| `VOX_MCP_SCOPES` | Production `mcp.execute` (activation 01D.2) | Scopes extra du jeton write (execute) ; jamais appliqué au jeton lecture |
| `VOX_MCP_REVOKED` | absent | Révocation MCP sans rotation |
| `VOX_MCP_ALLOWED_ORIGINS` | absent | Origines MCP supplémentaires |
| `VOX_MCP_PUBLIC_ORIGIN` | Production ; Preview `feat/mcp-01c-oauth` (paramètre public) | Origine publique MCP / issuer OAuth |
| `VOX_MCP_OAUTH_SECRET` | Production ; Preview `feat/mcp-01c-oauth` — **valeurs distinctes** | Secret de signature HS256 de l’AS MCP |
| `VOX_API_TOKEN` | Production ; Preview (toutes branches) | Jeton REST machine |
| `VOX_API_UID` | Production + Preview | Compte Firebase REST machine |
| `ALLOWED_EMAILS` | Production + Preview | Allowlist de connexion |
| `FAL_KEY` | Production + Preview | fal.ai / Kling |
| `ANTHROPIC_API_KEY` | Production + Preview | Scripts Claude |
| `ELEVENLABS_API_KEY` | Production + Preview | Voix |
| `ELEVENLABS_VOICE_ID` | Production + Preview | Voix Chris |
| `ELEVENLABS_VOICE_ID_INES` | Production (créée le 25 déc. 2026, nom validé par Christian) | Voix Inès |
| Voix des invités | **Pas une variable** : collection Firestore `characterVoices` (Admin SDK) | Associer / cloner depuis le Studio. Ne pas ajouter `ELEVENLABS_VOICE_ID_*` invité au coffre. |
| `GITHUB_RENDER_TOKEN` | Production | Déclenchement du workflow de rendu |
| `FIREBASE_ADMIN_PROJECT_ID` | Production + Preview | Admin Firebase |
| `FIREBASE_ADMIN_CLIENT_EMAIL` | Production + Preview | Admin Firebase |
| `FIREBASE_ADMIN_PRIVATE_KEY` | Production + Preview | Admin Firebase |
| `NEXT_PUBLIC_FIREBASE_*` | Production + Preview | Config web Firebase (publique) |
| `RENDER_SERVICE_ACCOUNT` | GitHub Actions (dépôt) | Compte de service du job de rendu |
| `RENDER_BUCKET` | GitHub Actions (dépôt) | Bucket Storage du job de rendu |

Development Vercel : **aucune** variable. Le local utilise `.env.local` (non versionné), modèle `.env.example`.

## Correspondances Cursor (imposées par l’application)

Les exemples JSON du dépôt (`docs/mcp-cursor.example.json`, `docs/mcp-cursor-production-write.example.json`, `docs/mcp-cursor-preview-write.example.json`) décrivent le contrat. Les **noms réels** des serveurs dans Cursor, à ne pas renommer sans validation Christian :

| Connecteur Cursor | URL | Variable Bearer attendue | En-tête extra |
|---|---|---|---|
| `VoxAvatarStudio` | `https://vox-avatar-studio.vercel.app/api/mcp` | `VOX_MCP_TOKEN` (lecture, 9 outils) **ou**, si l’écriture Production est branchée sur ce connecteur, `VOX_MCP_WRITE_TOKEN` Production | aucun bypass |
| `VoxAvatarStudio-Preview` | alias **actuel** `https://vox-avatar-studio-git-feat-mcp-01b2-write-javachrist-projects.vercel.app/api/mcp` | `VOX_MCP_WRITE_TOKEN` Preview `feat/mcp-01b2-write` | `x-vercel-protection-bypass` (secret Bypass de protection Vercel du projet, **pas** une variable `VOX_*`) |

Alias Preview LOT 01C (PR #8, **pas** branché sur Cursor tant que Christian n’a pas basculé) : `https://vox-avatar-studio-git-feat-mcp-01c-oauth-javachrist-projects.vercel.app`

Cible 01B.2 : `VOX_MCP_TOKEN` ≠ `VOX_MCP_WRITE_TOKEN` ≠ `VOX_API_TOKEN`, et Preview ≠ Production. Un jeton lecture ne voit que 9 outils (`create_project` absent). Un jeton write en voit 21.

Constat 9 décembre 2026 (après rétablissement Preview) : les deux connecteurs Cursor ci-dessus répondent **21 outils**. Ils partagent le même Bearer, accepté à la fois par Production et par Preview `feat/mcp-01b2-write`. Ce n’est **pas** la cible 01B.2. Toute séparation ultérieure exige des secrets **déjà nommés** dans ce registre, autorisation Christian, puis redeploy de l’environnement modifié.

Le Bypass Preview n’est jamais copié sur Production.

## Fiches

### `VOX_MCP_TOKEN`

- **Variable technique :** `VOX_MCP_TOKEN`
- **Coffre-fort :** `VOX_MCP_TOKEN` (une entrée par environnement / branche)
- **Environnement :** Production ; Preview `feat/mcp-01b2-write` ; Preview `feat/mcp-01c-oauth` ; reliquat Preview `feat/mcp-01b1-read`
- **Fonction :** Bearer `/api/mcp`. Scopes = `VOX_MCP_SCOPES` (défaut `mcp.read` seulement). Distinct de `VOX_API_TOKEN` et de `VOX_MCP_WRITE_TOKEN`. ≥ 32 caractères.
- **Consommateurs :** route `/api/mcp` ; connecteur Cursor de lecture Production (`docs/mcp-cursor.example.json`)
- **Renouvellement :** autorisation Christian ; générer hors chat ; `vercel env update VOX_MCP_TOKEN <environnement>` (Preview : préciser la branche) ; mettre à jour le coffre et Cursor ; **redeploy** ; ne pas réutiliser REST ni write
- **Vérification :** `initialize` 200 ; `tools/list` = 9 outils ; `create_project` absent ; sans Bearer 401 ; jeton REST sur `/api/mcp` 401
- **Constat Production 10 déc. 2026 :** `VOX_MCP_TOKEN` est égal à `VOX_API_TOKEN`. Le Bearer Cursor (`VOX_MCP_WRITE_TOKEN`, distinct) fonctionne. À régulariser sans rotation : recopier `VOX_MCP_TOKEN` depuis le coffre (valeur déjà distincte du REST), puis redeploy. Ne pas supprimer cette note avant régularisation.

### `VOX_MCP_WRITE_TOKEN`

- **Variable technique :** `VOX_MCP_WRITE_TOKEN`
- **Coffre-fort :** `VOX_MCP_WRITE_TOKEN` (une entrée Production, une entrée Preview `feat/mcp-01b2-write`)
- **Environnement :** Production ; Preview `feat/mcp-01c-oauth`. Cursor Preview 01B.2 continue de fonctionner (jeton Cursor distinct du jeton Production).
- **Fonction :** Bearer `/api/mcp` avec `mcp.read` + `mcp.write`. Distinct du REST, du jeton lecture, et (cible) entre Preview et Production.
- **Consommateurs :** `/api/mcp` ; Cursor `VoxAvatarStudio-Preview` ; éventuellement un connecteur d’écriture Production (`docs/mcp-cursor-production-write.example.json`)
- **Renouvellement :** autorisation Christian ; même procédure que `VOX_MCP_TOKEN` ; redeploy de l’environnement visé uniquement
- **Vérification :** `tools/list` = 21 outils dont `create_project` ; l’autre environnement refuse ce Bearer (401) une fois les secrets séparés

### `VOX_MCP_UID`

- **Variable technique :** `VOX_MCP_UID`
- **Coffre-fort :** `VOX_MCP_UID`
- **Environnement :** Production ; Preview `feat/mcp-01c-oauth`
- **Fonction :** uid Firebase du compte au nom duquel MCP lit et écrit (grantor OAuth 01C) **et** grantor budgétaire 01D.1 (Christian). Doit figurer dans `ALLOWED_EMAILS`. Pas une variable nouvelle.
- **Consommateurs :** `/api/mcp` (`src/server/mcp-auth.ts`) ; `POST /api/projects/:id/budget` (`isBudgetGrantor`)
- **Renouvellement :** seulement si le compte grantor change ; autorisation Christian ; pas un secret aléatoire
- **Vérification :** lectures bornées à ce uid ; id étranger → `not_found`. Session Studio d’un autre uid : `POST /api/projects/:id/budget` → 403. MCP `request_*` ne change pas `authorized`.

### `VOX_MCP_ASSISTANT_ID`

- **Variable technique :** `VOX_MCP_ASSISTANT_ID`
- **Coffre-fort :** `VOX_MCP_ASSISTANT_ID`
- **Environnement :** Production (`grok-cursor` en recette 01B.1) ; Preview `feat/mcp-01c-oauth`
- **Fonction :** identifiant d’assistant (idempotence MCP). Défaut code : `default` si vide.
- **Consommateurs :** `/api/mcp`, collection `mcpIdempotency`
- **Renouvellement :** ne pas changer sans invalidation consciente des clés d’idempotence
- **Vérification :** journaux `[mcp]` portent cet `assistantId`, sans jeton

### `VOX_MCP_SCOPES`

- **Variable technique :** `VOX_MCP_SCOPES`
- **Coffre-fort :** `VOX_MCP_SCOPES`
- **Environnement :** Production **`mcp.execute`** (activation 01D.2, 10 déc. 2026). Pas de Preview. Ne pas y mettre `mcp.write`.
- **Fonction :** liste CSV. **Jeton principal** (`VOX_MCP_TOKEN`) : `mcp.read` par défaut ; `mcp.write` seulement si listé ; **`mcp.execute` jamais appliqué** à ce jeton (filtré par `scopesForStaticGrant("read")`). **Jeton write** (`VOX_MCP_WRITE_TOKEN`) : toujours `mcp.read`+`mcp.write` ; `mcp.execute` ajouté si cette variable contient `mcp.execute` **et** que l’enregistrement execute est autorisé en code. Grants OAuth déjà émis : scopes figés (read+write = 27 outils).
- **Consommateurs :** `/api/mcp`
- **Renouvellement :** n/a. Valeur `mcp.execute` seule (pas `mcp.write`), Production uniquement, pas de rotation de secret.
- **Vérification :** `VOX_MCP_TOKEN` → 13 outils ; write sans execute dans le jeton → 27 ; write Production avec `VOX_MCP_SCOPES=mcp.execute` → 33 ; ancien JWT ChatGPT → 27 ; nouveau grant `mcp.execute` → 33.

### `VOX_MCP_REVOKED`

- **Variable technique :** `VOX_MCP_REVOKED`
- **Coffre-fort :** `VOX_MCP_REVOKED`
- **Environnement :** absente (MCP actif)
- **Fonction :** `1` refuse tout Bearer MCP (401) sans rotation
- **Consommateurs :** `/api/mcp`
- **Renouvellement / rétablissement :** poser ou retirer puis **redeploy** ; autorisation Christian
- **Vérification :** `VOX_MCP_REVOKED=1` → initialize 401 ; retrait → 200

### `VOX_MCP_ALLOWED_ORIGINS` / `VOX_MCP_PUBLIC_ORIGIN`

- **Variables techniques :** `VOX_MCP_ALLOWED_ORIGINS`, `VOX_MCP_PUBLIC_ORIGIN`
- **Coffre-fort :** `VOX_MCP_ALLOWED_ORIGINS` seulement si utilisée. **`VOX_MCP_PUBLIC_ORIGIN` n’est pas un secret** : pas d’entrée coffre-fort secrète. Noms définitifs (Léo, 9 déc. 2026).
- **Environnement :** `VOX_MCP_PUBLIC_ORIGIN` posée en Production (`https://vox-avatar-studio.vercel.app`) et Preview `feat/mcp-01c-oauth`. Valeur HTTPS **sans** query (`utm_source` interdit). Le code ignore query/fragment s’ils sont collés par erreur. `VOX_MCP_ALLOWED_ORIGINS` toujours absente.
- **Fonction :** origines navigateur extra / **issuer OAuth et URL canonique** du serveur MCP. Preview ≠ Production : un jeton émis sur l’une est refusé sur l’autre.
- **Consommateurs :** `/api/mcp`, `/.well-known/oauth-*`, `/api/oauth/*`, `/oauth/autoriser`
- **Renouvellement :** si l’origine publique change
- **Vérification :** métadonnées `issuer` et `resource` = cette origine + `/api/mcp`

### `VOX_MCP_OAUTH_SECRET`

- **Variable technique :** `VOX_MCP_OAUTH_SECRET` (nom définitif, Léo, 9 déc. 2026)
- **Coffre-fort :** deux entrées distinctes, **jamais la même valeur** : `VOX_MCP_OAUTH_SECRET` Preview `feat/mcp-01c-oauth` ; `VOX_MCP_OAUTH_SECRET` Production
- **Environnement :** Production **et** Preview `feat/mcp-01c-oauth` (constat 9 déc. 2026, après fusion PR #8). Deux coffres, **jamais** la même valeur. Ne pas copier Preview vers Production. Ne pas faire tourner la valeur Preview ni Production sans autorisation Christian.
- **Fonction :** secret HS256 (≥ 32 caractères) des JWT OAuth (clients DCR, codes, access, refresh). Distinct de `VOX_MCP_TOKEN`, `VOX_MCP_WRITE_TOKEN`, `VOX_API_TOKEN`. Distinct entre Preview et Production.
- **Consommateurs :** `/api/oauth/*`, `/oauth/autoriser`, validation Bearer OAuth sur `/api/mcp`
- **Renouvellement :** autorisation Christian ; invalide toutes les sessions ChatGPT de **cet** environnement ; **ne pas** faire tourner les Bearer Cursor
- **Vérification :** sans cette variable, OAuth répond 503 ; Cursor Bearer continue de fonctionner ; `initialize` sans Bearer → 401 avec `WWW-Authenticate` (`error="invalid_token"`) seulement si le secret est présent

### `VOX_API_TOKEN` / `VOX_API_UID`

- **Variables techniques :** `VOX_API_TOKEN`, `VOX_API_UID`
- **Coffre-fort :** `VOX_API_TOKEN`, `VOX_API_UID`
- **Environnement :** Production (jeton) ; Production + Preview (uid) ; Preview toutes branches (jeton)
- **Fonction :** Bearer REST `/api/*` au nom de `VOX_API_UID`. Distinct de tout jeton MCP. Vide = REST machine off.
- **Consommateurs :** routes REST (`src/server/api-token.ts`)
- **Renouvellement :** autorisation Christian ; ≥ 32 caractères ; redeploy
- **Vérification :** MCP Bearer sur REST → session nulle / 401 ; REST Bearer sur `/api/mcp` → 401

### `ALLOWED_EMAILS`

- **Variable technique :** `ALLOWED_EMAILS`
- **Coffre-fort :** `ALLOWED_EMAILS`
- **Environnement :** Production + Preview
- **Fonction :** e-mails autorisés à se connecter (et pour les uid machine)
- **Consommateurs :** Auth Studio, MCP, REST machine
- **Renouvellement :** liste CSV ; redeploy
- **Vérification :** e-mail hors liste refusé

### Fournisseurs payants

| Nom | Variable | Environnement | Fonction | Consommateurs | Vérification |
|---|---|---|---|---|---|
| `FAL_KEY` | `FAL_KEY` | Production + Preview | fal.ai / Kling | génération avatar / inserts | ne pas appeler pour un simple contrôle d’env |
| `ANTHROPIC_API_KEY` | `ANTHROPIC_API_KEY` | Production + Preview | Claude | script | idem |
| `ELEVENLABS_API_KEY` | `ELEVENLABS_API_KEY` | Production + Preview | TTS | voix | idem |
| `ELEVENLABS_VOICE_ID` | `ELEVENLABS_VOICE_ID` | Production + Preview | id voix Chris | voix | présence, pas d’appel |

Coffre-fort : le nom de la variable. Renouvellement : autorisation Christian, pas d’appel fournisseur « pour tester » sans lot dédié.

### Firebase

| Nom | Environnement | Fonction | Notes |
|---|---|---|---|
| `NEXT_PUBLIC_FIREBASE_API_KEY` | Production + Preview | Config web | publique par conception |
| `NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN` | Production + Preview | Config web | |
| `NEXT_PUBLIC_FIREBASE_PROJECT_ID` | Production + Preview | Config web | projet `voxavatarstudio` |
| `NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET` | Production + Preview | Config web | |
| `NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID` | Production + Preview | Config web | |
| `NEXT_PUBLIC_FIREBASE_APP_ID` | Production + Preview | Config web | |
| `FIREBASE_ADMIN_PROJECT_ID` | Production + Preview | Admin | |
| `FIREBASE_ADMIN_CLIENT_EMAIL` | Production + Preview | Admin | secret |
| `FIREBASE_ADMIN_PRIVATE_KEY` | Production + Preview | Admin | secret PEM |

Coffre-fort : même nom que la variable. Consommateurs : app Next, scripts Admin locaux. Renouvellement du compte de service : autorisation Christian, rotation JSON, `vercel env update`, redeploy.

`FIRESTORE_EMULATOR_HOST` : local / LOT 00G uniquement, jamais Production.

### Rendu GitHub

| Nom | Lieu | Fonction |
|---|---|---|
| `GITHUB_RENDER_TOKEN` | Vercel Production | PAT pour lancer le workflow `render.yml` |
| `RENDER_SERVICE_ACCOUNT` | Secrets GitHub du dépôt | JSON compte de service du job |
| `RENDER_BUCKET` | Secrets GitHub du dépôt | nom du bucket |

Ne pas confondre `GITHUB_RENDER_TOKEN` (Vercel → GitHub) et `RENDER_SERVICE_ACCOUNT` (Actions → Storage).

### Bypass Preview

Ce n’est **pas** une variable `VOX_*`. C’est le secret « Protection Bypass for Automation » du projet Vercel, envoyé par Cursor Preview en `x-vercel-protection-bypass`. Production ne l’utilise pas. Renouvellement : dashboard Vercel, autorisation Christian, mise à jour du seul connecteur `VoxAvatarStudio-Preview`.

## Procédure commune de vérification après changement d’env

1. `vercel env ls production` : présence, **pas** la valeur. Les cibles Preview listées plus bas sont des **reliquats**.
2. Livraison = push `main` validé → redeploy Production.
3. `https://vox-avatar-studio.vercel.app/version.json` = commit poussé.
4. MCP : `initialize` + `tools/list` (9 ou 21 selon le jeton) ; jamais coller le Bearer dans un chat.
5. Studio : `/connexion` 200 ; `/` et `/dev-montage` → `/connexion` sans session.
6. `npm run check:secrets` si le dépôt a changé.
7. Retour arrière noté **avant** le push (SHA Production précédent).

## Reliquats (ne pas supprimer sans Christian)

- `VOX_MCP_TOKEN` Preview `feat/mcp-01b1-read` : jeton lecture du lot 01B.1.
- Variables MCP Preview uniquement sur `feat/mcp-01b2-write` : un Preview d’une autre branche n’a pas `/api/mcp` authentifiable avec ces secrets.
- Preview `feat/mcp-01c-oauth` : six variables MCP présentes (`TOKEN`, `WRITE_TOKEN`, `UID`, `ASSISTANT_ID`, `OAUTH_SECRET`, `PUBLIC_ORIGIN`). `VOX_MCP_TOKEN` reste aussi sur Preview `feat/mcp-01b2-write` (connecteur Cursor Preview inchangé). Production : les six aussi, secret OAuth **distinct**.

Références : `docs/MCP_01B1.md`, `docs/MCP_01B2.md`, `.env.example`.
