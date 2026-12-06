# VoxAvatar Studio — état et reprise

Dernière mise à jour : 6 décembre 2026, LOT 00A. Aucun commit de ce lot tant que Christian et Léo n’ont pas validé.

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
| 00A | Codé, non commité, en attente de validation | Types, lecture rétrocompatible, règles pures, tests. |
| 00B | Pas commencé | API dossiers. |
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

## Prochaine étape

Attendre Christian et Léo. Ne pas démarrer le LOT 00B avant leur validation. Le 00B branchera les plans de `organization.ts` sur une transaction Admin, avec le contrôle `ownerUid`.
