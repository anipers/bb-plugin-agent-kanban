// bb-plugin-agent-kanban — backend. A card lives in this plugin's metadata
// namespace on the thread itself (see columns.ts), so the board needs no
// storage of its own. Agents move cards with the `agent_kanban_move` tool or
// `bb agent-kanban move`, with a one-line note and who has the next move.
// Thread events keep cards honest when an agent forgets: a turn starting moves
// a Backlog/Review card to In progress, a failure moves it to Review, and every
// finished turn stores a preview of the agent's last reply.
import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { PluginCliError, cliCommand, defineCli, defineRpcContract } from "@get-bb/plugin-sdk";
import { z } from "zod";
import {
  CHANGED,
  COLUMNS,
  NOTE_MAX,
  WAITING_ON,
  parseCard,
  toPreview,
  type Card,
  type ColumnId,
  type WaitingOn,
} from "./columns";

const columnIds = COLUMNS.map((column) => column.id) as [ColumnId, ...ColumnId[]];
const threadIdSchema = z.string().regex(/^thr_[a-z0-9]+$/u);
const noteSchema = z
  .string()
  .max(500)
  .describe(
    `One line, in the user's language, up to ${NOTE_MAX} characters: what happens next and on whom it waits. E.g. "Waiting: your OK to deploy to production".`,
  );
const waitingOnSchema = z
  .enum(WAITING_ON)
  .describe('Who has the next move: "you" = the user, "agent" = an agent, "external" = someone outside (a colleague, a key, a payment).');

export const rpcContract = defineRpcContract({
  moveCard: {
    input: z.object({ threadId: threadIdSchema, column: z.enum(columnIds) }),
    output: z.null(),
  },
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
    // Use the same change notification for drag-and-drop and agent moves so
    // other windows and the sidebar can refresh without polling.
    async moveCard({ threadId, column }) {
      const clear = column === "done" ? ["note", "waitingOn", "failed"] : ["failed"];
      await patch(threadId, { column, movedAt: Date.now() }, clear);
      return null;
    },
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

  async function readCard(threadId: string): Promise<Card> {
    const { metadata } = await bb.sdk.threads.getPluginMetadata({ threadId });
    return parseCard(metadata);
  }

  async function patch(threadId: string, set: Record<string, string | number | boolean>, remove: string[] = []) {
    await bb.sdk.threads.updatePluginMetadata({ threadId, set, remove });
    bb.realtime.publish(CHANGED, { threadId });
  }

  /** Move a card. A missing note or waitingOn clears the old one: it described the previous state. */
  async function move(
    threadId: string,
    column: ColumnId,
    note?: string,
    waitingOn?: WaitingOn,
  ): Promise<string> {
    const set: Record<string, string | number | boolean> = { column, movedAt: Date.now() };
    const remove = ["failed"];
    const cleanNote = note?.trim().slice(0, NOTE_MAX);
    if (cleanNote) set.note = cleanNote;
    else remove.push("note");
    if (waitingOn) set.waitingOn = waitingOn;
    else remove.push("waitingOn");
    await patch(threadId, set, remove);
    const title = COLUMNS.find((c) => c.id === column)?.title ?? column;
    return `Card ${threadId} is now in "${title}"${cleanNote ? ` — ${cleanNote}` : ""}.`;
  }

  bb.agents.registerTool({
    name: "agent_kanban_move",
    description:
      "Move a thread's card on the Kanban board, with a one-line note on what happens next and who has the move. Defaults to your own thread.",
    instructions:
      "Every thread is a card on the Kanban board. Keep your own card current with agent_kanban_move, following the agent-kanban skill: when the state of your task changes, always with a note and waitingOn.",
    presentation: {
      label: { pending: "Moving Kanban card", completed: "Moved Kanban card" },
    },
    parameters: z.object({
      column: z.enum(columnIds),
      note: noteSchema.optional(),
      waitingOn: waitingOnSchema.optional(),
      threadId: threadIdSchema
        .optional()
        .describe("Another thread's id (thr_…); omit to move your own card."),
    }),
    execute: ({ column, note, waitingOn, threadId }, ctx) =>
      move(threadId ?? ctx.threadId, column, note, waitingOn),
  });

  // ponytail: tool on for every thread; gate by project here if a project wants no board.
  bb.agents.configure(() => ({ tools: ["agent_kanban_move"], skills: ["agent-kanban"] }));

  // A turn starts: an agent is on it, so the card is In progress, waiting on the
  // agent, and the note from the previous state goes. Done stays put: a "thanks"
  // after the end must not reopen the card.
  bb.events.on("thread.active", async ({ thread }) => {
    const card = await readCard(thread.id);
    if (card.column === "done") return;
    if (card.column === "in_progress" && card.waitingOn === "agent" && !card.failed) return;
    const set: Record<string, string | number | boolean> = { column: "in_progress", waitingOn: "agent" };
    if (card.column !== "in_progress") set.movedAt = Date.now();
    await patch(thread.id, set, ["note", "failed"]);
  });

  // A failure is the user's move, except on finished work: Done stays Done.
  bb.events.on("thread.failed", async ({ thread, error }) => {
    const card = await readCard(thread.id);
    if (card.column === "done") return;
    const note = `Failed: ${(error ?? "the turn stopped with an error").replace(/\s+/g, " ")}`.slice(0, NOTE_MAX);
    await patch(thread.id, { column: "review", movedAt: Date.now(), failed: true, waitingOn: "you", note });
  });

  // Only the preview: a failure mark is cleared by the next turn starting
  // (thread.active) or by a move, together with its note.
  bb.events.on("thread.idle", async ({ thread, lastAssistantText }) => {
    const preview = toPreview(lastAssistantText);
    if (preview) await patch(thread.id, { preview });
  });

  async function listThreads(projectId?: string) {
    const threads: Awaited<ReturnType<typeof bb.sdk.threads.list>> = [];
    for (let offset = 0; ; offset += 200) {
      const page = await bb.sdk.threads.list({ projectId, archived: false, limit: 200, offset });
      threads.push(...page);
      if (page.length < 200) break;
    }
    return threads;
  }

  async function readCards(threadIds: string[]): Promise<Map<string, Card>> {
    const cards = new Map<string, Card>();
    for (let i = 0; i < threadIds.length; i += 200) {
      const { threads: rows } = await bb.sdk.threads.experimental_listPluginMetadata({
        threadIds: threadIds.slice(i, i + 200),
      });
      for (const row of rows) cards.set(row.threadId, parseCard(row.metadata));
    }
    return cards;
  }

  // Threads that finished before this plugin was installed have no preview yet:
  // read their last reply once, one thread at a time. A thread with nothing to
  // show gets `previewChecked`, so it is not asked again on every load; later
  // replies arrive through thread.idle.
  bb.background.service("backfill-previews", {
    async start(signal) {
      try {
        const threads = await listThreads();
        const todo = new Set(threads.map((t) => t.id));
        for (let i = 0; i < threads.length; i += 200) {
          const { threads: rows } = await bb.sdk.threads.experimental_listPluginMetadata({
            threadIds: threads.slice(i, i + 200).map((t) => t.id),
          });
          for (const row of rows) {
            if (parseCard(row.metadata).preview || row.metadata.previewChecked === true) todo.delete(row.threadId);
          }
        }
        let filled = 0;
        for (const threadId of todo) {
          if (signal.aborted) break;
          try {
            const { output } = await bb.sdk.threads.output({ threadId, signal });
            const preview = toPreview(output);
            // thread.idle may have written a fresher preview while we waited.
            if (preview && !(await readCard(threadId)).preview) {
              await bb.sdk.threads.updatePluginMetadata({ threadId, set: { preview } });
              filled += 1;
            } else if (!preview) {
              await bb.sdk.threads.updatePluginMetadata({ threadId, set: { previewChecked: true } });
            }
          } catch {
            // The thread went away or has no turn to read: try again on a later load.
          }
        }
        if (filled > 0) {
          bb.log.info(`filled ${filled} card previews`);
          bb.realtime.publish(CHANGED, { backfill: filled });
        }
      } catch (cause) {
        if (!signal.aborted) bb.log.warn(`preview backfill stopped: ${String(cause)}`);
      }
      await new Promise<void>((resolve) => {
        if (signal.aborted) resolve();
        else signal.addEventListener("abort", () => resolve(), { once: true });
      });
    },
  });

  bb.cli.register(
    defineCli({
      name: "agent-kanban",
      summary: "Move thread cards on the Kanban board",
      commands: {
        board: cliCommand({
          summary: "Print a project's board: columns with card ids, dates, titles and notes, newest first",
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
            const threads = await listThreads(projectId);
            const cards = await readCards(threads.map((t) => t.id));
            threads.sort((a, b) => b.updatedAt - a.updatedAt);
            const out = COLUMNS.map((column) => {
              const inColumn = threads.filter((t) => (cards.get(t.id)?.column ?? "backlog") === column.id);
              const lines = inColumn.flatMap((t) => {
                const card = cards.get(t.id);
                const head = `  ${t.id}  ${new Date(t.updatedAt).toISOString().slice(0, 10)}  ${(t.title ?? "(untitled)").slice(0, 80)}`;
                const note = card?.note
                  ? [`      → ${card.note}${card.waitingOn ? ` [${card.waitingOn}]` : ""}`]
                  : [];
                return [head, ...note];
              });
              return [`${column.title} (${inColumn.length})`, ...lines].join("\n");
            });
            return { exitCode: 0, stdout: out.join("\n\n") };
          },
        }),
        move: cliCommand({
          summary: `Move a card to a column (${columnIds.join(", ")}) with a note on what happens next`,
          positionals: [
            { name: "column", description: columnIds.join(" | "), required: true },
          ],
          options: {
            thread: {
              type: "string",
              aliases: ["thread-id", "id"],
              description: "Thread id (thr_…); defaults to the calling thread",
            },
            note: {
              type: "string",
              description: `One line, up to ${NOTE_MAX} characters: what happens next and on whom it waits`,
            },
            "waiting-on": {
              type: "enum",
              values: [...WAITING_ON],
              aliases: ["waiting", "waitingOn"],
              description: "Who has the next move: you (the user), agent, external",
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
            const message = await move(
              threadId.data,
              column.data,
              input.options.note,
              input.options["waiting-on"] as WaitingOn | undefined,
            );
            return { exitCode: 0, stdout: message };
          },
        }),
      },
    }),
  );
}
