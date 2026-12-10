import { mcpExecuteRegistrationAllowed } from "../scopes.ts";
import { MCP_SCOPE } from "../tools.ts";
import { mcpResourceUrl } from "./config.ts";

export function supportedOAuthScopes(): string[] {
  return mcpExecuteRegistrationAllowed()
    ? [MCP_SCOPE.read, MCP_SCOPE.write, MCP_SCOPE.execute]
    : [MCP_SCOPE.read, MCP_SCOPE.write];
}

export function authorizationMetadata(origin: string): Record<string, unknown> {
  return {
    issuer: origin,
    authorization_endpoint: `${origin}/oauth/autoriser`,
    token_endpoint: `${origin}/api/oauth/token`,
    registration_endpoint: `${origin}/api/oauth/register`,
    revocation_endpoint: `${origin}/api/oauth/revoke`,
    response_types_supported: ["code"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    code_challenge_methods_supported: ["S256"],
    token_endpoint_auth_methods_supported: ["none", "client_secret_post"],
    scopes_supported: supportedOAuthScopes(),
    authorization_response_iss_parameter_supported: true,
    client_id_metadata_document_supported: true,
  };
}

export function protectedResourceMetadata(origin: string): Record<string, unknown> {
  return {
    resource: mcpResourceUrl(origin),
    authorization_servers: [origin],
    scopes_supported: supportedOAuthScopes(),
    bearer_methods_supported: ["header"],
    resource_documentation: `${origin}/`,
  };
}

export function oauthWwwAuthenticate(
  origin: string,
  extra: { error?: string; description?: string; scope?: string } = {},
): string {
  const metadataUrl = `${origin}/.well-known/oauth-protected-resource/api/mcp`;
  const scope = extra.scope ?? supportedOAuthScopes().join(" ");
  const parts = ["Bearer " + "resource_metadata=\"" + metadataUrl + "\"", "scope=\"" + scope + "\""];
  if (extra.error) parts.push("error=\"" + extra.error + "\"");
  if (extra.description) parts.push("error_description=\"" + extra.description + "\"");
  return parts.join(", ");
}

export function jsonHeaders(extra: Record<string, string> = {}): Headers {
  return new Headers({
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "access-control-allow-origin": "*",
    ...extra,
  });
}
