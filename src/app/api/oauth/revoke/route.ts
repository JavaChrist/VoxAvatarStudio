import { revokeToken } from "@/features/mcp/oauth/http";
import { firestoreGrantStore } from "@/server/mcp-oauth-grants";

export const dynamic = "force-dynamic";

export function POST(request: Request) {
  return revokeToken(request, firestoreGrantStore());
}
