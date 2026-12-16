// bb-plugin-agent-kanban — frontend. A "Board" page in the sidebar: one card per
// active thread of the chosen project, in the column stored in this plugin's
// thread metadata (no metadata = Backlog). Drag a card to move it; click it
// to open the thread. Agent moves arrive over realtime.
import { useCallback, useEffect, useMemo, useState } from "react";
import type { DragEvent } from "react";
import {
  definePluginApp,
  experimental_useSidebarThreads,
  useBbContext,
  useBbNavigate,
  useRealtime,
  useRpc,
  useSdk,
} from "@get-bb/plugin-sdk/app";
import type { PluginSidebarProject, PluginSidebarThread } from "@get-bb/plugin-sdk/app";
import { COLUMNS, MOVED, columnOf, type ColumnId } from "./columns";
import type { rpcContract } from "./server";
import { cn } from "@/lib/utils";

/** Columns for the given threads, read in batches of 200 (the API limit). */
function useColumns(threadIds: readonly string[]) {
  const sdk = useSdk();
  const [columns, setColumns] = useState<Map<string, ColumnId>>(new Map());
  const key = threadIds.join(",");
  const refetch = useCallback(async () => {
    const next = new Map<string, ColumnId>();
    for (let i = 0; i < threadIds.length; i += 200) {
      const { threads } = await sdk.threads.experimental_listPluginMetadata({
        threadIds: threadIds.slice(i, i + 200),
      });
      for (const t of threads) next.set(t.threadId, columnOf(t.metadata));
    }
    setColumns(next);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- key stands for threadIds
  }, [sdk, key]);
  useEffect(() => {
    void refetch();
  }, [refetch]);
  useRealtime(MOVED, () => void refetch());

  const move = useCallback(
    async (threadId: string, column: ColumnId) => {
      setColumns((prev) => new Map(prev).set(threadId, column));
      try {
        await sdk.threads.updatePluginMetadata({ threadId, set: { column } });
      } catch {
        void refetch(); // roll the optimistic move back to the server's truth
      }
    },
    [sdk, refetch],
  );
  return { columns, move };
}

const dateFormat = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short" });

function Card({ thread }: { thread: PluginSidebarThread }) {
  const navigate = useBbNavigate();
  const busy = ["starting", "active", "stopping"].includes(thread.status);
  return (
    <a
      href={thread.href}
      draggable
      onDragStart={(e) => {
        e.dataTransfer.setData("text/x-bb-thread", thread.id);
        e.dataTransfer.effectAllowed = "move";
      }}
      onClick={(e) => {
        e.preventDefault();
        navigate.toThread(thread.id);
      }}
      className="block cursor-grab rounded-md border border-border bg-card px-3 py-2 text-sm text-card-foreground shadow-sm hover:border-ring active:cursor-grabbing"
    >
      <div className="line-clamp-3 break-words">{thread.displayTitle}</div>
      <div className="mt-1 flex items-center gap-1.5 text-xs text-muted-foreground">
        {busy ? <span className="size-1.5 shrink-0 animate-pulse rounded-full bg-primary" /> : null}
        <time className="shrink-0 whitespace-nowrap" dateTime={new Date(thread.updatedAt).toISOString()}>
          {dateFormat.format(thread.updatedAt)}
        </time>
        {busy || thread.indicatorLabel ? (
          <span className="min-w-0 truncate">· {thread.indicatorLabel ?? "Working"}</span>
        ) : null}
      </div>
    </a>
  );
}

/**
 * Projects in the user's sidebar order: the groups as she dragged them in the
 * thread list (its `sectionOrder` preference, read through server.ts).
 * Projects the sidebar does not list (Personal) keep bb's order at the end.
 * `refresh` re-reads it; the page calls it when the project picker opens,
 * because another plugin's realtime signals do not reach this one.
 */
function useSidebarProjectOrder(projects: readonly PluginSidebarProject[]) {
  const rpc = useRpc<typeof rpcContract>();
  const [order, setOrder] = useState<string[]>([]);
  const refresh = useCallback(() => {
    rpc.call("projectOrder").then((r) => setOrder(r.projectIds), () => undefined);
  }, [rpc]);
  useEffect(refresh, [refresh]);
  const sorted = useMemo(() => {
    const rank = (id: string) => {
      const i = order.indexOf(id);
      return i === -1 ? Number.MAX_SAFE_INTEGER : i;
    };
    return [...projects].sort((a, b) => rank(a.id) - rank(b.id));
  }, [projects, order]);
  return { projects: sorted, refresh };
}

function Board() {
  const ctx = useBbContext();
  const { status, threads, projects: unordered } = experimental_useSidebarThreads();
  const { projects, refresh: refreshOrder } = useSidebarProjectOrder(unordered);
  const [picked, setPicked] = useState<string | null>(null);
  const projectId = picked ?? ctx.projectId ?? projects[0]?.id ?? null;
  const cards = useMemo(
    () =>
      threads
        .filter((t) => t.projectId === projectId && !t.isHidden && !t.isArchived)
        .sort((a, b) => b.updatedAt - a.updatedAt), // last activity, newest on top
    [threads, projectId],
  );
  const ids = useMemo(() => cards.map((t) => t.id), [cards]);
  const { columns, move } = useColumns(ids);
  const [over, setOver] = useState<ColumnId | null>(null);

  const drop = (column: ColumnId) => (e: DragEvent) => {
    e.preventDefault();
    setOver(null);
    const id = e.dataTransfer.getData("text/x-bb-thread");
    if (ids.includes(id)) void move(id, column);
  };

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col gap-3 px-4 pb-4 pt-3 md:px-5">
      <label className="flex items-center gap-2 text-sm text-muted-foreground">
        Project
        <select
          value={projectId ?? ""}
          onChange={(e) => setPicked(e.target.value)}
          onPointerDown={refreshOrder}
          onFocus={refreshOrder}
          className="rounded-md border border-input bg-background px-2 py-1 text-foreground"
        >
          {projects.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
        {status === "loading" ? <span>Loading…</span> : null}
      </label>
      <div className="grid min-h-0 flex-1 grid-cols-4 gap-3 overflow-x-auto">
        {COLUMNS.map((column) => {
          const inColumn = cards.filter((t) => (columns.get(t.id) ?? "backlog") === column.id);
          return (
            <section
              key={column.id}
              aria-label={column.title}
              onDragOver={(e) => {
                e.preventDefault();
                setOver(column.id);
              }}
              onDragLeave={() => setOver(null)}
              onDrop={drop(column.id)}
              className={cn(
                "flex min-h-0 min-w-48 flex-col rounded-lg border border-border bg-muted/40",
                over === column.id && "border-ring bg-muted",
              )}
            >
              <h2 className="flex items-center justify-between px-3 py-2 text-sm font-medium">
                {column.title}
                <span className="text-xs text-muted-foreground">{inColumn.length}</span>
              </h2>
              <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto px-2 pb-2">
                {inColumn.map((t) => (
                  <Card key={t.id} thread={t} />
                ))}
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
}

export default definePluginApp((app) => {
  app.slots.navPanel({
    id: "board",
    title: "Board",
    icon: "agent-kanban/board",
    path: "board",
    component: Board,
  });
});
