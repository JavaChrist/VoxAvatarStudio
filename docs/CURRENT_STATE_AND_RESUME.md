# VoxAvatar Studio — état et reprise

Dernière mise à jour : 6 décembre 2026, fin du LOT 00F. Commits : 00A `236cf1d`, 00B `64ca0dd`, 00C `7d48287`, 00D `24e098f`, 00E `5f8c348`. Le LOT 00F est commité dans ce lot. Aucun push. Le développement s’arrête ici.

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
| 00F | Commit local de ce lot, non poussé | Glisser-déposer natif, sans dépendance nouvelle. Menus conservés. |
| 00E | Pas commencé | Favoris, archivage, restauration. |
| 00F | Pas commencé | Glisser-déposer. |
| CHRIS 01 | Audit seulement | Avatar web plein pied. Hors de ce chantier. |

## LOT 00A — ce qui est en place

- `Project` expose `folderId`, `favorite` et `archivedAt`. `toProject` les remplit avec `readPlacement`. Firestore n’est pas réécrit.
- `createProject` n’écrit aucun de ces champs. La réponse API les ajoute à la lecture (`null`, `false`, `null`).
- `src/features/projects/organization.ts` porte les types `Folder` et `ProjectPlacement`, la profondeur, les noms, les cycles, le plan de suppression et le plan d’archivage. Aucune route ne les appelle encore.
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

Les 14 tests (`node --test`) exercent ces plans en mémoire. Ils ne lancent pas Firestore. La protection contre deux créations simultanées du même nom repose sur le rejeu des transactions Firestore quand la requête `ownerUid` change : ce rejeu n’a pas été exécuté ici.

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

## Arrêt

Les lots 00D, 00E et 00F sont livrés localement. Ne pas pousser, ne pas déployer, ne pas commencer le LOT 00G ni les lots Chris. Attendre Christian et Léo.

Vérifications reportées au LOT 00G : transactions Firestore réelles, concurrence entre déplacement, création et suppression, et passage visuel de l’interface sur ordinateur et mobile.
