/** Noms du catalogue MCP. */

export const MCP_READ_TOOLS = [
  "list_projects",
  "get_project",
  "list_folders",
  "list_media",
  "get_timeline",
  "list_exports",
  "get_generation_status",
  "get_project_capabilities",
  "list_outfits",
  "get_project_budget",
  "get_project_expenses",
  "estimate_operation_cost",
  "estimate_project_cost",
  "inspect_media",
] as const;

export type McpReadTool = (typeof MCP_READ_TOOLS)[number];

export const MCP_WRITE_TOOLS = [
  "create_project",
  "update_project",
  "create_folder",
  "update_folder",
  "archive_project",
  "update_script",
  "update_appearance",
  "update_timeline",
  "add_clip",
  "update_clip",
  "move_clip",
  "remove_clip",
  "request_project_budget",
  "request_budget_increase",
  "import_media_from_url",
] as const;

export type McpWriteTool = (typeof MCP_WRITE_TOOLS)[number];

export const MCP_EXECUTE_TOOLS = [
  "generate_script",
  "adjust_script",
  "generate_voice",
  "generate_avatar_video",
  "generate_inserts",
  "start_export",
  "cancel_job",
] as const;

export const MCP_SCOPE = {
  read: "mcp.read",
  write: "mcp.write",
  execute: "mcp.execute",
} as const;

export type McpScope = (typeof MCP_SCOPE)[keyof typeof MCP_SCOPE];
