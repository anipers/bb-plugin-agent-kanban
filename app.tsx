// bb-plugin-agent-kanban — frontend. A "Board" page in the sidebar: one card per
// top-level thread of the chosen project, in the column stored in this plugin's
// thread metadata (no metadata = Backlog). Each card answers "what is this and
// who has the move": the agent's note (or its last reply), a badge for whose
// move it is, attention marks, and sub-threads folded inside the parent.
// Drag a card to move it; click it to open the thread.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { DragEvent, MouseEvent, ReactNode } from "react";
import {
  definePluginApp,
  experimental_useSidebarThreads,
  useBbContext,
  useBbNavigate,
  useComposer,
  useRealtime,
  useRpc,
  useSdk,
} from "@get-bb/plugin-sdk/app";
import type { PluginSidebarProject, PluginSidebarThread, PluginThreadListProps } from "@get-bb/plugin-sdk/app";
import {
  CHANGED,
  COLUMNS,
  daysSince,
  isOlderDone,
  isStale,
  parseCard,
  type Card,
  type ColumnId,
} from "./columns";
import type { rpcContract } from "./server";
import { ColumnList, offerSidebar, SidebarSettings } from "./sidebar";
import { projectFor, projectSelection } from "./project";
import { cn } from "@/lib/utils";

const EMPTY_CARD: Card = parseCard(null);

/** Card records for the given threads, read in batches of 200 (the API limit). */
function useCards(threadIds: readonly string[]) {
  const sdk = useSdk();
  const rpc = useRpc<typeof rpcContract>();
  const [cards, setCards] = useState<Map<string, Card>>(new Map());
  // Sorted, so threads reshuffling by activity do not refetch every card.
  const key = [...threadIds].sort().join(",");
  // Only the latest request may land: an older response must not undo a newer move.
  const latest = useRef(0);
  const refetch = useCallback(async () => {
    const request = ++latest.current;
    const ids = key === "" ? [] : key.split(",");
    const next = new Map<string, Card>();
    for (let i = 0; i < ids.length; i += 200) {
      const { threads } = await sdk.threads.experimental_listPluginMetadata({ threadIds: ids.slice(i, i + 200) });
      for (const t of threads) next.set(t.threadId, parseCard(t.metadata));
    }
    if (request === latest.current) setCards(next);
  }, [sdk, key]);
  useEffect(() => {
    void refetch();
  }, [refetch]);
  useRealtime(CHANGED, () => void refetch());

  /** A drag is the user's own move: the old note stays unless the card is finished. */
  const move = useCallback(
    async (threadId: string, column: ColumnId) => {
      const movedAt = Date.now();
      latest.current += 1; // a refetch already in flight must not overwrite this move
      setCards((prev) => {
        const card = { ...(prev.get(threadId) ?? EMPTY_CARD), column, movedAt, failed: false };
        if (column === "done") Object.assign(card, { note: null, waitingOn: null });
        return new Map(prev).set(threadId, card);
      });
      try {
        await rpc.call("moveCard", { threadId, column });
      } catch {
        void refetch(); // roll back a failed drag, successful writes publish CHANGED
      }
    },
    [rpc, refetch],
  );
  return { cards, move };
}

const dateFormat = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short" });
const BUSY = new Set(["starting", "active", "stopping"]);

type Tone = "you" | "alert" | "warn" | "muted";
const TONES: Record<Tone, string> = {
  you: "bg-sky-500/15 text-sky-700 dark:text-sky-300",
  alert: "bg-destructive/15 text-destructive",
  warn: "bg-amber-500/15 text-amber-700 dark:text-amber-400",
  muted: "bg-muted text-muted-foreground",
};

function Badge({ tone, children }: { tone: Tone; children: ReactNode }) {
  return (
    <span className={cn("whitespace-nowrap rounded px-1.5 py-0.5 font-medium", TONES[tone])}>{children}</span>
  );
}

const WAITING_LABEL = { you: "Your move", agent: "Agent", external: "Waiting on others" } as const;

/** Clicks on links, buttons and the sub-thread list do their own thing. */
function fromControl(e: MouseEvent): boolean {
  return (e.target as HTMLElement).closest("a, button, summary, details") !== null;
}

function TitleButton({ threadId }: { threadId: string }) {
  const sdk = useSdk();
  const [busy, setBusy] = useState(false);
  return (
    <button
      type="button"
      disabled={busy}
      title="Rewrite the title from the conversation"
      aria-label="Rewrite the title from the conversation"
      onClick={() => {
        setBusy(true);
        sdk.threads
          .experimental_regenerateTitle({ threadId })
          .catch(() => undefined) // the old title stays
          .finally(() => setBusy(false));
      }}
      className={cn(
        "shrink-0 rounded px-1 text-xs opacity-0 transition-opacity hover:bg-muted focus-visible:opacity-100 group-hover:opacity-100",
        busy && "animate-pulse opacity-100",
      )}
    >
      ✨
    </button>
  );
}

/** What on a card (or inside its sub-threads) needs the user. */
interface Attention {
  needsAnswer: boolean;
  subNeedsAnswer: boolean;
  subFailed: boolean;
  unread: boolean;
}

function attentionOf(
  thread: PluginSidebarThread,
  subThreads: PluginSidebarThread[],
  cards: Map<string, Card>,
): Attention {
  return {
    needsAnswer: thread.hasPendingInteraction,
    subNeedsAnswer: subThreads.some((t) => t.hasPendingInteraction),
    subFailed: subThreads.some((t) => cards.get(t.id)?.failed === true),
    unread: thread.isUnread || subThreads.some((t) => t.isUnread),
  };
}

/** Attention first (a question waiting, a failure, your move, unread), then the latest activity. */
function rank(card: Card, a: Attention): number {
  if (a.needsAnswer || a.subNeedsAnswer) return 0;
  if (card.failed || a.subFailed) return 1;
  if (card.waitingOn === "you" && card.column !== "done") return 2;
  if (a.unread) return 3;
  return 4;
}

function ThreadCard({
  thread,
  card,
  attention: a,
  subThreads,
  now,
}: {
  thread: PluginSidebarThread;
  card: Card;
  attention: Attention;
  subThreads: PluginSidebarThread[];
  now: number;
}) {
  const navigate = useBbNavigate();
  const busy = BUSY.has(thread.status);
  const alert = a.needsAnswer || a.subNeedsAnswer || card.failed || a.subFailed;
  const stale = isStale(card.column, thread.updatedAt, card.movedAt, now);
  const yourMove = alert || (card.waitingOn === "you" && card.column !== "done");
  const working = subThreads.filter((t) => BUSY.has(t.status)).length;
  /** A plain click opens the thread in place; cmd/ctrl/shift-clicks keep the browser's behaviour. */
  const open = (e: MouseEvent, id: string) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
    e.preventDefault();
    navigate.toThread(id);
  };
  return (
    <div
      draggable
      onDragStart={(e) => {
        e.dataTransfer.setData("text/x-bb-thread", thread.id);
        e.dataTransfer.effectAllowed = "move";
      }}
      onClick={(e) => {
        if (!fromControl(e)) navigate.toThread(thread.id);
      }}
      className={cn(
        "group cursor-grab rounded-lg border border-border bg-card px-3 py-2.5 text-sm text-card-foreground shadow-sm transition-colors hover:border-ring active:cursor-grabbing",
        yourMove && "border-l-[3px]",
        yourMove && (alert ? "border-l-destructive" : "border-l-sky-500"),
      )}
    >
      <div className="flex items-start gap-1.5">
        {a.unread ? (
          <span aria-label="Unread" className="mt-1.5 size-2 shrink-0 rounded-full bg-primary" />
        ) : null}
        <a
          href={thread.href}
          draggable={false}
          onClick={(e) => open(e, thread.id)}
          className={cn(
            "line-clamp-2 min-w-0 flex-1 break-words leading-snug hover:underline",
            thread.isUnread ? "font-semibold" : "font-medium",
          )}
        >
          {thread.displayTitle}
        </a>
        <TitleButton threadId={thread.id} />
      </div>

      {card.note ? (
        <p className="mt-1.5 line-clamp-2 break-words text-xs leading-snug text-foreground/85">→ {card.note}</p>
      ) : card.preview ? (
        <p className="mt-1.5 line-clamp-2 break-words text-xs leading-snug text-muted-foreground">{card.preview}</p>
      ) : null}

      <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[11px]">
        {a.needsAnswer ? <Badge tone="alert">Needs your answer</Badge> : null}
        {!a.needsAnswer && a.subNeedsAnswer ? <Badge tone="alert">Sub-thread needs you</Badge> : null}
        {card.failed ? <Badge tone="alert">Failed</Badge> : null}
        {!card.failed && a.subFailed ? <Badge tone="alert">Sub-thread failed</Badge> : null}
        {!alert && card.waitingOn && card.column !== "done" ? (
          <Badge tone={card.waitingOn === "you" ? "you" : "muted"}>{WAITING_LABEL[card.waitingOn]}</Badge>
        ) : null}
        {stale ? (
          <Badge tone="warn">Stuck {daysSince(Math.max(thread.updatedAt, card.movedAt ?? 0), now)}d</Badge>
        ) : null}
        {busy ? (
          <span className="flex items-center gap-1 text-muted-foreground">
            <span className="size-1.5 animate-pulse rounded-full bg-primary" />
            Working
          </span>
        ) : null}
        <time
          className="ml-auto shrink-0 whitespace-nowrap text-muted-foreground"
          dateTime={new Date(thread.updatedAt).toISOString()}
        >
          {dateFormat.format(thread.updatedAt)}
        </time>
      </div>

      {subThreads.length > 0 ? (
        <details className="mt-2 border-t border-border pt-1.5 text-xs text-muted-foreground">
          <summary className="cursor-pointer select-none">
            {subThreads.length} sub-thread{subThreads.length === 1 ? "" : "s"}
            {working > 0 ? ` · ${working} working` : ""}
          </summary>
          <ul className="mt-1 space-y-0.5">
            {subThreads.map((t) => (
              <li key={t.id} className="flex items-center gap-1.5">
                {BUSY.has(t.status) ? (
                  <span className="size-1.5 shrink-0 animate-pulse rounded-full bg-primary" />
                ) : (
                  <span className="size-1.5 shrink-0 rounded-full bg-border" />
                )}
                <a
                  href={t.href}
                  draggable={false}
                  onClick={(e) => open(e, t.id)}
                  className={cn("truncate hover:underline", t.hasPendingInteraction && "text-destructive")}
                >
                  {t.displayTitle}
                </a>
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </div>
  );
}

/**
 * Projects in the user's sidebar order: the groups as dragged in the thread
 * list (its `sectionOrder` preference, read through server.ts). Projects the
 * sidebar does not list (Personal) keep bb's order at the end. `refresh`
 * re-reads it; the page calls it when the project picker opens, because
 * another plugin's realtime signals do not reach this one.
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

/** Top-level threads with their sub-threads (any depth) folded under them. */
function groupByRoot(threads: PluginSidebarThread[]) {
  const byId = new Map(threads.map((t) => [t.id, t]));
  /** Walks up to the topmost visible ancestor; a parent cycle stops where it repeats. */
  const rootOf = (t: PluginSidebarThread) => {
    const seen = new Set([t.id]);
    let current = t;
    for (;;) {
      const parent = current.parentThreadId ? byId.get(current.parentThreadId) : undefined;
      if (!parent || seen.has(parent.id)) return current;
      seen.add(parent.id);
      current = parent;
    }
  };
  const subThreads = new Map<string, PluginSidebarThread[]>();
  const roots: PluginSidebarThread[] = [];
  for (const t of threads) {
    const root = rootOf(t);
    if (root === t) roots.push(t);
    else subThreads.set(root.id, [...(subThreads.get(root.id) ?? []), t]);
  }
  return { roots, subThreads };
}

const selection = projectSelection();

// Remember the source before opening the panel. Its own route often has no projectId.
function FollowProject() {
  const { projectId, threadId } = useBbContext();
  useLayoutEffect(() => selection.pick(projectId), [projectId, threadId]);
  return null;
}

// Changing the New thread picker does not necessarily change the route.
function FollowDraftProject() {
  const { scope } = useComposer();
  const { threadId } = useBbContext();
  const projectId = scope.kind === "new-thread" && !threadId ? scope.projectId : null;
  useLayoutEffect(() => selection.pick(projectId), [projectId]);
  return null;
}

function useProjectCards() {
  const ctx = useBbContext();
  const { status, threads, projects: unordered } = experimental_useSidebarThreads();
  const { projects, refresh: refreshOrder } = useSidebarProjectOrder(unordered);
  const remembered = useSyncExternalStore(selection.subscribe, selection.read);
  const projectId = projectFor(projects, remembered, ctx.projectId);
  const visible = useMemo(
    () => threads.filter((t) => t.projectId === projectId && !t.isHidden && !t.isArchived),
    [threads, projectId],
  );
  const { roots, subThreads } = useMemo(() => groupByRoot(visible), [visible]);
  // Sub-threads' records too: a failed sub-thread shows on its parent card.
  const allIds = useMemo(() => visible.map((t) => t.id), [visible]);
  const { cards, move } = useCards(allIds);
  return { status, projects, projectId, refreshOrder, cards, move, roots, subThreads };
}

function Sidebar({ activeThreadId, onNavigate }: PluginThreadListProps) {
  const { projects, projectId, refreshOrder, cards, roots, subThreads } = useProjectCards();
  const sorted = useMemo(() => [...roots].sort((a, b) =>
    Number(b.isPinned) - Number(a.isPinned) || b.updatedAt - a.updatedAt), [roots]);
  return (
    <div className="min-w-0 px-1">
      <select aria-label="Project" value={projectId ?? ""} onChange={event => selection.pick(event.target.value)}
        onPointerDown={refreshOrder} onFocus={refreshOrder}
        className="w-full rounded-md border border-input bg-background px-2 py-1 text-sm">
        {projects.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
      </select>
      <ColumnList key={projectId} roots={sorted} subThreads={subThreads} cards={cards}
        activeThreadId={activeThreadId} onNavigate={onNavigate} />
    </div>
  );
}

function Board() {
  const { status, projects, projectId, refreshOrder, cards, move, roots, subThreads } = useProjectCards();
  const ids = useMemo(() => roots.map((t) => t.id), [roots]);
  const [over, setOver] = useState<ColumnId | null>(null);
  const [showOlderDone, setShowOlderDone] = useState(false);
  const now = Date.now();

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
          onChange={(e) => selection.pick(e.target.value)}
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
          const inColumn = roots
            .map((t) => {
              const subs = subThreads.get(t.id) ?? [];
              const card = cards.get(t.id) ?? EMPTY_CARD;
              return { thread: t, card, subs, attention: attentionOf(t, subs, cards) };
            })
            .filter(({ card }) => card.column === column.id)
            .sort(
              (a, b) =>
                rank(a.card, a.attention) - rank(b.card, b.attention) || b.thread.updatedAt - a.thread.updatedAt,
            );
          const older = inColumn.filter(({ thread, card }) => isOlderDone(card.column, thread.updatedAt, card.movedAt, now));
          const shown = showOlderDone ? inColumn : inColumn.filter((c) => !older.includes(c));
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
                "flex min-h-0 min-w-56 flex-col rounded-xl border border-border bg-muted/40",
                over === column.id && "border-ring bg-muted",
              )}
            >
              <h2 className="flex items-center justify-between px-3 py-2.5 text-sm font-semibold">
                {column.title}
                <span className="rounded-full bg-muted px-2 text-xs font-medium text-muted-foreground">
                  {inColumn.length}
                </span>
              </h2>
              <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto px-2 pb-2">
                {shown.map(({ thread, card, subs, attention }) => (
                  <ThreadCard
                    key={thread.id}
                    thread={thread}
                    card={card}
                    attention={attention}
                    subThreads={subs}
                    now={now}
                  />
                ))}
                {older.length > 0 ? (
                  <button
                    type="button"
                    onClick={() => setShowOlderDone((v) => !v)}
                    className="rounded-md px-2 py-1.5 text-left text-xs text-muted-foreground hover:bg-muted"
                  >
                    {showOlderDone ? "Hide older" : `${older.length} more — older than a week ▸`}
                  </button>
                ) : null}
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
}

export default definePluginApp((app) => {
  app.slots.experimental_appOverlay({ id: "follow-project", component: FollowProject });
  app.composer.customize({
    id: "follow-draft",
    scopes: ["new-thread"],
    banners: [{ id: "project", chrome: "bare", component: FollowDraftProject }],
  });
  app.slots.settingsSection({ id: "sidebar", title: "Sidebar", component: SidebarSettings });
  if (offerSidebar()) {
    app.slots.experimental_threadList({
      id: "columns",
      title: "Kanban",
      description: "Filter project threads by board column",
      component: Sidebar,
    });
  }
  app.slots.navPanel({
    id: "board",
    title: "Board",
    icon: "agent-kanban/board",
    path: "board",
    component: Board,
  });
});
