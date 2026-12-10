/** Corps unique des POST d'enveloppe. Le serveur applique applyGrant. */

export const MANUAL_ENVELOPE_REASON = "Création manuelle d'enveloppe (Studio)";

export type GrantAction = "authorize" | "increase" | "reduce" | "suspend" | "resume";

export function grantRequestBody(input: {
  action: GrantAction;
  amountUsd: number | string;
  reason: string;
  requestId?: string;
}) {
  return {
    action: input.action,
    amountUsd: input.amountUsd,
    reason: input.reason,
    ...(input.requestId ? { requestId: input.requestId } : {}),
  };
}

export async function postProjectBudgetGrant(
  projectId: string,
  input: {
    action: GrantAction;
    amountUsd: number | string;
    reason: string;
    requestId?: string;
  },
) {
  return fetch(`/api/projects/${projectId}/budget`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(grantRequestBody(input)),
  });
}
