"use client";

import { useState, type FormEvent } from "react";
import { sendPasswordResetEmail } from "firebase/auth";
import { Eye, EyeOff, LoaderCircle } from "lucide-react";
import { clientAuth } from "@/services/firebase-client";
import { buttonPrimary, buttonSecondary } from "@/ui/buttons";
import { inputClass as INPUT } from "@/ui/fields";
import { useModal } from "@/ui/modal/ModalProvider";

const HIDDEN = [
  "client_id",
  "redirect_uri",
  "state",
  "scope",
  "code_challenge",
  "code_challenge_method",
  "resource",
] as const;

function sameRedirectTarget(expected: string, actual: string): boolean {
  try {
    const want = new URL(expected);
    const got = new URL(actual);
    return want.origin === got.origin && want.pathname === got.pathname;
  } catch {
    return false;
  }
}

export function AuthorizeForm({ query }: { query: Record<string, string> }) {
  const modal = useModal();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [grantExecute, setGrantExecute] = useState(false);

  const hidden = HIDDEN.map((name) => <input key={name} type="hidden" name={name} value={query[name] ?? ""} />);

  const submit = async (decision: "allow" | "deny") => {
    setBusy(true);
    setError(null);
    const body = new URLSearchParams();
    for (const name of HIDDEN) body.set(name, query[name] ?? "");
    body.set("email", email.trim());
    body.set("password", password);
    body.set("decision", decision);
    if (decision === "allow" && grantExecute) body.set("grant_execute", "1");
    try {
      const response = await fetch("/api/oauth/authorize", {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
        body,
        redirect: "manual",
      });
      if (response.status === 401) {
        setError("Connexion refusée. Vérifie l'e-mail et le mot de passe du compte habilité.");
        setBusy(false);
        return;
      }
      if (response.status === 429) {
        setError("Trop de tentatives. Réessaie dans quelques minutes.");
        setBusy(false);
        return;
      }
      let redirectTo = response.headers.get("location");
      if (!redirectTo && response.ok) {
        const payload = (await response.json().catch(() => null)) as { redirect?: string } | null;
        redirectTo = payload?.redirect ?? null;
      }
      const expected = query.redirect_uri ?? "";
      if (
        redirectTo &&
        sameRedirectTarget(expected, redirectTo) &&
        (response.ok || response.status === 302 || response.status === 303 || response.status === 307)
      ) {
        window.location.assign(redirectTo);
        return;
      }
      setError("La demande n'a pas pu aboutir.");
      setBusy(false);
    } catch {
      setError("La demande n'a pas pu aboutir.");
      setBusy(false);
    }
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void submit("allow");
  };

  const handleForgotPassword = async () => {
    const target = email.trim();
    if (!target) {
      await modal.info({
        title: "Mot de passe oublié",
        body: "Saisis d'abord ton e-mail dans le champ prévu, puis clique à nouveau sur « Mot de passe oublié ».",
      });
      return;
    }
    const confirmed = await modal.confirm({
      title: "Réinitialiser le mot de passe",
      body: `Un lien de réinitialisation sera envoyé à ${target}.`,
      confirmLabel: "Envoyer le lien",
    });
    if (!confirmed) return;
    try {
      await sendPasswordResetEmail(await clientAuth(), target);
    } catch {
      // Même réponse dans tous les cas : on ne révèle pas si le compte existe.
    }
    await modal.success({
      title: "E-mail envoyé",
      body: "Si un compte existe pour cette adresse, tu vas recevoir un lien pour choisir un nouveau mot de passe.",
    });
  };

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-4">
      {hidden}
      {error ? <p className="text-sm text-danger">{error}</p> : null}
      <label className="flex flex-col gap-2 text-sm font-medium">
        E-mail
        <input
          type="email"
          autoComplete="username"
          required
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          className={INPUT}
        />
      </label>
      <div className="flex flex-col gap-2">
        <div className="flex items-center justify-between">
          <label htmlFor="oauth-password" className="text-sm font-medium">
            Mot de passe
          </label>
          <button
            type="button"
            onClick={() => void handleForgotPassword()}
            className="text-sm text-muted transition-colors duration-150 hover:text-ink"
          >
            Mot de passe oublié
          </button>
        </div>
        <div className="relative">
          <input
            id="oauth-password"
            type={showPassword ? "text" : "password"}
            autoComplete="current-password"
            required
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            className={`${INPUT} pr-10`}
          />
          <button
            type="button"
            onClick={() => setShowPassword((value) => !value)}
            aria-label={showPassword ? "Masquer le mot de passe" : "Afficher le mot de passe"}
            aria-pressed={showPassword}
            className="absolute inset-y-0 right-0 flex w-10 items-center justify-center text-muted transition-colors duration-150 hover:text-ink"
          >
            {showPassword ? <EyeOff className="size-4" aria-hidden /> : <Eye className="size-4" aria-hidden />}
          </button>
        </div>
      </div>
      <label className="flex items-start gap-3 text-sm font-medium">
        <input
          type="checkbox"
          className="mt-0.5 size-4 shrink-0 accent-accent"
          checked={grantExecute}
          onChange={(event) => setGrantExecute(event.target.checked)}
        />
        <span>Autoriser les générations et les exports dans la limite des enveloppes budgétaires accordées.</span>
      </label>
      <div className="mt-2 flex flex-col gap-2">
        <button type="submit" disabled={busy} className={`${buttonPrimary} w-full`}>
          {busy && <LoaderCircle className="size-4 animate-spin" aria-hidden />}
          Autoriser
        </button>
        <button type="button" disabled={busy} onClick={() => void submit("deny")} className={`${buttonSecondary} w-full`}>
          Refuser
        </button>
      </div>
    </form>
  );
}
