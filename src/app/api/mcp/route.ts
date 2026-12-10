import { hasMcpExecute, hasMcpWrite } from "@/features/mcp/scopes";
import { authenticateMcpRequest, mcpRequestOriginAllowed, mcpUnauthorizedResponse } from "@/server/mcp-auth";
import { runWithMcpIdentity } from "@/server/mcp-context";
import { logMcpCall } from "@/server/mcp-log";
import { mcpExecuteHandler, mcpReadHandler, mcpWriteHandler } from "@/server/mcp-server";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

async function handle(request: Request): Promise<Response> {
  if (!mcpRequestOriginAllowed(request)) {
    return mcpUnauthorizedResponse(403, "forbidden_origin", request);
  }
  const auth = await authenticateMcpRequest(request);
  if (!auth.ok) return mcpUnauthorizedResponse(auth.status, auth.error, request);
  logMcpCall(auth.identity, "http", { method: request.method });
  const handler = hasMcpExecute(auth.identity.scopes)
    ? mcpExecuteHandler
    : hasMcpWrite(auth.identity.scopes)
      ? mcpWriteHandler
      : mcpReadHandler;
  return runWithMcpIdentity(auth.identity, () => handler(request));
}

export function GET(request: Request) {
  return handle(request);
}

export function POST(request: Request) {
  return handle(request);
}

export function OPTIONS() {
  return new Response(null, {
    status: 204,
    headers: {
      "access-control-allow-origin": "*",
      "access-control-allow-methods": "GET, POST, OPTIONS",
      "access-control-allow-headers": "Authorization, Content-Type, MCP-Protocol-Version",
      "access-control-max-age": "86400",
    },
  });
}
