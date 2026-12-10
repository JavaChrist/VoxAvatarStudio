import { presentBudgetChange } from "./present";

export function BudgetChangeSummary({
  currentAuthorizedMicros,
  requestedTotalMicros,
  grantedTotalLabel,
}: {
  currentAuthorizedMicros: number;
  requestedTotalMicros: number;
  grantedTotalLabel?: string;
}) {
  const change = presentBudgetChange(currentAuthorizedMicros, requestedTotalMicros);
  return (
    <dl className="mt-2 grid grid-cols-2 gap-2 text-xs sm:grid-cols-4">
      <div>
        <dt className="text-quiet">Budget actuel</dt>
        <dd className="tabular-nums">{change.currentAuthorizedLabel}</dd>
      </div>
      <div>
        <dt className="text-quiet">Augmentation souhaitée</dt>
        <dd className="tabular-nums">{change.desiredIncreaseLabel}</dd>
      </div>
      <div>
        <dt className="text-quiet">Nouveau budget total demandé</dt>
        <dd className="tabular-nums">{change.requestedTotalLabel}</dd>
      </div>
      <div>
        <dt className="text-quiet">Nouveau budget total accordé</dt>
        <dd className="tabular-nums">{grantedTotalLabel ?? change.requestedTotalLabel}</dd>
      </div>
    </dl>
  );
}
