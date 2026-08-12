import { randomUUID } from "node:crypto";
import { basename } from "node:path";
import type { Plugin, PluginInput } from "@opencode-ai/plugin";
import { tool } from "@opencode-ai/plugin";
import type { Part } from "@opencode-ai/sdk";
import { loadConfig, normalizeConfig, type MnemosyneConfigInput } from "./config.js";
import {
  createMcpGateway,
  formatMemoryContext,
  selectMemories,
  type MnemosyneGateway,
} from "./memory.js";

interface PluginDependencies {
  gateway?: MnemosyneGateway;
  config?: MnemosyneConfigInput;
}

const MEMORY_GUIDANCE = `## Persistent memory (Mnemosyne)

You have a \`mnemosyne\` tool backed by a shared, synced memory surface.
- Search when past preferences, corrections, project conventions, or environment facts could help.
- When the user explicitly asks you to remember something durable, use \`mnemosyne\` with mode \`add\` in the same turn.
- Add only compact, durable facts. Do not store raw conversation, secrets, transient task progress, logs, or large code excerpts.
- Use project scope for repository-specific facts and user scope for cross-project preferences.
- Correct or forget stale memories rather than accumulating contradictions.`;

function textFromParts(parts: Part[]): string {
  return parts
    .filter((part): part is Part & { type: "text"; text: string } => part.type === "text")
    .filter((part) => !part.synthetic)
    .map((part) => part.text)
    .join("\n")
    .trim();
}

function projectIdentifier(ctx: PluginInput, configured?: string): string {
  if (configured) return configured;
  const project = ctx.project as unknown as { id?: string; name?: string };
  return project?.id || project?.name || basename(ctx.worktree || ctx.directory) || "default";
}

async function log(ctx: PluginInput, level: "debug" | "info" | "warn" | "error", message: string): Promise<void> {
  try {
    await ctx.client.app.log({
      body: { service: "opencode-mnemosyne", level, message },
    });
  } catch {
    // Logging must never block a chat turn.
  }
}

export function createMnemosynePlugin(dependencies: PluginDependencies = {}): Plugin {
  return async (ctx) => {
    const config = dependencies.config ? normalizeConfig(dependencies.config) : loadConfig();
    const gateway = dependencies.gateway ?? createMcpGateway({
      command: config.memoryCommand,
      sharedDbPath: config.sharedDbPath,
      timeoutMs: config.recallTimeoutMs,
    });
    const projectId = projectIdentifier(ctx, config.projectId);
    const forgettableMemoryIds = new Set<string>();

    const authorizeMemories = (memories: Array<{ id: string }>): void => {
      for (const memory of memories) {
        if (memory.id) forgettableMemoryIds.add(memory.id);
      }
    };

    return {
      "chat.message": async (input, output) => {
        if (!config.autoRecall) return;
        const query = textFromParts(output.parts);
        if (!query) return;

        try {
          // Project filtering happens locally, so fetch a wider candidate set.
          const candidates = await gateway.recall(query, Math.min(config.maxMemories * 20, 200));
          const memories = selectMemories(candidates, projectId, config.maxMemories);
          authorizeMemories(memories);
          const context = formatMemoryContext(memories, projectId);
          if (!context) return;

          const messageID = output.message.id ?? input.messageID ?? `msg-${randomUUID()}`;
          output.parts.unshift({
            id: `prt-mnemosyne-${randomUUID()}`,
            sessionID: input.sessionID,
            messageID,
            type: "text",
            text: context,
            synthetic: true,
          });
        } catch (error) {
          await log(ctx, "warn", `Automatic memory recall skipped: ${String(error)}`);
        }
      },

      tool: {
        mnemosyne: tool({
          description: "Search, add, forget, or inspect the synced Mnemosyne shared-memory surface.",
          args: {
            mode: tool.schema.enum(["search", "add", "forget", "stats", "help"]).optional(),
            query: tool.schema.string().optional(),
            content: tool.schema.string().optional(),
            memoryId: tool.schema.string().optional(),
            scope: tool.schema.enum(["user", "project"]).optional(),
            kind: tool.schema.enum(["meta", "preference", "correction", "identity"]).optional(),
            importance: tool.schema.number().min(0).max(1).optional(),
            limit: tool.schema.number().int().min(1).max(20).optional(),
          },
          async execute(args) {
            const mode = args.mode ?? "help";
            try {
              if (mode === "help") {
                return JSON.stringify({
                  success: true,
                  modes: ["search", "add", "forget", "stats"],
                  guidance: "Store only compact durable facts; never raw chats, secrets, or temporary task progress.",
                });
              }
              if (mode === "search") {
                if (!args.query?.trim()) return JSON.stringify({ success: false, error: "query is required" });
                const candidates = await gateway.recall(args.query, Math.min((args.limit ?? config.maxMemories) * 20, 200));
                const selected = selectMemories(candidates, projectId, args.limit ?? config.maxMemories);
                authorizeMemories(selected);
                return JSON.stringify({ success: true, projectId, count: selected.length, results: selected });
              }
              if (mode === "add") {
                if (!args.content?.trim()) return JSON.stringify({ success: false, error: "content is required" });
                const scope = args.scope ?? "project";
                const metadata: Record<string, unknown> = {
                  scope,
                  source: "opencode",
                  ...(scope === "project" ? { project_id: projectId } : {}),
                };
                const storedContent = scope === "project"
                  ? `[Project ${projectId}] ${args.content.trim()}`
                  : args.content.trim();
                const result = await gateway.remember({
                  content: storedContent,
                  kind: args.kind ?? (scope === "user" ? "preference" : "meta"),
                  importance: args.importance ?? 0.8,
                  veracity: "stated",
                  metadata,
                });
                const memoryId = typeof result.memory_id === "string" ? result.memory_id : undefined;
                if (memoryId) forgettableMemoryIds.add(memoryId);
                return JSON.stringify({ success: true, scope, projectId, ...result });
              }
              if (mode === "forget") {
                if (!args.memoryId?.trim()) return JSON.stringify({ success: false, error: "memoryId is required" });
                const memoryId = args.memoryId.trim();
                if (!forgettableMemoryIds.has(memoryId)) {
                  return JSON.stringify({
                    success: false,
                    error: "Search for this memory in the current project before forgetting it",
                  });
                }
                const result = await gateway.forget(memoryId);
                forgettableMemoryIds.delete(memoryId);
                return JSON.stringify({ success: true, ...result });
              }
              if (mode === "stats") {
                return JSON.stringify({ success: true, ...(await gateway.stats()) });
              }
              return JSON.stringify({ success: false, error: `Unknown mode: ${mode}` });
            } catch (error) {
              return JSON.stringify({ success: false, error: error instanceof Error ? error.message : String(error) });
            }
          },
        }),
      },

      "experimental.session.compacting": async (_input, output) => {
        output.context.push(MEMORY_GUIDANCE);
      },

      "experimental.chat.system.transform": async (_input, output) => {
        output.system.push(MEMORY_GUIDANCE);
      },

      dispose: async () => {
        await gateway.close();
      },
    };
  };
}

export const MnemosynePlugin = createMnemosynePlugin();
export default MnemosynePlugin;
