import { sha256Hex } from "./crypto.ts";

export const LOGIN_MAX_FAILURES = 5;
export const LOGIN_WINDOW_MS = 15 * 60 * 1000;
export const LOGIN_LOCK_MS = 15 * 60 * 1000;

export interface LoginAttempt {
  failures: number;
  windowStartedAt: string;
  lockedUntil: string | null;
}

export type LoginDecision = { ok: true } | { ok: false; retryAfterS: number };

export function loginAttemptKey(ip: string, email: string): string {
  return sha256Hex(`${ip.trim()}\n${email.trim().toLowerCase()}`).slice(0, 40);
}

export function clientIp(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "";
  const real = request.headers.get("x-real-ip")?.trim() ?? "";
  const ip = forwarded || real || "unknown";
  return ip.length > 0 && ip.length <= 64 ? ip : "unknown";
}

export function decideLogin(current: LoginAttempt | null, now: Date): LoginDecision {
  if (!current?.lockedUntil) return { ok: true };
  const locked = Date.parse(current.lockedUntil);
  if (Number.isNaN(locked) || locked <= now.getTime()) return { ok: true };
  return { ok: false, retryAfterS: Math.max(1, Math.ceil((locked - now.getTime()) / 1000)) };
}

export function recordLoginFailure(current: LoginAttempt | null, now: Date): LoginAttempt {
  const at = now.toISOString();
  const windowStart = current?.windowStartedAt ? Date.parse(current.windowStartedAt) : NaN;
  const inWindow = !Number.isNaN(windowStart) && now.getTime() - windowStart < LOGIN_WINDOW_MS;
  const failures = inWindow ? current!.failures + 1 : 1;
  const locked = failures >= LOGIN_MAX_FAILURES;
  return {
    failures,
    windowStartedAt: inWindow ? current!.windowStartedAt : at,
    lockedUntil: locked ? new Date(now.getTime() + LOGIN_LOCK_MS).toISOString() : inWindow ? current!.lockedUntil : null,
  };
}

/** Réserve une tentative avant l'appel Auth : les requêtes simultanées sont sérialisées. */
export function consumeLoginAttempt(
  current: LoginAttempt | null,
  now: Date,
): { next: LoginAttempt; decision: LoginDecision } {
  const blocked = decideLogin(current, now);
  if (!blocked.ok) return { next: current as LoginAttempt, decision: blocked };
  const next = recordLoginFailure(current, now);
  return { next, decision: { ok: true } };
}

export interface LoginGate {
  allow(key: string, now: Date): Promise<LoginDecision>;
  consume(key: string, now: Date): Promise<LoginDecision>;
  failure(key: string, now: Date): Promise<LoginDecision>;
  success(key: string): Promise<void>;
}

export function createMemoryLoginGate(): LoginGate & { snapshot(): Map<string, LoginAttempt> } {
  const attempts = new Map<string, LoginAttempt>();
  let queue: Promise<unknown> = Promise.resolve();
  const serial = <T>(run: () => T): Promise<T> => {
    const next = queue.then(run);
    queue = next.catch(() => undefined);
    return next;
  };
  return {
    allow: (key, now) => serial(() => decideLogin(attempts.get(key) ?? null, now)),
    consume: (key, now) =>
      serial(() => {
        const { next, decision } = consumeLoginAttempt(attempts.get(key) ?? null, now);
        attempts.set(key, next);
        return decision;
      }),
    failure: (key, now) =>
      serial(() => {
        const next = recordLoginFailure(attempts.get(key) ?? null, now);
        attempts.set(key, next);
        return decideLogin(next, now);
      }),
    success: (key) =>
      serial(() => {
        attempts.delete(key);
      }),
    snapshot: () => new Map(attempts),
  };
}
