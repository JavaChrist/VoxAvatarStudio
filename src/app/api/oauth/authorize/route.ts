import { completeAuthorize } from "@/features/mcp/oauth/http";
import { mcpPublicOrigin } from "@/features/mcp/oauth/config";
import { verifyOauthGrantor } from "@/server/mcp-oauth-identity";

export const dynamic = "force-dynamic";

export function GET(request: Request) {
  const origin = mcpPublicOrigin(request);
  const incoming = new URL(request.url);
  return Response.redirect(`${origin}/oauth/autoriser${incoming.search}`);
}

export function POST(request: Request) {
  return completeAuthorize(request, verifyOauthGrantor);
}
