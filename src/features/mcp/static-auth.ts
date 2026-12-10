export const MCP_ASSISTANT_ID_RE = /^[A-Za-z0-9_-]{1,128}$/;

export type McpStaticDenyReason =
  | "missing_environment_variable"
  | "static_token_mismatch"
  | "secrets_conflict"
  | "ambiguous_scopes"
  | "revoked_token"
  | "invalid_assistant_id"
  | "identity_error";

export type McpStaticConflictEnv = "VOX_MCP_TOKEN" | "VOX_MCP_WRITE_TOKEN";

export type StaticMcpAuthInput = {
  primaryConfigured: boolean;
  writeConfigured: boolean;
  matchesPrimary: boolean;
  matchesWrite: boolean;
  restConflictsPrimary: boolean;
  restConflictsWrite: boolean;
  revoked: boolean;
  uidConfigured: boolean;
  assistantId: string;
};

export type StaticMcpAuthResult =
  | { outcome: "ok"; grant: "read" | "write"; conflictEnv: McpStaticConflictEnv[] }
  | { outcome: McpStaticDenyReason; conflictEnv: McpStaticConflictEnv[] };

export function restConflictEnvNames(input: {
  restConflictsPrimary: boolean;
  restConflictsWrite: boolean;
}): McpStaticConflictEnv[] {
  const names: McpStaticConflictEnv[] = [];
  if (input.restConflictsPrimary) names.push("VOX_MCP_TOKEN");
  if (input.restConflictsWrite) names.push("VOX_MCP_WRITE_TOKEN");
  return names;
}

/**
 * Conflit REST isolé au jeton présenté. Un TOKEN égal au REST
 * ne bloque pas un WRITE distinct, et inversement.
 * TOKEN === WRITE (les deux utilisables) : scopes ambigus, refus.
 */
export function decideStaticMcpAuth(input: StaticMcpAuthInput): StaticMcpAuthResult {
  const conflictEnv = restConflictEnvNames(input);
  if (!input.primaryConfigured && !input.writeConfigured) {
    return { outcome: "missing_environment_variable", conflictEnv };
  }
  if (!input.matchesPrimary && !input.matchesWrite) {
    return { outcome: "static_token_mismatch", conflictEnv };
  }
  const primaryUsable = input.matchesPrimary && !input.restConflictsPrimary;
  const writeUsable = input.matchesWrite && !input.restConflictsWrite;
  if (!primaryUsable && !writeUsable) {
    return { outcome: "secrets_conflict", conflictEnv };
  }
  if (primaryUsable && writeUsable) {
    return { outcome: "ambiguous_scopes", conflictEnv };
  }
  if (input.revoked) {
    return { outcome: "revoked_token", conflictEnv };
  }
  if (!input.uidConfigured) {
    return { outcome: "missing_environment_variable", conflictEnv };
  }
  const assistantId = input.assistantId.trim() || "default";
  if (!MCP_ASSISTANT_ID_RE.test(assistantId)) {
    return { outcome: "invalid_assistant_id", conflictEnv };
  }
  return { outcome: "ok", grant: writeUsable ? "write" : "read", conflictEnv };
}

export function classifyStaticMcpAuth(input: StaticMcpAuthInput): McpStaticDenyReason | "ok" {
  return decideStaticMcpAuth(input).outcome;
}
