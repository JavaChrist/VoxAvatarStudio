/** GET/HEAD : sonde Cursor Streamable HTTP. Un défi OAuth ici fait abandonner le Bearer de mcp.json. */
export function shouldAdvertiseOauthChallenge(
  method: string,
  hasBearer: boolean,
  isAccessJwt: boolean,
): boolean {
  if (method === "GET" || method === "HEAD") return false;
  if (hasBearer && !isAccessJwt) return false;
  return true;
}
