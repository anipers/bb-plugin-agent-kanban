// bb-plugin-agent-kanban — backend. A card's column lives in this plugin's metadata
// namespace on the thread itself ({ column }), so the board needs no storage
// of its own. Agents move cards with the `agent_kanban_move` tool or, in sessions
// started before the plugin, with `bb agent-kanban move`. Rules for which column
// fits are in skills/agent-kanban/SKILL.md. Every move publishes a realtime signal.
import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { PluginCliError, cliCommand, defineCli, defineRpcContract } from "@get-bb/plugin-sdk";
import { z } from "zod";
import { COLUMNS, MOVED, columnOf, type ColumnId } from "./columns";

const columnIds = COLUMNS.map((column) => column.id) as [ColumnId, ...ColumnId[]];
const threadIdSchema = z.string().regex(/^thr_[a-z0-9]+$/u);

export const rpcContract = defineRpcContract({
  /** Project ids in the user's sidebar order (the Thread list plugin's sectionOrder). */
  projectOrder: {
    input: z.null(),
    output: z.object({ projectIds: z.array(z.string()) }),
  },
});

/** Only the part of Thread list's preferences we read; everything else passes through. */
const threadListPreferences = z.looseObject({
  preferences: z.looseObject({ sectionOrder: z.array(z.string()) }),
});

export default async function plugin(bb: BbPluginApi) {
  bb.rpc.register(rpcContract, {
    async projectOrder() {
      try {
        const { preferences } = await bb.sdk.plugins.callRpc({
          pluginId: "thread-list",
          method: "listPreferences",
          input: null,
          outputSchema: threadListPreferences,
        });
        const projectIds = preferences.sectionOrder
          .filter((key) => key.startsWith("project:"))
          .map((key) => key.slice("project:".length));
        return { projectIds };
      } catch (cause) {
        // Thread list disabled or replaced by another sidebar: keep bb's order.
        bb.log.warn(`sidebar order unavailable: ${String(cause)}`);
        return { projectIds: [] };
      }
    },
  });

  async function move(threadId: string, column: ColumnId): Promise<string> {
    await bb.sdk.threads.updatePluginMetadata({ threadId, set: { column } });
    bb.realtime.publish(MOVED, { threadId, column });
    const title = COLUMNS.find((c) => c.id === column)?.title ?? column;
    return `Card ${threadId} is now in "${title}".`;
  }

  bb.agents.registerTool({
    name: "agent_kanban_move",
    description:
      "Move a thread's card on the Kanban board to another column. Defaults to your own thread.",
    instructions:
      "Every thread is a card on the Kanban board. Keep your own card current with agent_kanban_move, following the agent-kanban skill: once per change of state, not on every turn.",
    presentation: {
      label: { pending: "Moving Kanban card", completed: "Moved Kanban card" },
    },
    parameters: z.object({
      column: z.enum(columnIds),
      threadId: threadIdSchema
        .optional()
        .describe("Another thread's id (thr_…); omit to move your own card."),
    }),
    execute: ({ column, threadId }, ctx) => move(threadId ?? ctx.threadId, column),
  });

  // ponytail: tool on for every thread; gate by project here if a project wants no board.
  bb.agents.configure(() => ({ tools: ["agent_kanban_move"], skills: ["agent-kanban"] }));

  bb.cli.register(
    defineCli({
      name: "agent-kanban",
      summary: "Move thread cards on the Kanban board",
      commands: {
        board: cliCommand({
          summary: "Print a project's board: columns with card ids, dates and titles, newest first",
          options: {
            project: {
              type: "string",
              description: "Project id (proj_…); defaults to the calling thread's project",
            },
          },
          async run(input, ctx) {
            const projectId = input.options.project ?? ctx.projectId;
            if (!projectId) {
              throw new PluginCliError("no project", {
                code: "project_required",
                hint: "Add --project proj_… (see `bb project list`).",
              });
            }
            const threads: Awaited<ReturnType<typeof bb.sdk.threads.list>> = [];
            for (let offset = 0; ; offset += 200) {
              const page = await bb.sdk.threads.list({ projectId, archived: false, limit: 200, offset });
              threads.push(...page);
              if (page.length < 200) break;
            }
            const columns = new Map<string, ColumnId>();
            for (let i = 0; i < threads.length; i += 200) {
              const { threads: rows } = await bb.sdk.threads.experimental_listPluginMetadata({
                threadIds: threads.slice(i, i + 200).map((t) => t.id),
              });
              for (const row of rows) columns.set(row.threadId, columnOf(row.metadata));
            }
            threads.sort((a, b) => b.updatedAt - a.updatedAt);
            const out = COLUMNS.map((column) => {
              const cards = threads.filter((t) => (columns.get(t.id) ?? "backlog") === column.id);
              const lines = cards.map(
                (t) =>
                  `  ${t.id}  ${new Date(t.updatedAt).toISOString().slice(0, 10)}  ${(t.title ?? "(untitled)").slice(0, 80)}`,
              );
              return [`${column.title} (${cards.length})`, ...lines].join("\n");
            });
            return { exitCode: 0, stdout: out.join("\n\n") };
          },
        }),
        move: cliCommand({
          summary: `Move a card to a column: ${columnIds.join(", ")}`,
          positionals: [
            { name: "column", description: columnIds.join(" | "), required: true },
          ],
          options: {
            thread: {
              type: "string",
              aliases: ["thread-id", "id"],
              description: "Thread id (thr_…); defaults to the calling thread",
            },
          },
          async run(input, ctx) {
            const column = z.enum(columnIds).safeParse(input.positionals.column);
            if (!column.success) {
              throw new PluginCliError(`unknown column "${input.positionals.column}"`, {
                code: "unknown_column",
                hint: `Use one of: ${columnIds.join(", ")}`,
              });
            }
            const threadId = threadIdSchema.safeParse(input.options.thread ?? ctx.threadId);
            if (!threadId.success) {
              throw new PluginCliError("no thread to move", {
                code: "thread_required",
                hint: "Add --thread thr_… (outside a thread there is no default).",
              });
            }
            return { exitCode: 0, stdout: await move(threadId.data, column.data) };
          },
        }),
      },
    }),
  );
}
