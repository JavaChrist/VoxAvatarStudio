import "server-only";
import { hasMcpExecute, mcpExecuteRegistrationAllowed } from "@/features/mcp/scopes";
import { MCP_EXECUTE_CATALOG, MCP_EXECUTE_PREPARED_NAMES, type McpExecutePreparedName } from "@/features/mcp/execute-catalog";

/**
 * Outils d'exécution préparés (01D.2).
 * Non enregistrés sur le serveur MCP. `mcp.execute` n'est pas attribué aux jetons ni à OAuth existants.
 * Annulation de job hors lot. Suivi des jobs longs : `get_generation_status`.
 * Aucun appel fournisseur tant que l'enregistrement et le scope sont inactifs.
 */

export const MCP_EXECUTE_PREPARED = MCP_EXECUTE_PREPARED_NAMES;

type ToolJson = { content: { type: "text"; text: string }[]; isError?: boolean };

const json = (value: unknown, isError = false): ToolJson => ({
  content: [{ type: "text", text: JSON.stringify(value) }],
  isError,
});

function disabled(name: McpExecutePreparedName): ToolJson {
  return json(
    {
      error: "execute_disabled",
      tool: name,
      message: "mcp.execute n'est pas actif. Christian doit accorder le scope après validation du raccord REST.",
      catalog: MCP_EXECUTE_CATALOG.map((item) => item.name),
    },
    true,
  );
}

export async function runPreparedExecuteTool(name: McpExecutePreparedName): Promise<ToolJson> {
  if (!mcpExecuteRegistrationAllowed() || !hasMcpExecute()) return disabled(name);
  return disabled(name);
}

export async function toolGenerateScript() {
  return runPreparedExecuteTool("generate_script");
}

export async function toolAdjustScript() {
  return runPreparedExecuteTool("adjust_script");
}

export async function toolGenerateVoice() {
  return runPreparedExecuteTool("generate_voice");
}

export async function toolGenerateAvatarVideo() {
  return runPreparedExecuteTool("generate_avatar_video");
}

export async function toolGenerateInserts() {
  return runPreparedExecuteTool("generate_inserts");
}

export async function toolStartExport() {
  return runPreparedExecuteTool("start_export");
}

export { mcpExecuteRegistrationAllowed };
