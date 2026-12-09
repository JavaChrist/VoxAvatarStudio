import { mcpPublicOrigin } from "@/features/mcp/oauth/config";
import { jsonHeaders, protectedResourceMetadata } from "@/features/mcp/oauth/metadata";

export const dynamic = "force-dynamic";

export function GET(request: Request) {
  return Response.json(protectedResourceMetadata(mcpPublicOrigin(request)), {
    headers: jsonHeaders({ "cache-control": "no-store" }),
  });
}
