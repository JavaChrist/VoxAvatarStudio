/** Messages Studio pour les refus d'enveloppe. Aucun secret. */

export const GRANT_ERROR_MESSAGES: Record<string, string> = {
  forbidden: "Ce compte n'est pas le grantor budgétaire. Seul le compte Firebase nommé dans VOX_MCP_UID peut autoriser ou modifier une enveloppe.",
  not_found: "Ce projet est introuvable pour ce compte.",
  invalid_input: "Le motif est obligatoire.",
  invalid_amount: "Le montant USD n'est pas lisible. Saisis un nombre (exemple : 4.404), sans le mot USD.",
  already_authorized: "L'enveloppe existe déjà : utilise une hausse, pas une première autorisation.",
  unauthorized: "Aucune enveloppe n'est encore autorisée. Utilise Autoriser (ou Accorder sur la demande) avant d'augmenter, réduire, suspendre ou reprendre.",
  reduce_below_committed: "Ce nouveau total passerait sous le consommé, les réserves et les montants incertains.",
  not_an_increase: "Le nouveau budget total doit être supérieur au budget actuellement autorisé. Saisis le total souhaité, pas un delta.",
  not_a_reduce: "Le nouveau budget total doit être inférieur au budget actuellement autorisé. Saisis le total souhaité, pas un delta.",
  request_not_found: "Cette demande n'existe plus.",
  request_not_pending: "Cette demande a déjà été traitée.",
  invalid_json: "La requête n'était pas un JSON valide.",
  server_error: "Le serveur n'a pas pu enregistrer l'action. Réessaie.",
};

export function grantErrorMessage(code: string) {
  return GRANT_ERROR_MESSAGES[code] ?? `Le serveur a refusé cette action (${code}).`;
}
