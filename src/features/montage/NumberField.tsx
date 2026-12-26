"use client";

import { useId, useRef, useState, type KeyboardEvent } from "react";
import { inputClass } from "@/ui/fields";

/**
 * Champ numérique qui laisse taper librement : la valeur n'est lue qu'à la validation (Entrée, Tab ou clic ailleurs).
 * Échap annule. Les flèches haut et bas ajustent d'un pas, de dix pas avec Maj.
 */
export function NumberField({
  label,
  value,
  step,
  format,
  parse,
  onCommit,
}: {
  label: string;
  value: number;
  step: number;
  format: (value: number) => string;
  /** null si le texte n'est pas une valeur lisible. */
  parse: (text: string) => number | null;
  /** Renvoie un message si la valeur est refusée. */
  onCommit: (value: number) => string | void;
}) {
  const errorId = useId();
  /** Texte en cours de saisie. null : le champ suit la valeur enregistrée. */
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const justFocused = useRef(false);

  const apply = (text: string) => {
    setDraft(null);
    if (text.trim() === "" || text === format(value)) return;
    const next = parse(text);
    setError(next === null ? "Valeur illisible, la précédente est gardée." : (onCommit(next) ?? null));
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    justFocused.current = false;
    if (event.key === "Enter") {
      event.preventDefault();
      if (draft !== null) apply(draft);
      // Prêt pour une nouvelle valeur, une fois celle-ci affichée.
      requestAnimationFrame(() => document.activeElement === input.current && input.current?.select());
    } else if (event.key === "Escape" && draft !== null) {
      event.stopPropagation();
      setDraft(null);
      setError(null);
    } else if (event.key === "ArrowUp" || event.key === "ArrowDown") {
      event.preventDefault();
      const from = (draft === null ? null : parse(draft)) ?? value;
      const move = step * (event.shiftKey ? 10 : 1) * (event.key === "ArrowUp" ? 1 : -1);
      apply(format(Math.max(0, from + move)));
    }
  };

  return (
    <div>
      <label className="text-[11px] text-muted">
        {label}
        <input
          ref={input}
          type="text"
          inputMode="decimal"
          autoComplete="off"
          enterKeyHint="done"
          value={draft ?? format(value)}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? errorId : undefined}
          className={`${inputClass} mt-1 tabular-nums`}
          onFocus={(event) => {
            justFocused.current = true;
            event.currentTarget.select();
          }}
          // Le premier clic garde tout sélectionné : taper remplace la valeur. Un second clic place le curseur.
          onMouseUp={(event) => {
            if (justFocused.current) event.preventDefault();
            justFocused.current = false;
          }}
          onChange={(event) => {
            setDraft(event.target.value);
            setError(null);
          }}
          onKeyDown={onKeyDown}
          onBlur={() => {
            if (draft !== null) apply(draft);
          }}
        />
      </label>
      {error ? (
        <span id={errorId} role="alert" className="mt-1 block text-[11px] text-danger">
          {error}
        </span>
      ) : null}
    </div>
  );
}
