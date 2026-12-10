import "server-only";
import { paginate } from "@/features/mcp/pagination";
import { clientOperationId } from "@/features/mcp/concurrency";
import { estimateOperation, estimateProject } from "@/features/budget/estimates";
import { parseUsdAmount } from "@/features/budget/money";
import { presentBudget, presentBudgetChange, presentLedger, presentRequest } from "@/features/budget/present";
import { isStoredId } from "@/features/projects/organization";
import { getProjectBudget, listProjectExpenses, requestBudget } from "./budget";
import { logMcpCall } from "./mcp-log";
import { mcpIdentity } from "./mcp-context";

type ToolJson = { content: { type: "text"; text: string }[]; isError?: boolean };

const json = (value: unknown, isError = false): ToolJson => ({
  content: [{ type: "text", text: JSON.stringify(value) }],
  isError,
});

const invalid = (message: string) => json({ error: "invalid_input", message }, true);
const missing = () => json({ error: "not_found" }, true);

export async function toolGetProjectBudget(input: { projectId: string }): Promise<ToolJson> {
  const identity = mcpIdentity();
  logMcpCall(identity, "get_project_budget", { projectId: input.projectId });
  if (!isStoredId(input.projectId)) return invalid("projectId");
  const owned = await getProjectBudget(identity.uid, input.projectId);
  if (!owned) return missing();
  return json(presentBudget(owned.snapshot, input.projectId, owned.project.topic));
}

export async function toolGetProjectExpenses(input: { projectId: string; limit?: number; cursor?: string }): Promise<ToolJson> {
  const identity = mcpIdentity();
  logMcpCall(identity, "get_project_expenses", { projectId: input.projectId });
  if (!isStoredId(input.projectId)) return invalid("projectId");
  const entries = await listProjectExpenses(identity.uid, input.projectId, input.limit ?? 50);
  if (!entries) return missing();
  const page = paginate(entries.map(presentLedger), input.limit, input.cursor);
  if ("error" in page) return invalid("pagination");
  return json(page);
}

export async function toolEstimateOperationCost(input: {
  projectId: string;
  operation: string;
  voiceSeconds?: number;
  characters?: number;
  imageCount?: number;
  inputTokens?: number;
  outputTokens?: number;
}): Promise<ToolJson> {
  const identity = mcpIdentity();
  logMcpCall(identity, "estimate_operation_cost", { projectId: input.projectId, operation: input.operation });
  if (!isStoredId(input.projectId)) return invalid("projectId");
  const owned = await getProjectBudget(identity.uid, input.projectId);
  if (!owned) return missing();
  const estimated = estimateOperation(input.operation, input);
  if (!estimated) return invalid("operation");
  return json({
    projectId: input.projectId,
    ...estimated,
    note: "Coût estimé, pas un montant facturé. Aucun appel fournisseur. La réserve Studio REST utilise holdMarginBps (Kling 10 % par défaut). mcp.execute reste inactif.",
  });
}

export async function toolEstimateProjectCost(input: {
  projectId: string;
  operations: {
    operation: string;
    quantity?: number;
    voiceSeconds?: number;
    characters?: number;
    imageCount?: number;
    inputTokens?: number;
    outputTokens?: number;
  }[];
  forecastMarginBps?: number;
}): Promise<ToolJson> {
  const identity = mcpIdentity();
  logMcpCall(identity, "estimate_project_cost", { projectId: input.projectId });
  if (!isStoredId(input.projectId)) return invalid("projectId");
  const owned = await getProjectBudget(identity.uid, input.projectId);
  if (!owned) return missing();
  const margin = input.forecastMarginBps ?? owned.snapshot.forecastMarginBps;
  if (!Number.isInteger(margin) || margin < 0 || margin > 10_000) return invalid("forecastMarginBps");
  const forecast = estimateProject(input.operations ?? [], margin);
  return json({
    projectId: input.projectId,
    ...forecast,
    holdMarginBps: owned.snapshot.holdMarginBps,
    note: "Lignes en coût estimé, pas facturé. Marge prévisionnelle 20 % = recommendedEnvelope. Réserve Kling 10 % par défaut. Montage et export 0 USD tant que l'hébergement reste public. mcp.execute inactif.",
  });
}

export async function toolRequestProjectBudget(input: {
  projectId: string;
  amountUsd: number | string;
  reason: string;
  clientOperationId: string;
  forecastId?: string;
}): Promise<ToolJson> {
  const identity = mcpIdentity();
  logMcpCall(identity, "request_project_budget", { projectId: input.projectId });
  if (!isStoredId(input.projectId)) return invalid("projectId");
  const amount = parseUsdAmount(input.amountUsd);
  const op = clientOperationId(input.clientOperationId);
  if (!amount || !op) return invalid("amountUsd or clientOperationId");
  const result = await requestBudget(identity, input.projectId, {
    kind: "open",
    amountMicros: amount,
    reason: String(input.reason ?? ""),
    clientOperationId: op,
    forecastId: input.forecastId,
  });
  if (!result.ok) return json({ error: result.error }, true);
  return json({
    authorized: false,
    request: presentRequest(result.request),
    replay: result.replay,
    note: "amountUsd est le budget total souhaité. Christian accorde un nouveau total dans Dépenses.",
  });
}

export async function toolRequestBudgetIncrease(input: {
  projectId: string;
  amountUsd: number | string;
  reason: string;
  clientOperationId: string;
  forecastId?: string;
}): Promise<ToolJson> {
  const identity = mcpIdentity();
  logMcpCall(identity, "request_budget_increase", { projectId: input.projectId });
  if (!isStoredId(input.projectId)) return invalid("projectId");
  const amount = parseUsdAmount(input.amountUsd);
  const op = clientOperationId(input.clientOperationId);
  if (!amount || !op) return invalid("amountUsd or clientOperationId");
  const owned = await getProjectBudget(identity.uid, input.projectId);
  if (!owned) return missing();
  const result = await requestBudget(identity, input.projectId, {
    kind: "increase",
    amountMicros: amount,
    reason: String(input.reason ?? ""),
    clientOperationId: op,
    forecastId: input.forecastId,
  });
  if (!result.ok) return json({ error: result.error }, true);
  const change = presentBudgetChange(owned.snapshot.authorizedMicros, amount);
  return json({
    authorized: false,
    request: presentRequest(result.request),
    replay: result.replay,
    currentAuthorized: change.currentAuthorizedLabel,
    desiredIncrease: change.desiredIncreaseLabel,
    requestedTotal: change.requestedTotalLabel,
    note: "amountUsd est le nouveau budget total souhaité, pas un delta. Le serveur n'additionne pas ce montant à l'enveloppe actuelle.",
  });
}
