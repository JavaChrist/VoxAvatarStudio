/** Unité interne : micro-dollars (1 USD = 1_000_000). Entiers uniquement. */

export const USD_MICROS = 1_000_000;
export const DEFAULT_FORECAST_MARGIN_BPS = 2000;
export const DEFAULT_HOLD_MARGIN_BPS = 0;
export const MAX_ENVELOPE_MICROS = 1_000_000 * USD_MICROS;

export type UsdMicros = number;

export function isUsdMicros(value: unknown): value is UsdMicros {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= MAX_ENVELOPE_MICROS;
}

export function usdToMicros(usd: number): UsdMicros | null {
  if (!Number.isFinite(usd) || usd < 0 || usd > MAX_ENVELOPE_MICROS / USD_MICROS) return null;
  const micros = Math.round(usd * USD_MICROS);
  if (!isUsdMicros(micros)) return null;
  return micros;
}

/** Parse un montant USD saisi (chaîne) sans addition flottante. */
export function parseUsdAmount(raw: unknown): UsdMicros | null {
  if (typeof raw === "number") return usdToMicros(raw);
  if (typeof raw !== "string") return null;
  const text = raw
    .trim()
    .replace(/\u00a0/g, " ")
    .replace(",", ".")
    .replace(/\s*USD\s*$/i, "")
    .replace(/\s*\$\s*$/, "")
    .trim();
  if (!/^\d+(\.\d{1,6})?$/.test(text)) return null;
  const [whole, frac = ""] = text.split(".");
  const padded = (frac + "000000").slice(0, 6);
  const micros = Number(whole) * USD_MICROS + Number(padded);
  if (!Number.isInteger(micros) || micros < 0 || micros > MAX_ENVELOPE_MICROS) return null;
  return micros;
}

/** Montant accordé : saisie grantor si valide, sinon montant demandé. */
export function resolveGrantAmount(requested: UsdMicros, override?: UsdMicros): UsdMicros | null {
  if (isUsdMicros(override) && override > 0) return override;
  if (isUsdMicros(requested) && requested > 0) return requested;
  return null;
}

export function microsToUsdNumber(micros: UsdMicros): number {
  return micros / USD_MICROS;
}

/** Saisie grantor : même décimales que formatUsd, sans le suffixe USD. */
export function usdInputFromMicros(micros: UsdMicros): string {
  return formatUsd(micros).replace(/\s*USD$/, "");
}

export function formatUsd(micros: UsdMicros): string {
  const sign = micros < 0 ? "-" : "";
  const abs = Math.abs(Math.trunc(micros));
  const whole = Math.floor(abs / USD_MICROS);
  const frac = abs % USD_MICROS;
  if (frac === 0) return `${sign}${whole} USD`;
  const decimals = String(frac).padStart(6, "0").replace(/0+$/, "");
  return `${sign}${whole}.${decimals} USD`;
}

export function applyBps(micros: UsdMicros, bps: number): UsdMicros {
  if (!Number.isInteger(bps) || bps < 0 || bps > 10_000) return micros;
  return Math.trunc((micros * (10_000 + bps)) / 10_000);
}
