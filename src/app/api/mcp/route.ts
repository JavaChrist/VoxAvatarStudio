import { authenticateMcpRequest, mcpRequestOriginAllowed, mcpUnauthorizedResponse } from "@/server/mcp-auth";
import { runWithMcpIdentity } from "@/server/mcp-context";
import { logMcpCall } from "@/server/mcp-log";
import { mcpHttpHandler } from "@/server/mcp-server";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

async function handle(request: Request): Promise<Response> {
  if (!mcpRequestOriginAllowed(request)) {
    return mcpUnauthorizedResponse(403, "forbidden_origin");
  }
  const auth = await authenticateMcpRequest(request);
  if (!auth.ok) return mcpUnauthorizedResponse(auth.status, auth.error);
  logMcpCall(auth.identity, "http", { method: request.method });
  return runWithMcpIdentity(auth.identity, () => mcpHttpHandler(request));
}

export function GET(request: Request) {
  return handle(request);
}

export function POST(request: Request) {
  return handle(request);
}
