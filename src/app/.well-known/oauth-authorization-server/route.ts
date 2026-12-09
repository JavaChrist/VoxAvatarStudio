import { mcpPublicOrigin } from "@/features/mcp/oauth/config";
import { authorizationMetadata, jsonHeaders } from "@/features/mcp/oauth/metadata";

export const dynamic = "force-dynamic";

export function GET(request: Request) {
  return Response.json(authorizationMetadata(mcpPublicOrigin(request)), {
    headers: jsonHeaders({ "cache-control": "no-store" }),
  });
}
