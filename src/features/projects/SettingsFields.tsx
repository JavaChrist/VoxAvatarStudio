// Champs communs à la création et à la modification d'un projet : notes, ton et durée.
import { DURATION_PRESETS, LIMITS, TONES, type DurationPreset, type Tone } from "@/features/projects/schema";
import { choiceClass, fieldErrorClass, textareaClass } from "@/ui/fields";

export function FieldError({ id, message }: { id: string; message?: string }) {
  if (!message) return null;
  return (
    <p id={id} className={fieldErrorClass}>
      {message}
    </p>
  );
}

export function NotesField({ value, onChange, error, disabled }: { value: string; onChange: (value: string) => void; error?: string; disabled?: boolean }) {
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-baseline justify-between gap-4">
        <label htmlFor="field-notes" className="text-sm font-medium">
          Notes <span className="font-normal text-quiet">(facultatif)</span>
        </label>
        <span className="text-xs text-quiet tabular-nums">
          {value.length} / {LIMITS.notesMax}
        </span>
      </div>
      <textarea
        id="field-notes"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        maxLength={LIMITS.notesMax}
        disabled={disabled}
        placeholder="Points à aborder, public visé, appel à l'action, liens…"
        aria-invalid={Boolean(error)}
        aria-describedby={error ? "notes-error" : undefined}
        className={`${textareaClass} field-sizing-content max-h-96`}
      />
      <FieldError id="notes-error" message={error} />
    </div>
  );
}

export function ToneField({ value, onChange, error, disabled }: { value: Tone; onChange: (value: Tone) => void; error?: string; disabled?: boolean }) {
  return (
    <fieldset id="field-tone" disabled={disabled} className="flex scroll-mt-24 flex-col gap-3">
      <legend className="mb-3 text-sm font-medium">Ton</legend>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
        {TONES.map((option) => (
          <label key={option.id} className={choiceClass}>
            <input
              type="radio"
              name="tone"
              value={option.id}
              checked={value === option.id}
              onChange={() => onChange(option.id)}
              className="sr-only"
            />
            {option.label}
          </label>
        ))}
      </div>
      <FieldError id="tone-error" message={error} />
    </fieldset>
  );
}

export function DurationField({
  value,
  onChange,
  error,
  disabled,
}: {
  value: DurationPreset;
  onChange: (value: DurationPreset) => void;
  error?: string;
  disabled?: boolean;
}) {
  return (
    <fieldset id="field-duration" disabled={disabled} className="flex scroll-mt-24 flex-col gap-3">
      <legend className="mb-3 text-sm font-medium">Durée</legend>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {DURATION_PRESETS.map((preset) => (
          <label key={preset.id} className={`${choiceClass} flex-col items-start gap-0.5`}>
            <input
              type="radio"
              name="duration"
              value={preset.id}
              checked={value === preset.id}
              onChange={() => onChange(preset.id)}
              className="sr-only"
            />
            <span className="font-medium">{preset.label}</span>
            <span className="text-xs text-muted">Cible {preset.targetSeconds} s</span>
          </label>
        ))}
      </div>
      <FieldError id="duration-error" message={error} />
    </fieldset>
  );
}
