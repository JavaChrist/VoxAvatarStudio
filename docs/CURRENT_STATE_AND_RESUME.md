# VoxAvatar Studio — état et reprise

Dernière mise à jour : 10 décembre 2026. Développement **sur `main` uniquement**. LOT MCP 01D.1 **clôturé**. LOT MCP 01D.2 : execute **activé** ; OAuth ChatGPT : case consentement execute (pas d’élargissement auto). Inès **non lancée**. Aucun 01E. Retour arrière OAuth execute : `e02ada5`.

## Améliorations du 26 décembre 2026 (en attente de validation Christian)

Branche `claude/project-thread-budzqw`, pull request en brouillon. Rien n'est en Production. Retour arrière : `9392983`.

- **Budget** : un verrou laissé par une opération terminée, disparue ou oubliée ne bloque plus le projet. Délai avant reprise : 15 min, 3 h pour une vidéo avatar. Une réserve oubliée devient `billing_unknown`, elle n'est jamais rendue d'office. Un clip donné pour perdu puis livré est imputé à son coût réel. Une demande de budget ne se décide qu'une fois.
- **Sous-titres** : `GET /api/projects/[id]/subtitles?format=srt|vtt`, tirés de l'alignement de la voix, sans appel fournisseur.
- **Dupliquer** : `POST /api/projects/[id]/duplicate` copie le script et les réglages, sans média, budget ni tokens déjà payés. Les montages sont refusés.
- **Interface** : en-tête et liste utilisables à 390 px, pages d'erreur et introuvable, alerte avant de quitter un script non enregistré.
- **Studio, 1. Importer** : la catégorie Avatars affiche une carte par projet (vignette, titre, personnage, durée, date) et un bouton par format, 8 projets à la fois, archivés repliés. La recherche ignore les accents.
- **Studio, 3. Propriétés** : position, durée, extrait, X/Y et rognage se tapent librement (`NumberField`). La valeur s'applique à Entrée, Tab ou au clic ailleurs. Un début d'extrait placé après la fin décale l'extrait.
- **Contrôles** : `.github/workflows/check.yml` à chaque pull request et sur `main`. `npm test` trouve seul les fichiers `src/**/*.test.ts`. En-têtes `nosniff`, `Referrer-Policy` et interdiction d'affichage en cadre sur tout le site.

## Décisions retenues (LOT 00, validées par Léo, en attente de Christian)

- Collection Firestore `folders` : `ownerUid`, `name`, `parentId`, `createdAt`, `updatedAt`.
- Profondeur maximale : 8. La racine compte pour 1.
- Champs optionnels sur `projects` : `folderId`, `favorite`, `archivedAt`.
- Aucune migration. Un document sans ces champs est non classé, non favori, actif.
- Supprimer un dossier rattache ses projets directs et ses sous-dossiers à son parent (`null` s’il était à la racine). Aucun projet ni média n’est effacé.
- L’archivage conserve `folderId`.
- Les compteurs comptent les projets directs non archivés.
- Interdits : cycles, et deux noms équivalents sous le même parent (casse, accents et espaces ignorés).
- Chaque écriture vérifie le propriétaire côté serveur. Un plan qui touche plusieurs documents s’applique en une transaction.
- Compléments prévus plus tard, pas dans 00A : projet créé dans le dossier ouvert, fil d’Ariane, dossiers dépliés mémorisés, tri et affichage mémorisés, recherche insensible à la casse et aux accents, déplacement vers Non classés, interface responsive. Aucun dossier métier codé en dur.

## Lots

| Lot | Statut | Contenu |
|---|---|---|
| 00 | Audit validé par Léo | Classement des projets. Pas de code. |
| 00A | Commit local `236cf1d`, non poussé | Types, lecture rétrocompatible, règles pures, tests. |
| 00B | Commit local `64ca0dd`, non poussé | API dossiers. Transactions Firestore reportées au LOT 00G. |
| 00C | Commit local `7d48287`, non poussé | Déplacement de projets. Tests unitaires. Firestore réel au 00G. |
| 00D | Commit local `24e098f`, non poussé | Interface. Pas de vérification visuelle : Firebase Production. |
| 00E | Commit local `5f8c348`, non poussé | Favoris et archives. Tests unitaires. |
| 00F | Commit local `960e2a3`, non poussé | Glisser-déposer natif, sans dépendance nouvelle. Menus conservés. |
| 00G | Inclus dans le commit 00H, non poussé | Verrou de nom et émulateur. |
| 00H | Commit local, non poussé | Cycle de vie des verrous, recette d’interface simulée, préparation production. |
| CHRIS 01 | Audit seulement | Avatar web plein pied. Hors de ce chantier. |

## LOT 00A — ce qui est en place

- `Project` expose `folderId`, `favorite` et `archivedAt`. `toProject` les remplit avec `readPlacement`. Firestore n’est pas réécrit.
- À la fin du 00A, `createProject` n’écrivait pas ces champs. Depuis le 00C, un `folderId` n’est écrit que s’il est envoyé et qu’il appartient au compte. Sans ce champ, le document reste comme avant.
- `src/features/projects/organization.ts` porte les types `Folder` et `ProjectPlacement`, la profondeur, les noms, les cycles, le plan de suppression et le plan d’archivage. Les routes des lots 00B à 00F appellent ces plans.
- Tests : `node --test` sur `organization.test.ts`, sans dépendance ajoutée. Node 24.17 du dépôt.

### Contrôles du 6 décembre 2026

- Tests : 6 passés, 0 échec.
- `npm run lint` : OK.
- `npm run typecheck` : OK.
- `npm run check:secrets` : OK.
- `npm run build` : OK (Next.js 16.4.6).

Aucune migration, aucun écriture Firestore, aucun changement de chemin Storage, aucun appel fal ou ElevenLabs, aucun déploiement.

## LOT 00B — dossiers

Routes authentifiées :

- `GET /api/folders` et `POST /api/folders` (racine ou sous-dossier)
- `PATCH /api/folders/[id]` (renommer, déplacer, y compris vers la racine avec `parentId: null`)
- `DELETE /api/folders/[id]`

`src/server/folders.ts` applique `planFolderCreate`, `planFolderUpdate` et `planFolderDelete` dans une transaction Admin. La suppression ne contient qu’un `delete` du dossier et des `update` de `parentId` ou `folderId`. Les projets archivés sont inclus dans la requête `folderId`. Aucun accès Storage.

Un dossier d’un autre compte répond `404`, comme un dossier absent. Conflit de nom et dépassement de 500 écritures : `409`, sans écriture. Cycle, profondeur, parent absent : `422`.

Les 14 tests (`node --test`) exercent ces plans en mémoire. Ils ne lancent pas Firestore. Le LOT 00G a remplacé la simple requête par un document de verrou, puis a exécuté les créations simultanées sur l’émulateur.

### Contrôles du LOT 00B

- Tests : 14 passés, 0 échec. Aucun test d’intégration Firestore.
- Lint, TypeScript, secrets, build Next.js 16.4.6 : OK.
- Aucune écriture en production, aucune migration, aucun push.

## LOT 00C — classement des projets

`POST /api/projects/move` avec `projectIds` et `folderId` (`null` pour Non classés). La transaction relit chaque projet et le dossier cible, puis n’écrit que `folderId` et `updatedAt`. Une sélection vide, un projet ou un dossier illisible, ou plus de 500 écritures refuse tout le lot.

`POST /api/projects` accepte un `folderId` optionnel. Sans ce champ, ou avec `null`, le document créé n’a pas de `folderId`, comme avant. L’API machine qui n’envoie pas ce champ reste inchangée.

Les 19 tests sont unitaires. Aucune transaction Firestore n’a été exécutée. La recette Firestore et la concurrence sont prévues au LOT 00G. Le code s’appuie sur le rejeu Firestore : le déplacement lit le document du dossier cible, donc une suppression simultanée de ce dossier entre en conflit avec la transaction et ne peut pas laisser les projets dans un dossier disparu sans relecture.

### Contrôles du LOT 00C

- Tests : 19 passés, 0 échec. Pas de test d’intégration Firestore.
- Lint, TypeScript, secrets, build Next.js 16.4.6 : OK.

## Studio Avatar Web — décision de fond

Trois modes, sans implémentation dans ce lot :

1. Transparent.
2. Couleur unie, sélecteur HEX, noir par défaut.
3. Décor issu de la bibliothèque de fonds.

Le noir n’est pas une option distincte de la couleur unie.

## LOT 00D — interface

La page Projets charge `listProjectCards` (sans script, voix, avatar ni rendu). `GET /api/projects` reste inchangé. Rail, vues système, recherche, filtres, tri, liste et grille, sélection, déplacement, dossiers et création dans le dossier ouvert. Préférences et dossiers dépliés dans le navigateur. Favoris affichés s’ils existent déjà ; les actions favori et archive arrivent au LOT 00E. Pas de glisser-déposer (LOT 00F).

Contrôles : 24 tests unitaires, lint, TypeScript, secrets, build OK. Aucune vérification visuelle dans le navigateur, pour ne pas écrire dans Firebase Production. Aucun test d’intégration Firestore.

## LOT 00E — favoris et archives

`POST /api/projects/flags` avec `favorite` ou `archived`. La transaction ne touche ni `folderId`, ni les médias, ni la génération. 27 tests unitaires. Lint, TypeScript, secrets, build OK. Aucune transaction Firestore exécutée.

## LOT 00F — glisser-déposer

Déplacement natif HTML d’un projet, d’une sélection, ou d’un dossier. Les destinations interdites ne reçoivent pas le dépôt. Si l’API refuse, la liste n’a pas été modifiée localement : elle reste celle du serveur. Les menus et modales restent utilisables au clavier et au toucher. Aucune dépendance ajoutée.

`folderDropAllowed` est couvert par un test unitaire. Le geste lui-même n’a pas été rejoué dans un navigateur, pour ne pas écrire dans Firebase Production.

## LOT 00G — recette

La lecture seule d’une requête dans la transaction ne sérialise pas deux créations de documents neufs. `createFolder`, le renommage et le déplacement prennent donc un document déterministe dans `folderNameLocks` (empreinte du compte, du parent et du nom normalisé) avant d’écrire. Les deux transactions touchent le même chemin ; Firestore rejoue la perdante, qui voit le verrou.

L’émulateur local (`127.0.0.1:8080`, projet `demo-voxavatar`) a exécuté 9 scénarios : créations simultanées, renommages, cycle, création pendant une suppression, déplacement pendant la suppression de la cible, suppression avec archive et sous-dossier, projet d’un autre compte, lecture croisée, et dépassement de 500 écritures. Aucun projet orphelin, aucune écriture partielle. `FIRESTORE_EMULATOR_HOST` hors boucle locale, ou un identifiant qui ne commence pas par `demo-`, fait échouer `adminApp` avant toute connexion. Les fichiers d’environnement de production n’ont pas été modifiés.

Les 28 tests unitaires des lots précédents restent verts. Ils ne lancent pas Firestore.

Passage visuel sur données fictives, page temporaire retirée ensuite : rail, arbre, fil d’Ariane, recherche, archives, liste, panneau mobile. Le glisser-déposer et les confirmations qui appellent l’API n’ont pas été soumis, pour ne pas écrire en production. Un correctif mémorise vraiment l’ouverture des dossiers : le snapshot des préférences est stable entre deux lectures.

## Décisions

Validées par Léo et réalisées : modèle de dossiers, API, interface, favoris, archives, glisser-déposer, verrou de nom, émulateur. Les trois modes de fond du futur Studio Avatar Web restent décidés sans implémentation : transparent, couleur unie (noir par défaut), décor. En attente de Christian : validation du lot et toute mise en production.

## LOT 00H — recette complémentaire

L’émulateur `demo-voxavatar` couvre en plus le cycle de vie des verrous : libération au renommage, libération au déplacement, suppression du verrou, remontée des verrous des sous-dossiers, recréation du même nom, absence de verrou orphelin, et prise en compte des écritures de verrous dans la limite de 500. 13 tests d’intégration, 0 échec.

L’interface a été parcourue dans le navigateur avec une API simulée et des données fictives : création, sous-dossier, renommage, déplacement de dossier, déplacement groupé, glisser-déposer d’un projet et d’un dossier, favori, archivage, restauration, suppression, erreur 409 en modale, panneau mobile. Cette page temporaire a été retirée. Aucun contournement d’authentification ne reste. Ces parcours ne sont pas des tests de bout en bout : seul l’émulateur a écrit dans Firestore, et uniquement en local.

## Production

Déployé le 6 décembre 2026 : commit `881d71c`, déploiement `dpl_4p25sQ7LAFiewFPmuzvvrCJzAp3x`, statut Ready. Alias `https://vox-avatar-studio.vercel.app`. `/version.json` renvoie ce commit. Sans session, `/` renvoie vers `/connexion` (307), la page de connexion répond 200, et `/api/projects` comme `/api/folders` répondent 401. Aucune migration. Aucune variable d’environnement changée.

Retour arrière : redéployer `dpl_9zCe6attwS8bNoTbeCBWdSBXSwSD` (`a367e5f`). Ne pas utiliser `960e2a3`. Les dossiers créés après ce déploiement restent en base. Les documents `folderNameLocks` déjà écrits ne classent aucun projet.

## LOT 00I — correctifs après recette

Le menu « Déplacer » appelait le déplacement tout de suite, avec Non classés comme destination par défaut. Un projet déjà non classé ne changeait pas. Depuis un dossier, le rafraîchissement qui suivait réinitialisait la vue. La destination se choisit maintenant dans une modale. La vue, la recherche et le filtre restent dans la session. Le glisser-déposer et la barre de sélection groupée sont inchangés.

La grille sépare la miniature des informations et ne force plus l’agrandissement. Les fichiers pleine définition sont dans `characters/` et ne sont pas publiés : les cartes continuent d’utiliser la miniature déjà servie. Le statut est en texte clair sur fond noir.

La vue Projets ne montre que les projets non classés. « Tous les projets » retrouve les projets actifs, classés ou non. La recherche globale les retrouve aussi. Le compteur d’un dossier additionne ses projets actifs et ceux de ses descendants, sans compter les archives. Il se met à jour dès le déplacement, l’archivage ou la restauration.

## LOT 00J — suppression depuis le gestionnaire

Christian a validé le LOT 00I en production. La suppression définitive est disponible dans le menu trois points et sur la sélection, en liste et en grille, y compris dans un dossier, les favoris et les archives. La modale nomme le projet ou le nombre, et prévient que les médias partent avec. Le dossier et les ressources de bibliothèque restent. L'archivage et la restauration restent disponibles.

Chaque projet est revérifié : propriétaire, puis absence de génération ou de rendu. Les fichiers Storage sont effacés avant la fiche Firestore. Ce n'est pas une seule opération. Un échec sur un projet d'un groupe n'annule pas ceux déjà supprimés et ne poursuit pas en silence : la modale indique ce qui reste. Les compteurs suivent la liste locale. La vue ouverte ne change pas.

Contrôles locaux sur l'émulateur `demo-voxavatar` : le projet d'un autre compte, un projet avec vidéo en cours, le dossier et une signature restent. Si l'effacement des fichiers échoue, la fiche reste et le projet suivant est quand même traité. Aucun projet réel n'a été supprimé. Pas de push.

## LOT CHRIS 02 — fonds et export transparent

La section Montage propose trois modes. Décor : bibliothèque actuelle, ou le dégradé si aucune image n'est choisie. Couleur unie : sélecteur et code HEX, noir `#000000` par défaut, le reste du montage Remotion est inchangé. Transparent : le détourage FFmpeg existant produit `avatar.webm`, puis la voix est mixée sans Remotion. Export WebM VP9 avec alpha, durée de la voix, sans décor, titre, sous-titres, signature, zoom ni recadrage. Lecture et téléchargement passent par les liens signés déjà en place. Un rendu sans le champ `backdrop` reste un MP4 au chemin `projects/{id}/render-9x16.mp4`, type `video/mp4`. L'export transparent est enregistré à part, dans `transparentRenders`, fichier `projects/{id}/render-9x16.webm`, type `video/webm`. Il ne remplace pas le montage MP4 du même format.

Motion Control et le HEVC alpha pour Safari ne sont pas dans ce lot. Aucune génération Kling. Aucun appel payant. Aucune migration. Le gestionnaire de projets n'est pas modifié. Retour arrière immédiat avant ce lot : `dpl_4RqVDfiGjv4hzEhkh37pLfif2ot4` (`3bf600c`).

## LOT CHRIS 02B — titre et sous-titres indépendants

En mode Décor ou Couleur unie, le titre et les sous-titres se cochent séparément. Les quatre combinaisons sont possibles. Sans ces champs, un projet ancien garde les deux incrustations. Le choix est enregistré sur le projet et ne réécrit pas une vidéo déjà produite. Un nouveau montage réutilise la vidéo Kling et la voix déjà là.

Le mode Transparent reste Chris seul, sans incrustation. Le damier derrière le lecteur est uniquement du CSS.

Validé par Christian et Léo le 6 décembre 2026. Aucune génération payante. Retour arrière immédiat : `dpl_CNQTH5j6nmRP92avTjKTMnwm82VD` (`89f5fb5`).

## LOT CHRIS 02C — plusieurs rendus

Un nouveau montage réécrivait `projects/{id}/render-9x16.mp4` et remplaçait la fiche du format. Chaque nouveau rendu va dans `projects/{id}/renders/{renderId}.mp4` ou `.webm`. Les montages déjà produits gardent leur chemin. La liste du projet montre le fond, le HEX ou le nom du décor, MP4 ou WebM, la date, la durée et la taille. Lecture, téléchargement et suppression sont individuels. Supprimer un rendu n'efface pas l'avatar sur fond vert, la voix, ni les autres rendus. La vidéo Kling et la voix ne sont pas régénérées.

Validé par Léo, poussé par Christian le 6 décembre 2026. Production : `dpl_5mBcRzcVoU5FpdXYbtpihPkG1U6w` (`1b3aba9`). Aucune génération payante, aucune migration. Retour arrière immédiat : `57b7d90`.

## LOT CHRIS 04A — gestuelle Kling

Le paramètre `prompt` de Kling AI Avatar v2 Pro est optionnel (chaîne, défaut `"."`, aucune longueur maximale dans le schéma fal du 6 décembre 2026). S'il est vide, la requête fal ne l'envoie pas. Une instruction, préréglée ou écrite, est enregistrée sur le projet et sur la vidéo, puis envoyée avec des consignes de conservation de l'identité, du style 3D, de la tenue, du cadrage et du fond vert. Une référence assise n'est pas forcée en plein pied. Une vidéo déjà faite devient non actualisée si l'instruction change. Le champ saisi est limité à 2000 caractères, le prompt envoyé à 2500. Motion Control, la voix, le montage et le gestionnaire de projets ne changent pas. Aucune génération payante.

Changer l'instruction ne supprime aucun fichier : la vidéo Kling et les rendus restent lisibles, et sont seulement signalés comme non actualisés. Validé par Léo, poussé par Christian le 6 décembre 2026. Production : `dpl_CMuEgGjzDKdzfz4wU6jm3F7t8Gjb` (`1dffa61`). Aucune génération payante. Retour arrière immédiat : `89d9a45`.

## LOT CHRIS 04B — montage bloqué

Après une vidéo réussie, le panneau Vidéo se mettait à jour tout seul. Personnage et Montage gardaient l'état du chargement de la page, parce que la page n'était relue que si le statut du projet changeait. Un projet déjà « Vidéo prête » restait donc sur « génération en cours », et le montage sans rendu déjà produit cachait ses réglages. L'instruction enregistrée est le texte saisi, pas le prompt allongé des contraintes : ce n'était pas la cause. La page est maintenant relue dès qu'une vidéo passe à terminée. Aucune génération payante.

Validé par Christian et Léo le 7 décembre 2026. Production : `dpl_BgraVbsdpBp1gF9vgRgyWeHEf63x` (`d68b552`). Aucune génération payante. Retour arrière immédiat : `3633ada`.

## LOT 01D — éditeur Studio multi-pistes

Validé par Christian le 9 décembre 2026, avec réserve fonctionnelle sur les sous-titres (aucun média réel avec sous-titres n’a permis un test). Clôturé. PR #4 fusionnée (`f0203dc`). Production Ready : `dpl_7VK6gV6kH6ARZS3q3SMLyDYG1sWV`, alias `https://vox-avatar-studio.vercel.app`. `/version.json` : `f0203dc0da9c5930d68ed1e856689a66a560ceb8`. Dernier commit de la branche avant fusion : `5ce632d`.

Livré :

- Timeline v2 à pistes indépendantes, espaces Création / Studio, import direct.
- Lecture synchronisée, tête de lecture à 00:00 en fin de montage sans relance automatique.
- Disposition 20 % / 60 % / 20 % mémorisée dans `localStorage` (`montage.studioLayout.v1`), indépendante de la sauvegarde du montage.
- Volume réglable par glisser sans refetch des médias.
- QR de signature d’origine, durées réelles des clips, défilement de page.
- Harnais `/dev-montage` : local uniquement ; inaccessible en Production (proxy vers `/connexion` sans session ; `notFound()` si `VERCEL` ou production).

Contrôles avant fusion : 128 tests unitaires, lint, TypeScript, `check:secrets`, build Next.js 16.4.6 OK. Preview Vercel Ready. Après fusion, sans session : `/` → `/connexion` (307), `/connexion` 200, `/api/projects` et `/api/folders` 401, `/dev-montage` → `/connexion` (307). Aucune génération Kling ni ElevenLabs.

Les sous-titres du Studio (masquer / afficher des répliques posées) ne sont pas entièrement validés. À retester dès qu’un média avec sous-titres est disponible.

Aucune migration. Aucun connecteur MCP dans ce lot. Retour arrière immédiat : redéployer `6aaba7fe9d4a8ace10ea615c3486d99d80e821d0` (PR #3).

## LOT MCP 01A — cadrage (clôturé)

Validé par Christian le 9 décembre 2026. Aucune implémentation dans ce lot. Feuille de route :

| Lot | Périmètre |
|---|---|
| 01B.1 | Infra `/api/mcp`, jeton MCP dédié, lecture (`mcp.read`) |
| 01B.2 | Écriture sans dépense (`mcp.write`) |
| 01C | OAuth + ChatGPT lecture et écriture |
| 01D.1 | Enveloppe budgétaire native (clôturé 10 déc. 2026) |
| 01D.2 | Générations et exports contrôlés (`mcp.execute`) |
| 01E | Multi-assistants et recette finale |

Arbitrages conservés : MCP Next stateless, jeton MCP ≠ `VOX_API_TOKEN`, enveloppe USD, grantor Christian, marge prévisionnelle 20 %, `cancel_job` exclu, tarifs à confirmer avant execute, sous-titres en réserve.

## LOT MCP 01B.1 — lecture (clôturé)

Validé par Christian (recette Preview) et Léo (avis favorable) le 9 décembre 2026. Fusionné : PR #5, commit `2593387246a1b1fb7ff9f23be0fb1811f1f1e068`. Production `vox-avatar-studio.vercel.app` : `version.json` = ce commit (`dpl_DxinWcuNrw2EqszN8Bax9Yk5aYSX`).

Route `/api/mcp`, Streamable HTTP stateless, scope `mcp.read` uniquement. Neuf outils : `list_projects`, `get_project`, `list_folders`, `list_media`, `get_timeline`, `list_exports`, `get_generation_status`, `get_project_capabilities`, `list_outfits`.

Protocole négocié : `2025-03-26` (client 2025-03-26) ; `2025-11-25` si le client propose `2026-07-28`. Serveur `vox-avatar-studio` 0.1.0.

Jeton MCP Production dédié, distinct du REST et de la Preview. `VOX_MCP_ASSISTANT_ID=grok-cursor`. Pas de bypass Vercel sur Production. Révocation Preview vérifiée (`VOX_MCP_REVOKED=1` → 401, retrait → initialize 200). `list_media.projectId` = contexte de bibliothèque, pas un filtre. `.npmrc` `legacy-peer-deps=true` : conflit peers OTel de `mcp-handler` vs `firebase-admin`. Isolation : lectures bornées à `VOX_MCP_UID` ; jeton MCP refusé sur REST et jeton REST refusé sur `/api/mcp`.

Contrôles : 147 tests, lint, TypeScript, `check:secrets`, build Next.js 16.4.6. Recette Production : initialize 200, 9 outils, `list_projects` / `get_project` OK, sans auth 401, séparation REST/MCP 401, `/` et `/dev-montage` → `/connexion`, `/connexion` 200, pas d’OAuth, pas de dépense fournisseur.

Procédure : `docs/MCP_01B1.md`. Cursor Production : `docs/mcp-cursor.example.json` (recharger le connecteur après changement d’URL/jeton).

Retour arrière : redéployer `28872b8cf766204c296c24b572880bf0b8934321` (état 01D).

## LOT MCP 01B.2 — écriture (clôturé)

Validé pour fusion par Léo puis clôturé le 9 décembre 2026 après restauration des secrets Production. Fusionné : PR [#6](https://github.com/JavaChrist/VoxAvatarStudio/pull/6), commit `288553c1317042a134a5bfb95b65d684047f0b94`. Production `vox-avatar-studio.vercel.app` : `version.json` = ce commit (`dpl_CJQE6NRovEMdkovkwuexJB369Vto`).

Douze outils d’écriture sans dépense, jeton `VOX_MCP_WRITE_TOKEN` distinct (21 outils). Jeton principal `VOX_MCP_TOKEN` sans `VOX_MCP_SCOPES` write (9 outils). Idempotence atomique, `expectedUpdatedAt` obligatoire côté MCP. Menu Importer : plus de « Tous », défaut « Importés ».

Variables Production présentes : `VOX_MCP_TOKEN`, `VOX_MCP_WRITE_TOKEN`, `VOX_MCP_UID`, `VOX_MCP_ASSISTANT_ID`. Pas de `VOX_MCP_SCOPES`. Séparation vérifiée par empreintes : lecture Cursor historique ≠ write Preview/Production ≠ REST. Le jeton write Preview est accepté en Production (21 outils). L’ancien Bearer lecture Cursor Production est refusé (401) : le remplacer par `VOX_MCP_TOKEN` du coffre, sans le coller dans le chat, puis recharger le connecteur.

Recette Production write : `create_project` / `create_folder` idempotents (`560133e6652c19e49006bc5f9783582e8c4ab9d3`, `5a92fbd41a9781dd567de0abddbefa082c8aa2c9`), `conflict` sur version périmée, script / apparence / timeline / clips titre / archive. GET `/api/mcp` 405. Jeton MCP refusé sur REST (401). Sans session : `/` et `/dev-montage` → `/connexion`, `/connexion` 200. Aucune génération payante.

Projets de recette archivés (pas de suppression) : `UoMvB4FfFoYQ9NSWikz5`, `XUrigTUkgkYBcpVnh18A`, `uYkBKXW1Xoc5NlezOsxh`, `4b850ca3dc2e95d35cc9e593aef72c4a7d67a5dd`, `560133e6652c19e49006bc5f9783582e8c4ab9d3`. Dossiers `MCP-01B2-*` conservés (pas d’outil de suppression).

REST historique sans `expectedUpdatedAt` : risque résiduel dans `docs/MCP_01B2.md`. Cursor write Production : `docs/mcp-cursor-production-write.example.json`. Retour arrière : redéployer `2593387246a1b1fb7ff9f23be0fb1811f1f1e068` (01B.1).

## LOT MCP 01C — OAuth ChatGPT (recette ChatGPT OK, clôture en préparation)

Fusionné : PR [#8](https://github.com/JavaChrist/VoxAvatarStudio/pull/8), `main` `f679bab`. Production `version.json` aligné. Variables Production : les quatre MCP 01B plus `VOX_MCP_OAUTH_SECRET` (coffre distinct de la Preview) et `VOX_MCP_PUBLIC_ORIGIN=https://vox-avatar-studio.vercel.app`.

Recette ChatGPT Pro (Léo, 9 déc. 2026) : 21 outils ; 36 projets non archivés ; montage `MCP-01C-RECETTE-LEO` (`5ec6a7d130c589c875a2bc8959211991f830c589`) créé, notes, archivé. Pas de dépense fournisseur.

`update_project(notes + showTitle=false)` renvoyait `invalid_input` (les deux drapeaux étaient exigés ensemble). Notes seules OK. Correctif sur `main`.

Cursor Production rétabli (`696cae1`) : Bearer existant, 21 outils. Variable en conflit : `VOX_MCP_TOKEN` (= `VOX_API_TOKEN` en Production). `VOX_MCP_WRITE_TOKEN` distinct, utilisé par Cursor. Journal diagnostique retiré. Conflit de config à régulariser (coffre, sans rotation). Retour arrière : `5b18b76`.

Procédure : `docs/MCP_01C.md`. Pas de WorkOS.

## LOT MCP 01D.1 — enveloppe (clôturé)

Validé fonctionnellement par Christian et Léo le 10 décembre 2026, puis clôturé après les correctifs UX en Production `3e28e98`. Recette ChatGPT : projet MCP 16 USD autorisés / 16 disponibles / 0 consommé / 6 mouvements. Recette Studio : finance uniquement sur `/depenses` ; augmenter / réduire = nouveau total ; historique paginé.

Moteur micros USD, 27 outils MCP, grantor = `VOX_MCP_UID`. Tarifs Studio mutualisés (`pricing.ts`). Tableau `/depenses` : suivi de production (pas comptabilité) ; Christian peut effacer les dépenses d'un projet encore ouvert (`expensesClearedAt`, sans recréditer l'enveloppe). Pas de raccordement des générations. Procédure : `docs/MCP_01D1.md`.

Retour arrière 01D.1 : redeploy Production `7b016d4` (état avant clôture docs). Production actuelle `cde7d40`.

## LOT MCP 01D.2 — raccord spend (étape A)

REST Studio : `runStudioPaid` avant chaque fournisseur. `mcp.execute` **enregistré** (6 outils, pas `cancel_job`). `VOX_MCP_SCOPES=mcp.execute` Production : lecture 13, write Cursor 33. OAuth ChatGPT : case consentement execute (défaut off) ; sans case 27, avec case 33. Anciens grants inchangés. Procédure : `docs/MCP_01D2.md`. Retour arrière OAuth execute : `e02ada5`. Inès / 01E : pas commencées.

## Suite

Recette réelle des sous-titres du Studio encore à faire. Motion Control n'est pas commencé. LOT 01E non commencé.

## LOT PERSONNAGES 04 — chaise et bureau

Demandé et validé par Christian le 25 décembre 2026 (« chaise + bureau »). Chris gagne une tenue debout
(`t-shirt-gris`, 19 tenues) et deux poses assises sur quatre tenues : chemise bleue, pull bordeaux, hoodie vert,
veste en jean (23 poses en tout). La pose `seated` change de sens : **assis sur une chaise** (`assis.png`, plein pied,
rien devant le personnage) ; la nouvelle pose `desk` est **assis au bureau** (`bureau.png`, décor complet). Le
changement de sens est sans risque : aucune tenue n'avait de pose assise depuis le LOT PERSONNAGES 02. Libellés du
panneau Personnage : Debout, Assis, Au bureau.

Deux cadrages dans `scripts/prepare_outfits.py`. La chaise passe par `FRAMES`, comme le debout : le corps entier tient
dans le cadre (9:16 entier, 4:5 à 0,85, 1:1 à 0,72). Le bureau a sa propre table `DESK` et sa fonction `at_desk()` :
le décor entier est dans la source, sol compris, et le faire tenir en entier laissait le présentateur minuscule. Le
cadre s'accroche donc à deux lignes, le haut de la tête (`head_top`) et le bord du plateau (`desk_below`) ; le plateau
déborde des deux côtés et le sol tombe sous le cadre. Le bord du plateau est trouvé sur la largeur de l'alpha
(`desk_edge()`) et non sur la couleur du bois : ces sources gardent une couleur sous leurs pixels transparents, et la
détection par couleur se trompait.

`body_boxes` n'est écrit que pour la pose debout, la seule cadrée en plein pied : un duo assis demandera sa propre
mesure, plutôt que de laisser `commonScale()` répondre sans avoir été vérifié. `--recompose` refait maintenant toutes
les poses, pas seulement le debout. Les 14 tenues déjà en place sont regénérées à l'identique, au pixel près.
Références à réenvoyer dans le bucket (`npm run upload:character`). Retour arrière : `109d239`.

Côté rendu, la pose devait suivre : `remotion/src/Short.tsx` ne connaissait que `standing` et `seated`, et
`remotion/scripts/render-job.mjs` refusait un job `desk`. Le cadrage écrit pour l'assis derrière un bureau
(`SEATED_LAYOUTS`, `SEATED_HEAD_TOP`) s'appelle maintenant `DESK_LAYOUTS` / `DESK_HEAD_TOP` et ne sert plus qu'à
`desk` ; la chaise reprend celui du debout, où le personnage rétrécit pendant les cartes, avec l'agrandissement du
plein pied en gros plan. Ses images de référence placent en effet le sommet de la tête au même endroit : 7,3 à
7,7 % de la hauteur, mesuré sur les 4 tenues et les 3 formats, contre 7,2 à 7,5 % debout et 18 à 41 % au bureau.
À retenir : le `npm run typecheck` du dossier `remotion/` n'est pas dans `npm run check` à la racine, il faut le
lancer à la main après un changement de pose ou de props.

## LOT PERSONNAGES 03 — échelle commune Chris / Inès

Prérequis du plan B (les deux personnages à l'écran en même temps), 25 décembre 2026. Chaque image de référence
cadre son personnage sur toute la hauteur du vert : mesurées, les 18 tenues font toutes 1728 px de corps en 9:16, donc
côte à côte Inès sortait 0,4 % **plus grande** que Chris. La différence est portée par un seul nombre par personnage,
`relative_height` (Chris 1,0 ; Inès 0,95), et non par les images : les baisser aurait laissé du vide en haut des vidéos
d'Inès seule. Le 0,95 vient des trois images de couple dessinées par Christian (0,949 / 0,953 / 0,973 avec talons).
`scripts/prepare_outfits.py` écrit ce nombre et la boîte du corps (`body_boxes`, `[x, y, largeur, hauteur]` par format)
dans chaque `tenues.json` ; `commonScale()` dans `src/features/projects/appearance.ts` en tire l'échelle de chacun et
de quoi aligner les pieds. Aucune image n'a changé, rien à réenvoyer dans le bucket. Un seul nombre par personnage :
les talons ne sont pas distingués tenue par tenue. Retour arrière : `3e379b9`.

## LOT PERSONNAGES 02 — Chris photoréaliste
Demandé et validé par Christian le 25 décembre 2026 (« tout remplacer »). À côté d'Inès, le Chris dessin animé 3D avait
de mauvaises proportions : les 19 tenues dessin animé sont supprimées et remplacées par 14 tenues photoréalistes
(`Personnage/Tenues/`, sources fournies par Christian). La tenue par défaut passe de `t-shirt-gris` à `polo-et-jean`
(dans `scripts/prepare_outfits.py`, lu par `DEFAULT_APPEARANCE`). Les projets déjà créés sur une tenue supprimée n'ont
plus de tenue valide : leur panneau Personnage est à refaire avant toute vidéo. **Plus aucune pose assise** : seules des
images debout ont été fournies ; le code et le script la gèrent toujours, il suffit d'un `assis.png`. Inès gagne la
tenue de Noël (4 tenues). Kling n'a jamais été essayé sur ces images photoréalistes. Retour arrière : `c7cbd2b`.

## LOT INÈS 01 — second personnage

Demandé et validé par Christian le 25 décembre 2026. Le panneau Personnage propose Chris ou Inès (trois tenues, debout), avant le script. La tenue enregistrée suffit à connaître le personnage : aucune migration, les anciens projets restent sur Chris. Chaque personnage a sa voix (`ELEVENLABS_VOICE_ID`, `ELEVENLABS_VOICE_ID_INES`) ; changer de personnage périme la voix et bloque la vidéo payante tant qu'elle n'est pas refaite. Les scripts vouvoient toujours le spectateur, pour les deux personnages. Consignes d'animation et style des images adaptés à Inès (rendu réaliste).

Aucune génération payante faite : premier essai Inès (script, voix, Kling, détourage) à valider. Retour arrière : `b5231c9`.
