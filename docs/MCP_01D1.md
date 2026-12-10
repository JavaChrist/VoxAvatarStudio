# LOT MCP 01D.1 — Enveloppe budgétaire native

Lot **clôturé** le 10 décembre 2026. Production : `3e28e98` (`version.json` `buildId`). **Retour arrière de cette clôture : `7b016d4`**. Les SHA `2234432`, `0dd0a2f` et `d90b43e` restent des points de redeploy plus anciens.

## Architecture

Moteur pur `src/features/budget/engine.ts` (micro-dollars entiers, 1 USD = 1 000 000, plafond 1 000 000 USD). Persistance Admin SDK : `projectBudgets/{projectId}` + `ledger` / `holds` / `requests`. Firestore client : deny-all.

**Grantor :** uid Firebase `VOX_MCP_UID` (Christian). Variable déjà nommée, pas de secret nouveau. Une session Studio d’un autre compte allowlist reçoit **403** sur autoriser / hausser / réduire / suspendre / refuser. Les assistants MCP ne font que `request_*` (`authorized: false`).

Les routes payantes **ne réservent pas**. `reserveProjectHold` est pour le 01D.2. L’enveloppe **n’est pas un plafond réel** tant que 01D.2 n’est pas livré.

## Modèle

`available = authorized − consumed − reserved − uncertain`. Une réduction refuse si elle passerait sous consommé + réservé + incertain. Facture inconnue : jamais libérée automatiquement.

Projet sans document = `unauthorized`, zéros. Pas de migration destructive.

Marge prévisionnelle (défaut 20 %) ≠ réserve conservatrice d’opération (`holdMarginBps`, 0 jusqu’au 01D.2).

## Catalogue MCP (27 outils)

21 outils 01B + 6 :

| Outil | Permission |
|---|---|
| `get_project_budget`, `get_project_expenses`, `estimate_operation_cost`, `estimate_project_cost` | `mcp.read`, lecture seule |
| `request_project_budget`, `request_budget_increase` | `mcp.read` + `mcp.write`, idempotents, pas d’autorisation |

`mcp.execute` absent. Isolation : chaque lecture/écriture budget passe par `getProject(uid, id)`.

## Tarifs (aucun appel fournisseur)

Source unique : `src/features/projects/pricing.ts`. MCP appelle `estimateAvatarCostUsd`, `estimateVoiceCostUsd`, `estimateInsertCostUsd`, `estimateMontageCostUsd`, `estimateExportCostUsd`. L’UI Studio réexporte les mêmes fonctions (`video.ts`, `voice.ts`, `inserts.ts`, `render.ts`).

| Opération | Fonction | Date | Fiabilité |
|---|---|---|---|
| Kling v2 Pro (fal) | `estimateAvatarCostUsd` (0,115 USD/s + 1,6 s) | Constante 2026-11-23 ; queue 2026-11-22 | haute |
| ElevenLabs eleven_v4 | `estimateVoiceCostUsd` (0,08 USD / 1 000 car.) | 9 déc. 2026 | haute |
| Nano Banana | `estimateInsertCostUsd` (0,0398 USD/image) ; UI : « environ 0,04 $ » | 2026-11-25 | haute une fois figée ; **provisoire** si fal change |
| Claude Sonnet 5.5 | 2 USD / MTok in, 10 USD / MTok out | 9 déc. 2026 | **moyenne** ; sans tokens → **bloqué** |
| Assemblage montage | `estimateMontageCostUsd` → **0 USD** | 10 déc. 2026 | haute (local) |
| Export / rendu Actions | `estimateExportCostUsd` → **0 USD** (dépôt public, runner standard) | 9 déc. 2026 | haute sous ces conditions |
| Autre opération | — | — | **unknown** / bloquée |

Les réponses MCP portent `chargeKind: "estimated"`. Ce n’est pas un montant facturé. L’imputation réelle est le 01D.2.

## Tableau Dépenses (`/depenses`)

Réutilise l’arborescence du Manager (`childFolders`, `breadcrumb`, `visibleProjects`, `LIBRARY_OPEN_FOLDERS_KEY`). Pas de seconde structure de dossiers.

### Récupération historique

Lu uniquement sur les documents `projects` du compte (pas d’appel fal / ElevenLabs / Anthropic) :

| Source | Qualification | Règle |
|---|---|---|
| `avatars.*.costUsd` | **calculé** si `durationSeconds` recoupe `avatarCostUsd` | **Jamais « facturé »** : c’est le tarif Studio × durée fal |
| `voice.characters` | **calculé** via `estimateVoiceCostUsd` | Pas une facture ElevenLabs |
| génération avatar en cours | **estimé** (`estimatedCostUsd`) | |
| script Claude | **inconnu** | aucun token stocké |
| inserts | **inconnu** | pas de distinction généré / importé |
| rendus GitHub Actions | **0 USD** | `estimateExportCostUsd` |

### Masquage, archives, suppression

Suivi de production, pas une comptabilité. Conservation permanente des dépenses **non** imposée.

- **Masquer** : `projectBudgets.dashboardHidden`. Le projet et les médias restent. Réversible.
- **Archiver / restaurer** : API Manager `/api/projects/flags`.
- **Supprimer le projet** : médias et fiche projet partent. Les dépenses restantes, s'il y en a, restent en archive compacte jusqu'à suppression séparée. Vue « Projets supprimés ».
- **Supprimer les dépenses** : grantor seulement, confirmation modale, projets **vivants compris**. `DELETE /api/budget` avec `projectIds` + `confirmed: true`. Tampon `expensesClearedAt` : le recalcul ignore les lignes antérieures. Médias intacts. **Enveloppe non recréditee** (aucun `consumedMicros` / `authorizedMicros` modifié). Sélection multiple.

### Double comptage (01D.2, non commencé)

Le tableau reconstruit à partir du document projet. Le ledger 01D.2 imputera les mêmes opérations. **`applyLedgerPrecedence`** : dès qu'une ligne ledger existe pour `projectId:operation`, la reconstruction est ignorée. Ne pas additionner `consumedMicros` du ledger et `costUsd` du document.

### Limites de récupération

- Avatar : **dernier par format** ; une régénération écrase le `costUsd` précédent.
- Voix : **dernière** ; caractères de la génération actuelle seulement.
- Inserts : coût **inconnu** (pas de flag généré / importé) ; une image remplacée n'a plus l'ancienne.
- Script : **inconnu** (pas de tokens).
- Jobs en échec : pas de montant historique.
- Médias d'un projet supprimé : **non conservés** ; seule l'archive compacte (montants, dates, provenance) reste.

Filtres : recherche Manager, année, pagination 40, dossiers repliables partagés.

## Livraison et recette réelle (10 déc. 2026)

Poussé sur `main` uniquement, Production uniquement. Aucune Preview, aucune branche, aucune variable nouvelle, aucune rotation de secret, aucun appel fournisseur payant.

| SHA | Rôle |
|---|---|
| `0dd0a2f` | Première livraison complète (moteur, 27 outils, `/depenses`, grantor) |
| `2234432` | Accorder sans 500 Firestore (lectures avant écritures) ; finance hors Studio |
| `7b016d4` | Augmenter / réduire = **nouveau total** d’enveloppe, pas un delta |
| `3e28e98` | Clôture UX : historique paginé, Autoriser, KPI vs autorisé, Ouvrir le projet |

**Retour arrière actuel :** redeploy Vercel Production de `7b016d4`. Pas de force-push.

### Recette Studio — Christian

Validation fonctionnelle du LOT 01D.1. Finance uniquement sur `/depenses` (pas dans le Studio de montage). Projet de test `MCP-01D1-RECETTE-BUDGET` sous Non classés. Accorder / augmenter / réduire comme totaux d’enveloppe (ex. 4,404 puis 8 puis 16 USD). KPI orange = dépensé, distinct de l’autorisé / disponible. Historique replié par défaut, compteur, chargement 20 + 20. Autoriser désactivé une fois autorisé. Montant initial = enveloppe actuelle. Bouton « Ouvrir le projet ». Pas de copie 01D.2 « générations payantes ».

### Recette MCP — Léo / ChatGPT

27 outils. Projet MCP de recette : enveloppe **16 USD autorisés**, **16 USD disponibles**, **0 consommé**, **6 mouvements** au ledger. Demandes MCP `authorized: false` ; seul le grantor Studio accorde. Cursor Bearer et REST inchangés. `mcp.execute` absent.

### Contrôles de clôture (`3e28e98`)

`npm test` : 283 passés. `npm run lint` : 0 erreur (1 warning script local). `npm run typecheck`, `npm run check:secrets`, `npm run build` : OK. Production `https://vox-avatar-studio.vercel.app/version.json` = `3e28e989082d69c1a8bf402bb3c8fb3c0ff25d41`.

## 01D.2 (non lancé)

Le raccordement `reserveProjectHold` des générations / exports **n’est pas livré**. Un développement local peut exister : il reste hors `main` jusqu’au lancement officiel du LOT 01D.2.
