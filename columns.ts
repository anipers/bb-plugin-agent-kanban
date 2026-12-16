/** Board columns, shared by server.ts and app.tsx. Order is left to right. */
export const COLUMNS = [
  { id: "backlog", title: "Backlog" },
  { id: "in_progress", title: "In progress" },
  { id: "review", title: "Review" },
  { id: "done", title: "Done" },
] as const;

export type ColumnId = (typeof COLUMNS)[number]["id"];

/** Realtime channel published after a card moves. */
export const MOVED = "card-moved";

/** Metadata is writable by any client or agent: accept only a known column. */
export function columnOf(metadata: unknown): ColumnId {
  const column = (metadata as { column?: unknown } | null)?.column;
  return COLUMNS.some((c) => c.id === column) ? (column as ColumnId) : "backlog";
}
