/**
 * Catalogue MCP execute (01D.2).
 * Les 6 outils sont enregistrés sur mcpExecuteHandler si mcpExecuteRegistrationAllowed().
 * Catalogue execute = lecture + écriture (dont import_media_from_url) + 6.
 * Aucun fournisseur ici. Studio REST et execute partagent runStudioPaid. cancel_job hors lot.
 */
import { MCP_EXECUTE_TOOLS, MCP_READ_TOOLS, MCP_WRITE_TOOLS } from "./tools.ts";

export const MCP_EXECUTE_PERMISSION = "mcp.execute" as const;

export type McpExecutePreparedName = Exclude<(typeof MCP_EXECUTE_TOOLS)[number], "cancel_job">;

export interface McpExecuteToolSpec {
  name: McpExecutePreparedName;
  title: string;
  description: string;
  permission: typeof MCP_EXECUTE_PERMISSION;
  rest: string;
  operation: string;
  pollKind: "script" | "voice" | "avatar" | "inserts" | "render";
  extraBudgetConfirm: false;
  params: { name: string; required: boolean; note: string }[];
  effect: string;
}

export const MCP_EXECUTE_CATALOG: readonly McpExecuteToolSpec[] = [
  {
    name: "generate_script",
    title: "Générer le script",
    description: "Claude Sonnet 5.5. Même chemin que POST script Studio.",
    permission: MCP_EXECUTE_PERMISSION,
    rest: "POST /api/projects/[id]/script",
    operation: "generate_script",
    pollKind: "script",
    extraBudgetConfirm: false,
    params: [
      { name: "projectId", required: true, note: "Projet du compte MCP." },
      { name: "clientOperationId", required: true, note: "Idempotence ; préfixer generate_script:." },
      { name: "mode", required: false, note: "automatic | adaptation. Le manuel passe par update_script, sans Claude." },
      { name: "sourceText", required: false, note: "Obligatoire en adaptation : discours à respecter." },
    ],
    effect: "Réserve atomique, appel Claude, settle sur tokens persistés ou uncertain.",
  },
  {
    name: "adjust_script",
    title: "Ajuster la durée du script",
    description: "Jusqu'à 2 appels Claude. Hold distinct de generate_script.",
    permission: MCP_EXECUTE_PERMISSION,
    rest: "POST /api/projects/[id]/script/adjust",
    operation: "adjust_script",
    pollKind: "script",
    extraBudgetConfirm: false,
    params: [
      { name: "projectId", required: true, note: "Projet du compte MCP." },
      { name: "clientOperationId", required: true, note: "Idempotence ; préfixer adjust_script:." },
    ],
    effect: "Réserve, adjust, settle sur le delta de tokens.",
  },
  {
    name: "generate_voice",
    title: "Générer la voix",
    description: "ElevenLabs. Timeout MCP 60 s : pending + get_generation_status.",
    permission: MCP_EXECUTE_PERMISSION,
    rest: "POST /api/projects/[id]/voice",
    operation: "generate_voice",
    pollKind: "voice",
    extraBudgetConfirm: false,
    params: [
      { name: "projectId", required: true, note: "Projet du compte MCP." },
      { name: "clientOperationId", required: true, note: "Idempotence ; préfixer generate_voice:." },
    ],
    effect: "Réserve, synthèse, settle sur characters × tarif Studio.",
  },
  {
    name: "generate_avatar_video",
    title: "Générer l'avatar Kling",
    description: "fal Kling v2 Pro. Ne pas attendre la file : pending + poll.",
    permission: MCP_EXECUTE_PERMISSION,
    rest: "POST /api/projects/[id]/video",
    operation: "generate_avatar_video:{format}",
    pollKind: "avatar",
    extraBudgetConfirm: false,
    params: [
      { name: "projectId", required: true, note: "Projet du compte MCP." },
      { name: "format", required: true, note: "9:16 | 4:5 | 1:1." },
      { name: "clientOperationId", required: true, note: "Idempotence ; préfixer generate_avatar_video:{format}:." },
      { name: "animationPrompt", required: false, note: "Instruction d'animation optionnelle." },
    ],
    effect: "Réserve avec marge Kling 10 %, submit fal, settle webhook/poll. Échec après submit = uncertain.",
  },
  {
    name: "generate_inserts",
    title: "Générer une image de scène",
    description: "Nano Banana. source=generated persistée.",
    permission: MCP_EXECUTE_PERMISSION,
    rest: "POST /api/projects/[id]/inserts/[scene]/generate",
    operation: "generate_inserts",
    pollKind: "inserts",
    extraBudgetConfirm: false,
    params: [
      { name: "projectId", required: true, note: "Projet du compte MCP." },
      { name: "scene", required: true, note: "Index de scène." },
      { name: "description", required: true, note: "Prompt image." },
      { name: "clientOperationId", required: true, note: "Idempotence ; préfixer generate_inserts:." },
    ],
    effect: "Réserve, generate, settle au tarif image. Upload insert : hors execute, 0 USD.",
  },
  {
    name: "start_export",
    title: "Lancer l'export",
    description: "GitHub Actions. Short : composition Short. Montage Timeline : composition Montage 16:9 inclus. Hold sauté tant que estimateExportCostUsd = 0.",
    permission: MCP_EXECUTE_PERMISSION,
    rest: "POST /api/projects/[id]/render",
    operation: "start_export",
    pollKind: "render",
    extraBudgetConfirm: false,
    params: [
      { name: "projectId", required: true, note: "Projet du compte MCP." },
      { name: "format", required: true, note: "9:16 | 4:5 | 1:1 | 16:9 (composition montage). Short : formats Kling seulement." },
      { name: "clientOperationId", required: true, note: "Idempotence ; préfixer start_export:." },
    ],
    effect: "Pas de réserve si 0 USD. Suivi get_generation_status kind=render.",
  },
] as const;

export const MCP_EXECUTE_PREPARED_NAMES = MCP_EXECUTE_CATALOG.map((item) => item.name);

export function mcpExecuteToolCountWhenActive(): number {
  return MCP_READ_TOOLS.length + MCP_WRITE_TOOLS.length + MCP_EXECUTE_CATALOG.length;
}
