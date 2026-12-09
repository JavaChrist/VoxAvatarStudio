import "server-only";
import { allowedEmails } from "./env";
import { adminAuth } from "./firebase-admin";
import { oauthGrantorUid } from "@/features/mcp/oauth/config";

/** Connexion Firebase e-mail / mot de passe, limitée au compte MCP habilité. */
export async function verifyOauthGrantor(email: string, password: string): Promise<boolean> {
  const apiKey = process.env.NEXT_PUBLIC_FIREBASE_API_KEY?.trim();
  const projectId = process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID?.trim() || process.env.FIREBASE_ADMIN_PROJECT_ID?.trim();
  const allowedUid = oauthGrantorUid();
  if (!apiKey || !projectId || !allowedUid || !email.trim() || !password) return false;
  const response = await fetch(
    `https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${encodeURIComponent(apiKey)}`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: email.trim(), password, returnSecureToken: true }),
    },
  );
  if (!response.ok) return false;
  const body = (await response.json()) as { idToken?: string };
  if (!body.idToken) return false;
  try {
    const decoded = await adminAuth().verifyIdToken(body.idToken, true);
    const normalized = decoded.email?.toLowerCase();
    if (decoded.uid !== allowedUid) return false;
    if (!decoded.email_verified) return false;
    if (!normalized || !allowedEmails().has(normalized)) return false;
    const user = await adminAuth().getUser(decoded.uid);
    return !user.disabled;
  } catch {
    return false;
  }
}
