import { registerClient } from "@/features/mcp/oauth/http";

export const dynamic = "force-dynamic";

export function POST(request: Request) {
  return registerClient(request);
}
