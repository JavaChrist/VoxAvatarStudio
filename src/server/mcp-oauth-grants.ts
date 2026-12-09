import "server-only";
import {
  advanceRefresh,
  consumeAuthorizationCode,
  grantForPersistence,
  type GrantStore,
  type OauthGrant,
} from "@/features/mcp/oauth/grants";
import { oauthGrantorUid } from "@/features/mcp/oauth/config";
import { adminDb } from "./firebase-admin";

const grants = () => adminDb().collection("mcpOauthGrants");

export function firestoreGrantStore(): GrantStore {
  const ownerUid = () => {
    const uid = oauthGrantorUid();
    if (!uid) throw new Error("VOX_MCP_UID manquant");
    return uid;
  };
  return {
    consumeCode: (input) =>
      adminDb().runTransaction(async (transaction) => {
        const ref = grants().doc(input.id);
        const snapshot = await transaction.get(ref);
        const current = snapshot.exists ? (snapshot.data() as OauthGrant) : null;
        if (current && current.ownerUid !== ownerUid()) {
          return { ok: false, reason: "absente" as const };
        }
        const { write, outcome } = consumeAuthorizationCode(current, input);
        if (write) transaction.set(ref, grantForPersistence(write));
        return outcome;
      }),
    refresh: (input) =>
      adminDb().runTransaction(async (transaction) => {
        const ref = grants().doc(input.id);
        const snapshot = await transaction.get(ref);
        const current = snapshot.exists ? (snapshot.data() as OauthGrant) : null;
        if (current && current.ownerUid !== ownerUid()) {
          return { ok: false, reason: "absente" as const };
        }
        const { write, outcome } = advanceRefresh(current, input);
        if (write) transaction.set(ref, grantForPersistence(write));
        return outcome;
      }),
    active: async (id, uid) => {
      const snapshot = await grants().doc(id).get();
      if (!snapshot.exists) return false;
      const grant = snapshot.data() as OauthGrant;
      return grant.revoked === false && grant.ownerUid === uid;
    },
    revoke: (id, now) =>
      adminDb().runTransaction(async (transaction) => {
        const ref = grants().doc(id);
        const snapshot = await transaction.get(ref);
        if (!snapshot.exists) return false;
        const grant = snapshot.data() as OauthGrant;
        if (grant.ownerUid !== ownerUid()) return false;
        if (!grant.revoked) {
          transaction.update(ref, {
            revoked: true,
            revokedAt: now.toISOString(),
            revokedReason: "administration",
          });
        }
        return true;
      }),
  };
}
