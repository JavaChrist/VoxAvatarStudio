import type { McpScope } from "../tools.ts";
import { sha256Hex } from "./crypto.ts";

export const GRANT_GRACE_MS = 30_000;

export interface OauthGrant {
  id: string;
  ownerUid: string;
  clientId: string;
  clientName: string;
  redirectHost: string;
  scopes: McpScope[];
  rotation: number;
  previousRotation: number | null;
  rotatedAt: string;
  origin: "code";
  createdAt: string;
  revoked: boolean;
  revokedAt?: string;
  revokedReason?: "rejeu" | "reutilisation" | "administration";
}

export interface GrantSeed {
  ownerUid: string;
  clientId: string;
  clientName: string;
  redirectHost: string;
  scopes: McpScope[];
}

export type GrantOutcome =
  | { ok: true; grant: OauthGrant; rotation: number }
  | { ok: false; reason: "absente" | "revoquee" | "client" | "rejeu" | "reutilisation" };

export function grantIdFor(kind: "c" | "r", jti: string): string {
  return `${kind}-${sha256Hex(jti).slice(0, 40)}`;
}

export interface ConsumeCodeInput {
  id: string;
  seed: GrantSeed;
  now: Date;
  /** PKCE invalide : le code est consommé et l'autorisation naît déjà révoquée. */
  reject?: boolean;
}

/** Un code d'autorisation n'ouvre l'autorisation qu'une fois. Pas de délai de tolérance. */
export function consumeAuthorizationCode(
  current: OauthGrant | null,
  input: ConsumeCodeInput,
): { write: OauthGrant | null; outcome: GrantOutcome } {
  const at = input.now.toISOString();
  if (current) {
    const grant: OauthGrant = current.revoked
      ? current
      : { ...current, revoked: true, revokedAt: at, revokedReason: "rejeu" };
    return { write: current.revoked ? null : grant, outcome: { ok: false, reason: "rejeu" } };
  }
  const grant = grantForPersistence({
    id: input.id,
    ...input.seed,
    rotation: 1,
    previousRotation: 0,
    rotatedAt: at,
    origin: "code",
    createdAt: at,
    revoked: Boolean(input.reject),
    ...(input.reject ? { revokedAt: at, revokedReason: "rejeu" as const } : {}),
  });
  if (input.reject) {
    return { write: grant, outcome: { ok: false, reason: "rejeu" } };
  }
  return { write: grant, outcome: { ok: true, grant, rotation: grant.rotation } };
}

/** Firestore refuse `undefined`. Les champs optionnels ne sont posés que s’ils ont une valeur. */
export function grantForPersistence(grant: OauthGrant): OauthGrant {
  const next: OauthGrant = {
    id: grant.id,
    ownerUid: grant.ownerUid,
    clientId: grant.clientId,
    clientName: grant.clientName,
    redirectHost: grant.redirectHost,
    scopes: grant.scopes,
    rotation: grant.rotation,
    previousRotation: grant.previousRotation,
    rotatedAt: grant.rotatedAt,
    origin: grant.origin,
    createdAt: grant.createdAt,
    revoked: grant.revoked,
  };
  if (grant.revokedAt) next.revokedAt = grant.revokedAt;
  if (grant.revokedReason) next.revokedReason = grant.revokedReason;
  return next;
}

export function advanceRefresh(
  current: OauthGrant | null,
  input: { presented: number; clientId: string; now: Date },
): { write: OauthGrant | null; outcome: GrantOutcome } {
  const at = input.now.toISOString();
  if (!current) return { write: null, outcome: { ok: false, reason: "absente" } };
  if (current.revoked) return { write: null, outcome: { ok: false, reason: "revoquee" } };
  if (current.clientId !== input.clientId) return { write: null, outcome: { ok: false, reason: "client" } };
  if (input.presented === current.rotation) {
    const grant: OauthGrant = {
      ...current,
      rotation: current.rotation + 1,
      previousRotation: current.rotation,
      rotatedAt: at,
    };
    return { write: grant, outcome: { ok: true, grant, rotation: grant.rotation } };
  }
  const recent = input.now.getTime() - Date.parse(current.rotatedAt) <= GRANT_GRACE_MS;
  if (input.presented === current.previousRotation && recent) {
    return { write: null, outcome: { ok: true, grant: current, rotation: current.rotation } };
  }
  const grant: OauthGrant = { ...current, revoked: true, revokedAt: at, revokedReason: "reutilisation" };
  return { write: grant, outcome: { ok: false, reason: "reutilisation" } };
}

export interface GrantStore {
  consumeCode(input: ConsumeCodeInput): Promise<GrantOutcome>;
  refresh(input: { id: string; presented: number; clientId: string; now: Date }): Promise<GrantOutcome>;
  active(id: string, ownerUid: string): Promise<boolean>;
  revoke(id: string, now: Date): Promise<boolean>;
}

export function createMemoryGrantStore(): GrantStore & { snapshot(): OauthGrant[] } {
  const grants = new Map<string, OauthGrant>();
  let queue: Promise<unknown> = Promise.resolve();
  const serial = <T>(run: () => T): Promise<T> => {
    const next = queue.then(run);
    queue = next.catch(() => undefined);
    return next;
  };
  return {
    consumeCode: (input) =>
      serial(() => {
        const { write, outcome } = consumeAuthorizationCode(grants.get(input.id) ?? null, input);
        if (write) grants.set(write.id, structuredClone(grantForPersistence(write)));
        return outcome;
      }),
    refresh: (input) =>
      serial(() => {
        const { write, outcome } = advanceRefresh(grants.get(input.id) ?? null, input);
        if (write) grants.set(write.id, structuredClone(grantForPersistence(write)));
        return outcome;
      }),
    active: async (id, ownerUid) => {
      const grant = grants.get(id);
      return Boolean(grant && grant.revoked === false && grant.ownerUid === ownerUid);
    },
    revoke: (id, now) =>
      serial(() => {
        const grant = grants.get(id);
        if (!grant) return false;
        if (!grant.revoked) {
          grants.set(id, {
            ...grant,
            revoked: true,
            revokedAt: now.toISOString(),
            revokedReason: "administration",
          });
        }
        return true;
      }),
    snapshot: () => [...grants.values()].map((grant) => structuredClone(grant)),
  };
}
