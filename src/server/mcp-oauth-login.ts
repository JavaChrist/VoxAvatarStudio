import "server-only";
import { decideLogin, recordLoginFailure, type LoginAttempt, type LoginGate } from "@/features/mcp/oauth/login";
import { adminDb } from "./firebase-admin";

const attempts = () => adminDb().collection("mcpOauthLoginAttempts");

export function firestoreLoginGate(): LoginGate {
  return {
    allow: async (key, now) => {
      const snapshot = await attempts().doc(key).get();
      const current = snapshot.exists ? (snapshot.data() as LoginAttempt) : null;
      return decideLogin(current, now);
    },
    failure: (key, now) =>
      adminDb().runTransaction(async (transaction) => {
        const ref = attempts().doc(key);
        const snapshot = await transaction.get(ref);
        const current = snapshot.exists ? (snapshot.data() as LoginAttempt) : null;
        const next = recordLoginFailure(current, now);
        transaction.set(ref, next);
        return decideLogin(next, now);
      }),
    success: async (key) => {
      await attempts().doc(key).delete();
    },
  };
}
