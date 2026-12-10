/** Messages Studio pour les codes d'enveloppe. Aucun secret. */

export const SPEND_MESSAGES: Record<string, string> = {
  unauthorized: "Aucune enveloppe budgétaire active. Christian doit l'autoriser avant une génération payante.",
  insufficient: "Budget insuffisant : le solde disponible ne couvre pas cette opération (estimation + marge de réserve).",
  suspended: "Les dépenses de ce projet sont suspendues. Aucune génération payante n'est possible.",
  overdrawn: "L'enveloppe de ce projet est en dépassement. Aucune génération payante n'est possible.",
  exhausted: "L'enveloppe de ce projet est épuisée. Demande une hausse avant de relancer.",
  invalid_amount: "Le montant estimé de cette opération n'est pas exploitable.",
  in_progress: "Une opération payante est déjà en cours sur ce projet. Patiente, puis réessaie.",
  already_completed: "Cette opération est déjà soldée. Relance manuellement seulement si tu veux un nouvel appel, couvert par le budget.",
  billing_unknown:
    "Une opération précédente n'a pas de facture confirmée. La réserve n'est pas libérée. Pas de relance automatique.",
  hold_missing: "La réservation budgétaire est introuvable.",
  hold_closed: "Cette réservation est déjà clôturée.",
  ambiguous: "Le budget de ce projet est dans un état ambigu. Aucune génération payante n'est lancée.",
};

export function spendMessage(code: string, fallback: string) {
  return SPEND_MESSAGES[code] ?? fallback;
}
