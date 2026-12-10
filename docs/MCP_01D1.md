# LOT MCP 01D.1 — Enveloppe budgétaire native

Production visée après push : SHA du commit de livraison. **Retour arrière : `78bd903`.**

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

| Opération | Source | Date | Fiabilité |
|---|---|---|---|
| Kling v2 Pro (fal) | `AVATAR_PRICE_PER_SECOND_USD` = 0,115 USD/s + queue 1,6 s (`video.ts`) ; page fal v2/pro | Constante 2026-11-23 ; queue 2026-11-22 | haute |
| ElevenLabs eleven_v4 | `VOICE_PRICE_PER_1K_USD` = 0,08 USD / 1 000 car. (`voice.ts`) ; elevenlabs.io/pricing/api | 9 déc. 2026 | haute |
| Nano Banana | 0,0398 USD/image, pages fal nano-banana et pricing | 9 déc. 2026 (cadrage 01A) | haute une fois figée ; **provisoire** si fal change |
| Claude Sonnet 5.5 | 2 USD / MTok in, 10 USD / MTok out, platform.claude.com | 9 déc. 2026 | **moyenne** ; sans tokens → **bloqué**, pas de devis inventé |
| GitHub Actions rendu | 0 USD dépôt public + runner standard | 9 déc. 2026 | haute sous ces conditions |
| Autre opération | — | — | **unknown** / bloquée |

## 01D.2 (non commencé)

Raccorder `reserveProjectHold` avant chaque génération / export.
