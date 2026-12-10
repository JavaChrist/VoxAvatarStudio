export const MCP_READ_SECURITY = [{ type: "oauth2", scopes: ["mcp.read"] }] as const;
export const MCP_WRITE_SECURITY = [{ type: "oauth2", scopes: ["mcp.read", "mcp.write"] }] as const;
export const MCP_EXECUTE_SECURITY = [{ type: "oauth2", scopes: ["mcp.read", "mcp.write", "mcp.execute"] }] as const;

export const MCP_READ_ANNOTATIONS = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
} as const;

export const MCP_WRITE_ANNOTATIONS = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: false,
  openWorldHint: false,
} as const;

export const MCP_WRITE_IDEMPOTENT_ANNOTATIONS = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
} as const;

export const MCP_EXECUTE_ANNOTATIONS = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
} as const;

export const MCP_CLIP_REMOVE_ANNOTATIONS = {
  readOnlyHint: false,
  destructiveHint: true,
  idempotentHint: true,
  openWorldHint: false,
} as const;
