import "server-only";
import { createMcpHandler } from "mcp-handler";
import { z } from "zod";
import { POSES } from "@/features/projects/appearance";
import {
  MCP_CLIP_REMOVE_ANNOTATIONS,
  MCP_EXECUTE_ANNOTATIONS,
  MCP_EXECUTE_SECURITY,
  MCP_READ_ANNOTATIONS,
  MCP_READ_SECURITY,
  MCP_WRITE_ANNOTATIONS,
  MCP_WRITE_IDEMPOTENT_ANNOTATIONS,
  MCP_WRITE_SECURITY,
} from "@/features/mcp/annotations";
import { MCP_EXECUTE_PREPARED_NAMES } from "@/features/mcp/execute-catalog";
import { mcpExecuteRegistrationAllowed } from "@/features/mcp/scopes";
import { MCP_READ_TOOLS, MCP_WRITE_TOOLS } from "@/features/mcp/tools";
import {
  toolEstimateOperationCost,
  toolEstimateProjectCost,
  toolGetProjectBudget,
  toolGetProjectExpenses,
  toolRequestBudgetIncrease,
  toolRequestProjectBudget,
} from "./mcp-budget";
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
import {
  toolAddClip,
  toolArchiveProject,
  toolCreateFolder,
  toolCreateProject,
  toolMoveClip,
  toolRemoveClip,
  toolUpdateAppearance,
  toolUpdateClip,
  toolUpdateFolder,
  toolUpdateProject,
  toolUpdateScript,
  toolUpdateTimeline,
} from "./mcp-write";
import { toolInspectMedia } from "./mcp-inspect";
import { toolImportMediaFromUrl } from "./mcp-import";
import {
  toolAdjustScript,
  toolGenerateAvatarVideo,
  toolGenerateInserts,
  toolGenerateScript,
  toolGenerateVoice,
  toolStartExport,
} from "./mcp-execute";

const projectId = z.string().regex(/^[A-Za-z0-9]{1,64}$/);
const iso = z.string().min(10);
const page = {
  limit: z.number().int().optional(),
  cursor: z.string().max(16).optional(),
};
const opId = z.string().regex(/^[A-Za-z0-9._:-]{8,128}$/);

type ToolHost = { registerTool: (...args: unknown[]) => unknown };

function registerRead(server: ToolHost) {
    server.registerTool(
      "list_projects",
      {
        title: "Lister les projets",
        description: "Cartes projet du compte, sans secrets ni URLs signées.",
        annotations: MCP_READ_ANNOTATIONS,
        _meta: { securitySchemes: MCP_READ_SECURITY },
        inputSchema: z.object({
          folderId: z.string().regex(/^[A-Za-z0-9]{1,64}$/).nullable().optional(),
          favorite: z.boolean().optional(),
          archived: z.boolean().optional(),
          ...page,
        }),
      },
      async (args: never) => toolListProjects(args),
    );
    server.registerTool(
      "get_project",
      {
        title: "Lire un projet",
        description: "Fiche et statuts d'un projet du compte. Pas d'URLs signées.",
        annotations: MCP_READ_ANNOTATIONS,
        _meta: { securitySchemes: MCP_READ_SECURITY },
        inputSchema: z.object({ projectId }),
      },
      async (args: never) => toolGetProject(args),
    );
    server.registerTool(
      "list_folders",
      {
        title: "Lister les dossiers",
        description: "Arbre des dossiers du compte.",
        annotations: MCP_READ_ANNOTATIONS,
        _meta: { securitySchemes: MCP_READ_SECURITY },
        inputSchema: z.object(page),
      },
      async (args: never) => toolListFolders(args),
    );
    server.registerTool(
      "list_media",
      {
        title: "Lister les médias",
        description: "Bibliothèque du compte, sans URL signée. projectId pose un contexte (404 si étranger) et ne filtre pas la liste.",
        annotations: MCP_READ_ANNOTATIONS,
        _meta: { securitySchemes: MCP_READ_SECURITY },
        inputSchema: z.object({ projectId: projectId.optional(), ...page }),
      },
      async (args: never) => toolListMedia(args),
    );
    server.registerTool(
      "get_timeline",
      {
        title: "Lire la timeline",
        description: "Timeline v1/v2 ou absente.",
        annotations: MCP_READ_ANNOTATIONS,
        _meta: { securitySchemes: MCP_READ_SECURITY },
        inputSchema: z.object({ projectId }),
      },
      async (args: never) => toolGetTimeline(args),
    );
    server.registerTool(
      "list_exports",
      {
        title: "Lister les exports",
        description: "Présence des rendus, sans URL signée.",
        annotations: MCP_READ_ANNOTATIONS,
        _meta: { securitySchemes: MCP_READ_SECURITY },
        inputSchema: z.object({ projectId, ...page }),
      },
      async (args: never) => toolListExports(args),
    );
    server.registerTool(
      "get_generation_status",
      {
        title: "Statut des générations",
        description: "script, voix, avatar, inserts, rendu : absent, pending, ready, error ou stale. Holds avatar si présents.",
        annotations: MCP_READ_ANNOTATIONS,
        _meta: { securitySchemes: MCP_READ_SECURITY },
        inputSchema: z.object({
          projectId,
          kind: z.enum(["script", "voice", "avatar", "render", "inserts", "all"]).optional(),
        }),
      },
      async (args: never) => toolGetGenerationStatus(args),
    );
    server.registerTool(
      "get_project_capabilities",
      {
        title: "Capacités du projet",
        description: "Type short ou montage, formats Kling vs composition, drapeaux sous-titres.",
        annotations: MCP_READ_ANNOTATIONS,
        _meta: { securitySchemes: MCP_READ_SECURITY },
        inputSchema: z.object({ projectId }),
      },
      async (args: never) => toolGetProjectCapabilities(args),
    );
    server.registerTool(
      "list_outfits",
      {
        title: "Lister les tenues",
        description: "Catalogue des personnages Chris et Inès (personnage, identifiants et poses), sans fichiers.",
        annotations: MCP_READ_ANNOTATIONS,
        _meta: { securitySchemes: MCP_READ_SECURITY },
        inputSchema: z.object({}),
      },
      async () => toolListOutfits(),
    );
    server.registerTool(
      "get_project_budget",
      {
        title: "Lire le budget d'un projet",
        description: "Enveloppe USD : autorisé, consommé, réservé, incertain, disponible, statut. Pas d'autorisation.",
        annotations: MCP_READ_ANNOTATIONS,
        _meta: { securitySchemes: MCP_READ_SECURITY },
        inputSchema: z.object({ projectId }),
      },
      async (args: never) => toolGetProjectBudget(args),
    );
    server.registerTool(
      "get_project_expenses",
      {
        title: "Historique budgétaire",
        description: "Journal des autorisations, demandes et mouvements. Lecture ownerUid.",
        annotations: MCP_READ_ANNOTATIONS,
        _meta: { securitySchemes: MCP_READ_SECURITY },
        inputSchema: z.object({ projectId, ...page }),
      },
      async (args: never) => toolGetProjectExpenses(args),
    );
    server.registerTool(
      "estimate_operation_cost",
      {
        title: "Estimer une opération",
        description: "Coût estimé (fonctions Studio), pas un montant facturé. Aucun appel fournisseur.",
        annotations: MCP_READ_ANNOTATIONS,
        _meta: { securitySchemes: MCP_READ_SECURITY },
        inputSchema: z.object({
          projectId,
          operation: z.string(),
          voiceSeconds: z.number().optional(),
          characters: z.number().int().optional(),
          imageCount: z.number().int().optional(),
          inputTokens: z.number().int().optional(),
          outputTokens: z.number().int().optional(),
          attempts: z.number().int().optional(),
          complexity: z.enum(["simple_avatar", "directed_gesture", "accessories", "complex_motion", "reused_media"]).optional(),
        }),
      },
      async (args: never) => toolEstimateOperationCost(args),
    );
    server.registerTool(
      "estimate_project_cost",
      {
        title: "Prévisionnel projet",
        description: "Prévisionnel avant génération : nominal, provision de régénérations, marge 20 %. Distinct de la réserve Kling 10 %. operations omis : durée et formats du projet. Aucun fournisseur.",
        annotations: MCP_READ_ANNOTATIONS,
        _meta: { securitySchemes: MCP_READ_SECURITY },
        inputSchema: z.object({
          projectId,
          operations: z.array(z.object({
            operation: z.string(),
            quantity: z.number().optional(),
            voiceSeconds: z.number().optional(),
            characters: z.number().int().optional(),
            imageCount: z.number().int().optional(),
            inputTokens: z.number().int().optional(),
            outputTokens: z.number().int().optional(),
            attempts: z.number().int().optional(),
            complexity: z.enum(["simple_avatar", "directed_gesture", "accessories", "complex_motion", "reused_media"]).optional(),
          })).optional(),
          complexity: z.enum(["simple_avatar", "directed_gesture", "accessories", "complex_motion", "reused_media"]).optional(),
          attempts: z.number().int().optional(),
          imageCount: z.number().int().optional(),
          forecastMarginBps: z.number().int().optional(),
        }),
      },
      async (args: never) => toolEstimateProjectCost(args),
    );
    server.registerTool(
      "inspect_media",
      {
        title: "Inspecter un média",
        description:
          "Métadonnées, URL signée 15 min, inspection d'image, sondage MP4 (durée, résolution, piste audio). Pas de planche FFmpeg sur Vercel. Transcription si alignement déjà stocké. L'écoute et le visionnage ChatGPT ne sont pas revendiqués.",
        annotations: MCP_READ_ANNOTATIONS,
        _meta: { securitySchemes: MCP_READ_SECURITY },
        inputSchema: z.object({
          projectId,
          kind: z.enum(["voice", "avatar", "insert", "import", "export"]),
          format: z.enum(["9:16", "4:5", "1:1", "16:9"]).optional(),
          scene: z.number().int().min(0).max(20).optional(),
          importId: z.string().regex(/^[A-Za-z0-9]{1,64}$/).optional(),
          renderId: z.string().min(8).max(64).optional(),
        }),
      },
      async (args: never) => toolInspectMedia(args),
    );
    void MCP_READ_TOOLS;
}

function registerWrite(server: ToolHost) {
  server.registerTool(
    "create_project",
    {
      title: "Créer un projet",
      description: "Crée un short ou un montage. Idempotent via clientOperationId. Aucune génération.",
      annotations: MCP_WRITE_IDEMPOTENT_ANNOTATIONS,
      _meta: { securitySchemes: MCP_WRITE_SECURITY },
      inputSchema: z.object({
        clientOperationId: opId,
        kind: z.enum(["short", "montage"]).optional(),
        topic: z.string(),
        notes: z.string().optional(),
        folderId: projectId.nullable().optional(),
        compositionFormat: z.string().optional(),
        tone: z.string().optional(),
        duration: z.string().optional(),
      }),
    },
    async (args: never) => toolCreateProject(args as never),
  );
  server.registerTool(
    "update_project",
    {
      title: "Modifier un projet",
      description: "Notes, ton, durée, options de montage, dossier. expectedUpdatedAt obligatoire.",
      annotations: MCP_WRITE_ANNOTATIONS,
      _meta: { securitySchemes: MCP_WRITE_SECURITY },
      inputSchema: z.object({
        projectId,
        expectedUpdatedAt: iso,
        notes: z.string().optional(),
        tone: z.string().optional(),
        duration: z.string().optional(),
        showTitle: z.boolean().optional(),
        showCaptions: z.boolean().optional(),
        animationPrompt: z.string().optional(),
        folderId: projectId.nullable().optional(),
      }),
    },
    async (args: never) => toolUpdateProject(args as never),
  );
  server.registerTool(
    "create_folder",
    {
      title: "Créer un dossier",
      description: "Crée un dossier. Idempotent via clientOperationId. Pas de suppression.",
      annotations: MCP_WRITE_IDEMPOTENT_ANNOTATIONS,
      _meta: { securitySchemes: MCP_WRITE_SECURITY },
      inputSchema: z.object({
        clientOperationId: opId,
        name: z.string(),
        parentId: projectId.nullable().optional(),
      }),
    },
    async (args: never) => toolCreateFolder(args),
  );
  server.registerTool(
    "update_folder",
    {
      title: "Renommer ou déplacer un dossier",
      description: "Renomme ou déplace un dossier. expectedUpdatedAt obligatoire.",
      annotations: MCP_WRITE_ANNOTATIONS,
      _meta: { securitySchemes: MCP_WRITE_SECURITY },
      inputSchema: z.object({
        folderId: projectId,
        expectedUpdatedAt: iso,
        name: z.string().optional(),
        parentId: projectId.nullable().optional(),
      }),
    },
    async (args: never) => toolUpdateFolder(args),
  );
  server.registerTool(
    "archive_project",
    {
      title: "Archiver ou restaurer un projet",
      description: "Archive ou désarchive. Pas de suppression définitive.",
      annotations: MCP_WRITE_IDEMPOTENT_ANNOTATIONS,
      _meta: { securitySchemes: MCP_WRITE_SECURITY },
      inputSchema: z.object({
        projectId,
        expectedUpdatedAt: iso,
        archived: z.boolean(),
      }),
    },
    async (args: never) => toolArchiveProject(args),
  );
  server.registerTool(
    "update_script",
    {
      title: "Écrire le script manuellement",
      description: "Script manuel (model=manual). N'appelle pas Claude.",
      annotations: MCP_WRITE_ANNOTATIONS,
      _meta: { securitySchemes: MCP_WRITE_SECURITY },
      inputSchema: z.object({
        projectId,
        expectedUpdatedAt: iso,
        title: z.string(),
        scenes: z.array(
          z.object({
            spokenText: z.string(),
            visualIntent: z.string(),
            shot: z.string().optional(),
          }),
        ),
      }),
    },
    async (args: never) => toolUpdateScript(args),
  );
  server.registerTool(
    "update_appearance",
    {
      title: "Choisir tenue et pose",
      description: "Tenues et poses existantes. Ne lance pas Kling.",
      annotations: MCP_WRITE_ANNOTATIONS,
      _meta: { securitySchemes: MCP_WRITE_SECURITY },
      inputSchema: z.object({
        projectId,
        expectedUpdatedAt: iso,
        outfit: z.string(),
        pose: z.enum(POSES),
      }),
    },
    async (args: never) => toolUpdateAppearance(args),
  );
  server.registerTool(
    "update_timeline",
    {
      title: "Enregistrer la timeline",
      description: "Remplace la timeline v2. Médias déjà déclarés seulement.",
      annotations: MCP_WRITE_ANNOTATIONS,
      _meta: { securitySchemes: MCP_WRITE_SECURITY },
      inputSchema: z.object({
        projectId,
        expectedUpdatedAt: iso,
        timeline: z.unknown(),
      }),
    },
    async (args: never) => toolUpdateTimeline(args),
  );
  server.registerTool(
    "add_clip",
    {
      title: "Ajouter un clip",
      description: "Ajoute un clip sur médias déclarés. expectedUpdatedAt obligatoire.",
      annotations: MCP_WRITE_ANNOTATIONS,
      _meta: { securitySchemes: MCP_WRITE_SECURITY },
      inputSchema: z.object({
        projectId,
        expectedUpdatedAt: iso,
        clip: z.unknown(),
      }),
    },
    async (args: never) => toolAddClip(args),
  );
  server.registerTool(
    "update_clip",
    {
      title: "Modifier un clip",
      description: "Modifie un clip existant sans génération.",
      annotations: MCP_WRITE_ANNOTATIONS,
      _meta: { securitySchemes: MCP_WRITE_SECURITY },
      inputSchema: z.object({
        projectId,
        expectedUpdatedAt: iso,
        clipId: z.string(),
        clip: z.unknown(),
      }),
    },
    async (args: never) => toolUpdateClip(args),
  );
  server.registerTool(
    "move_clip",
    {
      title: "Déplacer un clip",
      description: "Change le début d'un clip sur la timeline.",
      annotations: MCP_WRITE_ANNOTATIONS,
      _meta: { securitySchemes: MCP_WRITE_SECURITY },
      inputSchema: z.object({
        projectId,
        expectedUpdatedAt: iso,
        clipId: z.string(),
        start: z.number(),
      }),
    },
    async (args: never) => toolMoveClip(args),
  );
  server.registerTool(
    "remove_clip",
    {
      title: "Retirer un clip",
      description: "Retire un clip de la timeline, sans supprimer le média.",
      annotations: MCP_CLIP_REMOVE_ANNOTATIONS,
      _meta: { securitySchemes: MCP_WRITE_SECURITY },
      inputSchema: z.object({
        projectId,
        expectedUpdatedAt: iso,
        clipId: z.string(),
      }),
    },
    async (args: never) => toolRemoveClip(args),
  );
  server.registerTool(
    "request_project_budget",
    {
      title: "Demander une enveloppe",
      description: "Demande pending du budget total souhaité (pas un delta). N'autorise jamais. Christian accorde un nouveau total dans Dépenses.",
      annotations: MCP_WRITE_IDEMPOTENT_ANNOTATIONS,
      _meta: { securitySchemes: MCP_WRITE_SECURITY },
      inputSchema: z.object({
        projectId,
        amountUsd: z.union([z.number(), z.string()]),
        reason: z.string(),
        clientOperationId: opId,
        forecastId: z.string().optional(),
      }),
    },
    async (args: never) => toolRequestProjectBudget(args),
  );
  server.registerTool(
    "import_media_from_url",
    {
      title: "Importer un média depuis une URL",
      description: "Télécharge un audio, une image ou une vidéo HTTPS allowlistée vers le montage (0 USD). Plafond 20 Mo. Les gros fichiers restent en PUT Studio.",
      annotations: MCP_WRITE_IDEMPOTENT_ANNOTATIONS,
      _meta: { securitySchemes: MCP_WRITE_SECURITY },
      inputSchema: z.object({
        projectId,
        url: z.string().url(),
        clientOperationId: opId,
        durationSeconds: z.number().optional(),
      }),
    },
    async (args: never) => toolImportMediaFromUrl(args),
  );
  server.registerTool(
    "request_budget_increase",
    {
      title: "Demander une hausse",
      description: "Demande pending : amountUsd = nouveau budget total souhaité, pas un delta à additionner. Christian accorde un nouveau total. Pas une autorisation. Pas d'execute.",
      annotations: MCP_WRITE_IDEMPOTENT_ANNOTATIONS,
      _meta: { securitySchemes: MCP_WRITE_SECURITY },
      inputSchema: z.object({
        projectId,
        amountUsd: z.union([z.number(), z.string()]),
        reason: z.string(),
        clientOperationId: opId,
        forecastId: z.string().optional(),
      }),
    },
    async (args: never) => toolRequestBudgetIncrease(args),
  );
  void MCP_WRITE_TOOLS;
}

function registerExecute(server: ToolHost) {
  if (!mcpExecuteRegistrationAllowed()) return;
  server.registerTool(
    "generate_script",
    {
      title: "Générer le script",
      description: "Claude Sonnet 5.5. Même chemin que POST script Studio. Enveloppe requise.",
      annotations: MCP_EXECUTE_ANNOTATIONS,
      _meta: { securitySchemes: MCP_EXECUTE_SECURITY },
      inputSchema: z.object({
        projectId,
        clientOperationId: opId,
        mode: z.enum(["automatic", "adaptation"]).optional(),
        sourceText: z.string().optional(),
      }),
    },
    async (args: never) => toolGenerateScript(args),
  );
  server.registerTool(
    "adjust_script",
    {
      title: "Ajuster la durée du script",
      description: "Jusqu'à 2 appels Claude. Hold distinct de generate_script.",
      annotations: MCP_EXECUTE_ANNOTATIONS,
      _meta: { securitySchemes: MCP_EXECUTE_SECURITY },
      inputSchema: z.object({ projectId, clientOperationId: opId }),
    },
    async (args: never) => toolAdjustScript(args),
  );
  server.registerTool(
    "generate_voice",
    {
      title: "Générer la voix",
      description: "ElevenLabs. Timeout MCP 60 s : pending + get_generation_status.",
      annotations: MCP_EXECUTE_ANNOTATIONS,
      _meta: { securitySchemes: MCP_EXECUTE_SECURITY },
      inputSchema: z.object({ projectId, clientOperationId: opId }),
    },
    async (args: never) => toolGenerateVoice(args),
  );
  server.registerTool(
    "generate_avatar_video",
    {
      title: "Générer l'avatar Kling",
      description: "fal Kling v2 Pro. Ne pas attendre la file : pending + get_generation_status.",
      annotations: MCP_EXECUTE_ANNOTATIONS,
      _meta: { securitySchemes: MCP_EXECUTE_SECURITY },
      inputSchema: z.object({
        projectId,
        format: z.enum(["9:16", "4:5", "1:1"]),
        clientOperationId: opId,
        animationPrompt: z.string().optional(),
      }),
    },
    async (args: never) => toolGenerateAvatarVideo(args),
  );
  server.registerTool(
    "generate_inserts",
    {
      title: "Générer une image de scène",
      description: "Nano Banana. source=generated persistée.",
      annotations: MCP_EXECUTE_ANNOTATIONS,
      _meta: { securitySchemes: MCP_EXECUTE_SECURITY },
      inputSchema: z.object({
        projectId,
        scene: z.number().int(),
        description: z.string(),
        clientOperationId: opId,
      }),
    },
    async (args: never) => toolGenerateInserts(args),
  );
  server.registerTool(
    "start_export",
    {
      title: "Lancer l'export",
      description: "GitHub Actions. Short : composition Short 9:16, 4:5, 1:1. Montage Timeline : composition Montage, 16:9 Full HD inclus.",
      annotations: MCP_EXECUTE_ANNOTATIONS,
      _meta: { securitySchemes: MCP_EXECUTE_SECURITY },
      inputSchema: z.object({
        projectId,
        format: z.enum(["9:16", "4:5", "1:1", "16:9"]),
        clientOperationId: opId,
      }),
    },
    async (args: never) => toolStartExport(args),
  );
  void MCP_EXECUTE_PREPARED_NAMES;
}

const serverInfo = { serverInfo: { name: "vox-avatar-studio", version: "0.1.0" }, verboseLogs: false as const };

export const mcpReadHandler = createMcpHandler((server) => registerRead(server as ToolHost), serverInfo);
export const mcpWriteHandler = createMcpHandler((server) => {
  registerRead(server as ToolHost);
  registerWrite(server as ToolHost);
}, serverInfo);
export const mcpExecuteHandler = createMcpHandler((server) => {
  registerRead(server as ToolHost);
  registerWrite(server as ToolHost);
  registerExecute(server as ToolHost);
}, serverInfo);
export const mcpHttpHandler = mcpWriteHandler;
