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

Catalogues selon les scopes (Production étape A = les deux premiers seulement) :

| Permission | Handler | Outils |
|---|---|---|
| `mcp.read` | `mcpReadHandler` | **13** |
| `mcp.read` + `mcp.write` | `mcpWriteHandler` (lecture + écriture) | **27** |
| + `mcp.execute` | `mcpExecuteHandler` (lecture + écriture + 6 execute) | **33** |

`cancel_job` reste hors lot. `mcpExecuteRegistrationAllowed() = true` depuis l’activation 01D.2.

### Execute enregistré (6 outils)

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

OAuth `scopes_supported` = `mcp.read mcp.write mcp.execute`. Un grant déjà émis (read+write) reste à **27** outils jusqu’à une **nouvelle** autorisation. DCR sans `scope` execute → read+write.

### Procédure d’activation (faite, 10 déc. 2026)

Registre : `docs/ENV_REGISTRY.md` fiche `VOX_MCP_SCOPES`. Pas de nom nouveau. Pas de secret nouveau. Pas de rotation.

Ordre obligatoire :

1. Recette Studio étape A (refus 409 sans fournisseur, puis **un** hold réel validé par Christian).
2. Commit séparé : `mcpExecuteRegistrationAllowed()` → `true` **et** `registerTool` des 6 outils. Validation Christian + Léo. Push `main`.
3. **Grok (Cursor, `VOX_MCP_WRITE_TOKEN`)** : `vercel env add/update VOX_MCP_SCOPES` **Production uniquement**, valeur **`mcp.execute`** (sans `mcp.write`, pour ne pas élargir `VOX_MCP_TOKEN`). Redeploy. Le jeton lecture reste sans execute (filtré en code). Le jeton write gagne execute.
4. **Léo (ChatGPT OAuth)** : voir procédure ci-dessous. Les grants déjà émis restent read+write. Défaut DCR sans execute.
5. Vérifier `tools/list` : `VOX_MCP_TOKEN` (lecture) → **13** ; write Cursor sans execute → **27** ; write Cursor après `VOX_MCP_SCOPES=mcp.execute` → **33** ; ancien JWT ChatGPT → **27** ; nouveau grant Léo avec execute → **33**. Ne pas mettre `mcp.write` dans `VOX_MCP_SCOPES` (élargirait le jeton lecture).
6. Enveloppe dédiée Inès : **pas commencée** dans ce lot.

### Reconnexion OAuth ChatGPT (Léo) — mcp.execute

À faire **après** que Production `version.json` corresponde au SHA d’activation, et que `VOX_MCP_SCOPES=mcp.execute` soit en Production.

1. ChatGPT → **Settings** → **Connectors** (Apps / MCP).
2. Ouvrir **VoxAvatar Studio** → **Disconnect** / Remove. Ne pas seulement « Refresh » : le JWT actuel n’a pas `mcp.execute`.
3. Ajouter à nouveau le serveur MCP : `https://vox-avatar-studio.vercel.app/api/mcp` (Production uniquement, pas de Preview).
4. ChatGPT doit demander `mcp.read mcp.write mcp.execute` (métadonnées `scopes_supported`).
5. Page `https://vox-avatar-studio.vercel.app/oauth/autoriser` : **Droits demandés** doit lister `mcp.read, mcp.write, mcp.execute` et la mention des générations payantes. Compte Firebase habilité uniquement.
6. Accepter. Refuser si execute n’apparaît pas.
7. Redécouvrir les outils (`tools/list`) : **33**. Les 6 nouveaux : `generate_script`, `adjust_script`, `generate_voice`, `generate_avatar_video`, `generate_inserts`, `start_export`. Absent : `cancel_job`.
8. Sans reconnexion, l’ancien grant reste à **27** outils (scopes figés, voulu).
9. Ne pas lancer Inès. Ne pas appeler les outils execute sans enveloppe Dépenses. Aucune génération payante de recette ici.

Couverture production (Inès / Chris / extrait téléphonique / montage) :

- Payant : script, voix Chris, avatar, inserts, export = execute.
- Montage multi-séquences : `update_timeline` / `add_clip` / `move_clip` (`mcp.write`, déjà là).
- Médias démo : `import_media_from_url` (`mcp.write`, lot de finition, 0 USD) — voir §5 bis. Studio PUT signé reste pour les gros fichiers.

---

## 4. Tests (fournisseurs simulés, 0 USD réel)

Scénarios : budget valide ; sans enveloppe ; insuffisant ; suspendu ; concurrence solde ; replay `clientOperationId` ; webhook `hold_closed` ; échec avant/après submit ; uncertain conservé ; dépassement overdrawn ; isolation `ownerUid` (getProject) ; execute sans permission ; 27 outils non régressés ; ledger `holdId` ; `expensesClearedAt`.

Commandes : `npm test` ; `npm run lint` ; `npm run typecheck` ; `npm run check:secrets` ; `npm run build`.

---

## 5. Recette financière réelle — voix courte (après accord Christian)

Pas Inès. Pas MCP execute. Studio uniquement. SHA Production actuel `5b93016`. Retour arrière : `cde7d40`.

1. Projet **test** montage ou short, script de **quelques mots** (coût voix ≈ 0,08 USD / 1 000 car.).
2. Enveloppe déjà autorisée (ex. 18 USD, 0 consommé). Vérifier `/depenses` avant.
3. Christian clique **Générer la voix**. Attendu : hold `generate_voice`, appel ElevenLabs, settle, ligne ledger, KPI dépensé, disponible diminué. Médias conservés.
4. Si 409 `unauthorized` / `insufficient` / `suspended` : **aucun** appel fournisseur (déjà vrai côté serveur). Corriger l’enveloppe, ne pas insister.
5. Arrêter au premier écart. Pas de seconde génération, pas d’avatar, pas d’insert.

## 5 bis. `import_media_from_url` (architecture, non implémenté)

Outil **générique** `mcp.write` (pas execute, 0 USD). Le serveur Vox télécharge. ChatGPT ne transite pas le binaire. **Hors chemin critique de l’activation execute.**

### Réemploi

Même pipeline que Studio : sniff `detectImportType` / `maxBytesForKind` / `createMontageImport` (ou son cœur extraite) ; Storage `projects/{id}/imports/` ; `list_media` category `import` ; `add_clip` audio | image | video. PUT signé navigateur **conservé** pour les fichiers trop gros.

### Contrat

| | |
|---|---|
| Params | `projectId`, `url`, `clientOperationId` (`expectedUpdatedAt` seulement si on pose aussi un clip) |
| Kinds | audio (`mpeg`/`mp4`/`wav`), image (png/jpeg/webp), vidéo (mp4/webm) |
| Projet | montage du `VOX_MCP_UID` (404 opaque sinon) |
| Idempotence | `withIdempotency` (uid + outil + URL + projectId) |
| Réponse | `{ importId, kind, fileName, contentType, sizeBytes, durationSeconds? }` prêt pour `add_clip` |

Exemple : `https://javachrist.fr/audio/calls/plombier/01.mp3` (57 MP3, six démos, dépôt `JavaChrist/JavaChrist-Site`).

### SSRF

HTTPS seulement. Pas d’IP littérale. Allowlist d’hôtes en **code** (premier : `javachrist.fr`, `www.javachrist.fr`) — pas de variable nouvelle. DNS résolu, refus RFC1918 / loopback / link-local / `169.254.169.254`. Redirections : au plus 2, cible encore allowlistée. `HEAD` puis `GET` borné. User-Agent Vox. Timeout court.

### Limites Vercel (MCP `maxDuration` = 60 s, corps requête 4,5 Mo)

L’URL tient dans le corps. Le fichier **sortant** n’a pas cette limite, mais mémoire + 60 s oui. MP3 démo : OK. Vidéo 100 Mo Studio : **hors** cet outil.

Plafond MCP proposé : **20 Mo** (audio actuel), flux vers Storage **sans** `arrayBuffer` intégral, abort si `Content-Length` trop grand ou octets dépassés. Au-delà : rester sur PUT Studio.

### Hors scope de l’outil

`mcp.execute`, hold budgétaire, GitHub raw sans allowlist, Git LFS, YouTube, upload JSON base64, 01E.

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

LOT 01E. `cancel_job`. Preview. Variable nouvelle. Secret. Appel payant de test. Production sans validation. `import_demo_audio` + PUT signé (écarté).
