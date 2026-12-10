export const MCP_ASSISTANT_ID_RE = /^[A-Za-z0-9_-]{1,128}$/;

export type McpStaticDenyReason =
  | "missing_environment_variable"
  | "static_token_mismatch"
  | "secrets_conflict"
  | "revoked_token"
  | "invalid_assistant_id"
  | "identity_error";

/** Ordre identique à resolveMcpIdentity (288553c et e8a763d). Aucune valeur secrète. */
export function classifyStaticMcpAuth(input: {
  primaryConfigured: boolean;
  writeConfigured: boolean;
  matchesPrimary: boolean;
  matchesWrite: boolean;
  restConflictsPrimary: boolean;
  restConflictsWrite: boolean;
  revoked: boolean;
  uidConfigured: boolean;
  assistantId: string;
}): McpStaticDenyReason | "ok" {
  if (!input.primaryConfigured && !input.writeConfigured) return "missing_environment_variable";
  if (!input.matchesPrimary && !input.matchesWrite) return "static_token_mismatch";
  if (input.restConflictsPrimary || input.restConflictsWrite) return "secrets_conflict";
  if (input.revoked) return "revoked_token";
  if (!input.uidConfigured) return "missing_environment_variable";
  const assistantId = input.assistantId.trim() || "default";
  if (!MCP_ASSISTANT_ID_RE.test(assistantId)) return "invalid_assistant_id";
  return "ok";
}
