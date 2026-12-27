import { useId, useState } from "react";
import {
  experimental_ThreadActionsContextMenu as ContextMenu,
  experimental_ThreadStatusGlyph as Status,
  experimental_resolveThreadStatus as resolveStatus,
  experimental_useSidebarThreadSplit as useSplit,
  useBbNavigate,
  useSidebarThreadDraft,
  useSidebarThreadRowStatus,
  useSidebarThreadShortcut,
} from "@get-bb/plugin-sdk/app";
import type { PluginSidebarThread, PluginThreadListProps } from "@get-bb/plugin-sdk/app";
import { COLUMNS, groupCards, type Card, type ColumnId } from "./columns";
import { cn } from "@/lib/utils";

// Registration alone can change the list for users with BB's Automatic preference.
// Opt in before registering this exclusive slot. Never overwrite a provider choice.
const preference = "agent-kanban:offer-thread-list";
export function offerSidebar() {
  try {
    return window.localStorage.getItem(preference) === "yes";
  } catch {
    return false;
  }
}

export function SidebarSettings() {
  const [enabled, setEnabled] = useState(offerSidebar);
  const [error, setError] = useState(false);
  return (
    <div className="space-y-2 text-sm">
      <label className="flex items-center gap-2">
        <input type="checkbox" checked={enabled} onChange={(e) => {
          try {
            const next = e.target.checked;
            if (next) window.localStorage.setItem(preference, "yes");
            else window.localStorage.removeItem(preference);
            setEnabled(next);
            setError(false);
          } catch {
            setError(true);
          }
        }} />
        Offer a Kanban thread list on this device
      </label>
      <p className="text-xs text-muted-foreground">
        Reload this window after changing this option. Choose Kanban in Settings → Appearance.
        If your thread list is set to Automatic, BB may select it on reload.
      </p>
      {error && <p role="alert">Could not save this preference on this device.</p>}
    </div>
  );
}

type RowProps = Pick<PluginThreadListProps, "activeThreadId" | "onNavigate"> & {
  thread: PluginSidebarThread;
  childrenThreads: PluginSidebarThread[];
};

function Row({ thread, childrenThreads, activeThreadId, onNavigate }: RowProps) {
  const navigate = useBbNavigate();
  const shortcut = useSidebarThreadShortcut(thread.id);
  const { splitProps } = useSplit(thread.id);
  const active = thread.id === activeThreadId || childrenThreads.some(t => t.id === activeThreadId);
  const status = resolveStatus({
    thread,
    hiddenThreads: childrenThreads,
    ...useSidebarThreadDraft(thread.id),
    rowStatus: useSidebarThreadRowStatus(thread.id),
  });
  const environment = thread.environment?.id ? { ...thread.environment, id: thread.environment.id } : null;
  return (
    <ContextMenu thread={{ ...thread, environment }}>
      <a
        {...splitProps}
        data-sidebar-thread-id={thread.id}
        data-sidebar-thread-shortcut-target=""
        href={thread.href}
        aria-current={active ? "page" : undefined}
        aria-keyshortcuts={shortcut?.ariaKeyshortcuts}
        className={cn("flex items-center gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-muted",
          active && "bg-muted", thread.isUnread && "font-medium")}
        title={thread.displayTitle}
        onClick={(event) => {
          if (event.defaultPrevented || event.button !== 0 || event.altKey || event.shiftKey) return;
          event.preventDefault();
          navigate.toThread(thread.id, { split: event.metaKey || event.ctrlKey });
          onNavigate();
        }}
      >
        <span className="min-w-0 flex-1 truncate">{thread.displayTitle}</span>
        {shortcut && <span className="text-xs text-muted-foreground">{shortcut.label}</span>}
        {(status.indicator !== "none" || status.rowStatus) && (
          <span title={status.label ?? ""}>
            <Status size="compact" indicator={status.indicator} rowStatus={status.rowStatus} />
          </span>
        )}
      </a>
    </ContextMenu>
  );
}

const tabs = [{ id: "all", title: "All" }, ...COLUMNS] as const;

export function ColumnList({ roots, subThreads, cards, activeThreadId, onNavigate }: {
  roots: PluginSidebarThread[];
  subThreads: Map<string, PluginSidebarThread[]>;
  cards: ReadonlyMap<string, Card>;
} & Pick<PluginThreadListProps, "activeThreadId" | "onNavigate">) {
  const [filter, setFilter] = useState<"all" | ColumnId>("all");
  const panel = useId();
  const groups = groupCards(roots, cards);
  return (
    <>
      <div role="tablist" aria-label="Kanban columns"
        className="sticky top-0 z-10 flex gap-1 overflow-x-auto bg-sidebar py-1">
        {tabs.map(({ id, title }, index) => (
          <button
            key={id}
            type="button"
            role="tab"
            id={panel + "-" + id}
            aria-selected={filter === id}
            aria-controls={panel}
            tabIndex={filter === id ? 0 : -1}
            className={cn("flex flex-1 flex-col items-center whitespace-nowrap rounded-md px-1 py-1.5 text-xs hover:bg-muted",
              filter === id ? "bg-muted font-semibold" : "text-muted-foreground")}
            onClick={() => setFilter(id)}
            onKeyDown={(event) => {
              const n = tabs.length;
              const next = { ArrowRight: (index + 1) % n, ArrowLeft: (index + n - 1) % n, Home: 0, End: n - 1 }[event.key];
              if (next == null) return;
              event.preventDefault();
              setFilter(tabs[next].id);
              event.currentTarget.parentElement?.querySelectorAll("button")[next]?.focus();
            }}
          >
            <span>{title}</span>
            <span className="tabular-nums">{groups[id].length}</span>
          </button>
        ))}
      </div>
      <div id={panel} role="tabpanel" aria-labelledby={panel + "-" + filter}>
        {groups[filter].length === 0 && <p className="px-2 py-3 text-xs text-muted-foreground">No threads</p>}
        {groups[filter].map(thread => (
          <Row key={thread.id} thread={thread} childrenThreads={subThreads.get(thread.id) ?? []}
            activeThreadId={activeThreadId} onNavigate={onNavigate} />
        ))}
      </div>
    </>
  );
}
