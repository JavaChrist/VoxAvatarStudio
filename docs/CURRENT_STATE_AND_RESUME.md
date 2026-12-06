# VoxAvatar Studio — état et reprise

Dernière mise à jour : 6 décembre 2026, LOT 00B. Le LOT 00A est commité localement (`236cf1d`). Aucun push.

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
| 00B | Commit local, non poussé | API dossiers. Transactions Firestore non exécutées en test. |
| 00C | Pas commencé | Déplacement de projets. |
| 00D | Pas commencé | Interface : rail, vues, liste, grille, recherche. |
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

## Prochaine étape

Attendre Christian et Léo. Ne pas commiter le LOT 00B et ne pas démarrer le LOT 00C avant leur validation.
