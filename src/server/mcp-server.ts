import "server-only";
import { createMcpHandler } from "mcp-handler";
import { z } from "zod";
import { MCP_READ_TOOLS } from "@/features/mcp/tools";
import {
  toolGetGenerationStatus,
  toolGetProject,
  toolGetProjectCapabilities,
  toolGetTimeline,
  toolListExports,
  toolListFolders,
  toolListMedia,
  toolListOutfits,
  toolListProjects,
} from "./mcp-read";

const projectId = z.string().regex(/^[A-Za-z0-9]{1,64}$/);
const page = {
  limit: z.number().int().optional(),
  cursor: z.string().max(16).optional(),
};

export const mcpHttpHandler = createMcpHandler(
  (server) => {
    server.registerTool(
      "list_projects",
      {
        title: "Lister les projets",
        description: "Cartes projet du compte, sans secrets ni URLs signées.",
        inputSchema: z.object({
          folderId: z.string().regex(/^[A-Za-z0-9]{1,64}$/).nullable().optional(),
          favorite: z.boolean().optional(),
          archived: z.boolean().optional(),
          ...page,
        }),
      },
      async (args) => toolListProjects(args),
    );
    server.registerTool(
      "get_project",
      {
        title: "Lire un projet",
        description: "Fiche et statuts d'un projet du compte. Pas d'URLs signées.",
        inputSchema: z.object({ projectId }),
      },
      async (args) => toolGetProject(args),
    );
    server.registerTool(
      "list_folders",
      {
        title: "Lister les dossiers",
        description: "Arbre des dossiers du compte.",
        inputSchema: z.object(page),
      },
      async (args) => toolListFolders(args),
    );
    server.registerTool(
      "list_media",
      {
        title: "Lister les médias",
        description: "Bibliothèque du compte, sans URL signée. projectId pose un contexte (404 si étranger) et ne filtre pas la liste.",
        inputSchema: z.object({ projectId: projectId.optional(), ...page }),
      },
      async (args) => toolListMedia(args),
    );
    server.registerTool(
      "get_timeline",
      {
        title: "Lire la timeline",
        description: "Timeline v1/v2 ou absente.",
        inputSchema: z.object({ projectId }),
      },
      async (args) => toolGetTimeline(args),
    );
    server.registerTool(
      "list_exports",
      {
        title: "Lister les exports",
        description: "Présence des rendus, sans URL signée.",
        inputSchema: z.object({ projectId, ...page }),
      },
      async (args) => toolListExports(args),
    );
    server.registerTool(
      "get_generation_status",
      {
        title: "Statut des générations",
        description: "script, voix, avatar, rendu : absent, pending, ready, error ou stale.",
        inputSchema: z.object({
          projectId,
          kind: z.enum(["script", "voice", "avatar", "render", "all"]).optional(),
        }),
      },
      async (args) => toolGetGenerationStatus(args),
    );
    server.registerTool(
      "get_project_capabilities",
      {
        title: "Capacités du projet",
        description: "Type short ou montage, formats Kling vs composition, drapeaux sous-titres.",
        inputSchema: z.object({ projectId }),
      },
      async (args) => toolGetProjectCapabilities(args),
    );
    server.registerTool(
      "list_outfits",
      {
        title: "Lister les tenues",
        description: "Catalogue Chris (identifiants et poses), sans fichiers.",
        inputSchema: z.object({}),
      },
      async () => toolListOutfits(),
    );
    void MCP_READ_TOOLS;
  },
  {
    serverInfo: { name: "vox-avatar-studio", version: "0.1.0" },
    verboseLogs: false,
  },
);
