# LOT MCP 01D.2 — Raccordement spend (étape A)

Étape A livrée sur `main` / Production après validation Léo (technique) et Christian (push). **Retour arrière :** redeploy Vercel Production de `cde7d40`. `mcp.execute` **reste désactivé**. Pas de Preview, pas de branche, pas de secret nouveau, pas de rotation, pas de génération payante de recette, pas de 01E. Production Inès : Léo après étape B, pas cet agent.

01D.1 est clôturé. Travail 01D.2 local repris (pas recommencé) et aligné sur : totaux d’enveloppe (pas deltas), finance dans Dépenses, historique repliable 20+20, `expensesClearedAt` sans recrédit, tarifs `pricing.ts`, `router.refresh` après jobs.

Budget de recette Léo : **18 USD autorisés, 0 consommé**. Ne pas lancer de génération réelle tant que Christian et Léo n’ont pas validé ce lot.

---

## 1. État local restauré + compléments

Déjà en place (reprise) : `paid-flow.ts` / `spend.ts` / `runStudioPaid` sur toutes les routes payantes ; marge Kling 10 % ; tokens script ; `insert.source` ; `spendLocks` Firestore ; `mcp-execute.ts` inactif.

Compléments de ce lancement :

- Marge Kling aussi sur `generate_avatar_video:{format}`.
- `adjust_script` = opération distincte (verrou / ledger).
- Webhook / poll : second settle `hold_closed` → no-op (pas de double imputation).
- `/depenses` : ledger réel + reconstruction, dédoublonnage `holdId` (un settle 9:16 ne masque pas 4:5).
- `get_generation_status` : `inserts` + `holds` avatar.
- Catalogue execute documenté, toujours **non enregistré**.

---

## 2. Moteur d’exécution (Studio = futur MCP)

Tous les chemins payants passent par `runPaidFlow` → `reserveProjectHold` (transaction Firestore, lectures avant écritures) **avant** le fournisseur.

| Chemin | Hold | Settle |
|---|---|---|
| Script Claude | `generate_script` | tokens persistés, sinon uncertain |
| Adjust Claude | `adjust_script` | delta de tokens |
| Voix ElevenLabs | `generate_voice` | characters × tarif |
| Kling / fal | `generate_avatar_video:{format}`, différé, marge 10 % | webhook **et** poll ; échec après submit = uncertain |
| Inserts Nano Banana | `generate_inserts` | tarif × 1, `source=generated` |
| Insert upload | aucun | 0 USD |
| Export / montage | skip si 0 USD | — |

Protections : réserve atomique ; `spendLocks` + hold ; `clientOperationId` replay settled → 409 `already_completed` ; interruption avant submit = release, après = uncertain (jamais recrédit auto) ; dépassement = overdrawn ; `canLaunchSpend` refuse unauthorized / suspended / exhausted / overdrawn ; `expensesClearedAt` masque l’affichage, **enveloppe inchangée** ; anciennes routes MCP write n’appellent pas les providers.

Aucune confirmation budgétaire supplémentaire dans le Studio une fois l’enveloppe active : le 409 serveur suffit. La finance reste sur `/depenses`.

---

## 3. Catalogue MCP

**Aujourd’hui (Production et ce lot tant que execute est inactif) : 27 outils.**

Après activation (6 outils, `cancel_job` hors lot) : **33 outils**.

### Execute préparé (non enregistré)

Permission : `mcp.execute` uniquement. Poll : `get_generation_status`. Pas de confirmation d’enveloppe par appel.

| Outil | Params | REST | Effet |
|---|---|---|---|
| `generate_script` | `projectId`, `clientOperationId` | POST script | hold + Claude |
| `adjust_script` | idem | POST script/adjust | hold distinct |
| `generate_voice` | idem | POST voice | hold + ElevenLabs ; pending si timeout MCP |
| `generate_avatar_video` | + `format`, `animationPrompt?` | POST video | hold + fal ; poll |
| `generate_inserts` | + `scene`, `description` | POST generate | hold + Nano Banana |
| `start_export` | + `format` | POST render | skip hold si 0 USD |

`cancel_job` : hors lot.

OAuth `scopes_supported` = `mcp.read mcp.write` seulement. Un scope `mcp.execute` demandé aujourd’hui est **refusé**. `parseMcpScopes` retire `mcp.execute`. `hasMcpExecute()` = faux. `mcpExecuteRegistrationAllowed()` = faux.

### Procédure d’activation individuelle (étape B, pas maintenant)

Registre : `docs/ENV_REGISTRY.md` fiche `VOX_MCP_SCOPES`. Pas de nom nouveau. Pas de secret nouveau. Pas de rotation.

Ordre obligatoire :

1. Recette Studio étape A (refus 409 sans fournisseur, puis **un** hold réel validé par Christian).
2. Commit séparé : `mcpExecuteRegistrationAllowed()` → `true` **et** `registerTool` des 6 outils. Validation Christian + Léo. Push `main`.
3. **Grok (Cursor, `VOX_MCP_WRITE_TOKEN`)** : `vercel env add/update VOX_MCP_SCOPES` **Production uniquement**, valeur **`mcp.execute`** (sans `mcp.write`, pour ne pas élargir `VOX_MCP_TOKEN`). Redeploy. Le jeton lecture reste sans execute (filtré en code). Le jeton write gagne execute.
4. **Léo (ChatGPT OAuth)** : nouvelle visite `/oauth/autoriser` avec `scope=mcp.read mcp.write mcp.execute`. Les grants déjà émis restent read+write. Défaut DCR sans execute.
5. Vérifier : `VOX_MCP_TOKEN` → 27 outils ; write Cursor → 33 ; ancien JWT ChatGPT → 27 ; nouveau grant Léo → 33.
6. Enveloppe dédiée Inès accordée par Christian. Aucune confirmation par génération.

Couverture production (Inès / Chris / extrait téléphonique / montage) :

- Payant : script, voix Chris, avatar, inserts, export = execute.
- Montage multi-séquences : `update_timeline` / `add_clip` / `move_clip` (`mcp.write`, déjà là).
- Audio de démo (conversation téléphonique) : **pas d’upload MCP**. Import Studio (`/api/projects/.../imports/uploads`) puis `list_media` + `add_clip` type `audio`. Musique de bibliothèque : `list_media` category `music` + clip `music`.

---

## 4. Tests (fournisseurs simulés, 0 USD réel)

Scénarios : budget valide ; sans enveloppe ; insuffisant ; suspendu ; concurrence solde ; replay `clientOperationId` ; webhook `hold_closed` ; échec avant/après submit ; uncertain conservé ; dépassement overdrawn ; isolation `ownerUid` (getProject) ; execute sans permission ; 27 outils non régressés ; ledger `holdId` ; `expensesClearedAt`.

Commandes : `npm test` ; `npm run lint` ; `npm run typecheck` ; `npm run check:secrets` ; `npm run build`.

---

## 5. Première recette réelle (après push, autorisation Christian)

1. Noter SHA Production `cde7d40` (retour arrière).
2. Projet test, enveloppe **18 USD** déjà autorisée, **ne pas** générer sur un projet métier.
3. Studio : une voix courte **ou** un insert **une** image — vérifier hold puis settle sur `/depenses`, solde diminué, historique.
4. Relancer le même `clientOperationId` impossible depuis l’UI (nouvel id). Double clic → 409 `in_progress`.
5. Suspendre → Générer → 409 `suspended`. Reprendre.
6. MCP : toujours 27 outils ; `generate_voice` absent.
7. Aucune suppression de dépenses réelles. Arrêter au premier doute. Retour arrière : redeploy `cde7d40`.

---

## 6. Risques résiduels

- Deux lambdas sync avant le hold : mitigé par transaction + `spendLocks`, pas par Redis.
- Kling plus long que l’estimé : marge 10 %, sinon overdraft.
- Webhook perdu : poll GET video + uncertain si échec après submit.
- Script sans usage : uncertain jusqu’à régularisation grantor.
- `VOX_MCP_TOKEN` = `VOX_API_TOKEN` (constat 01C) : à régulariser **sans rotation**, hors ce lot.
- Execute activé trop tôt : rester filtré jusqu’à la procédure §3.

---

## 7. Hors scope

LOT 01E. `cancel_job`. Preview. Variable nouvelle. Secret. Appel payant de test. Push avant validation Christian et Léo.
