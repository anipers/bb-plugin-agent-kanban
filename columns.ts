/**
 * Board columns and the card record, shared by server.ts and app.tsx.
 * A card lives in this plugin's metadata namespace on the thread:
 * { column, note?, waitingOn?, movedAt?, preview?, failed? }.
 * Any client or agent can write that namespace, so everything is parsed here.
 */
export const COLUMNS = [
  { id: "backlog", title: "Backlog" },
  { id: "in_progress", title: "In progress" },
  { id: "review", title: "Review" },
  { id: "done", title: "Done" },
] as const;

export type ColumnId = (typeof COLUMNS)[number]["id"];

/** Who has the next move on a card. */
export const WAITING_ON = ["you", "agent", "external"] as const;
export type WaitingOn = (typeof WAITING_ON)[number];

export const NOTE_MAX = 140;
export const PREVIEW_MAX = 200;
/** An In progress card untouched this long gets a "stuck" mark. */
export const STALE_DAYS = 5;
/** Done cards quiet this long fold into "older". */
export const DONE_VISIBLE_DAYS = 7;
const DAY = 86_400_000;

/** Realtime channel published after any card change. */
export const CHANGED = "card-changed";

export interface Card {
  column: ColumnId;
  note: string | null;
  waitingOn: WaitingOn | null;
  movedAt: number | null;
  preview: string | null;
  failed: boolean;
}

export function columnOf(metadata: unknown): ColumnId {
  const column = (metadata as { column?: unknown } | null)?.column;
  return COLUMNS.some((c) => c.id === column) ? (column as ColumnId) : "backlog";
}

function text(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed.slice(0, max);
}

export function parseCard(metadata: unknown): Card {
  const m = (metadata ?? {}) as Record<string, unknown>;
  return {
    column: columnOf(m),
    note: text(m.note, NOTE_MAX),
    waitingOn: WAITING_ON.includes(m.waitingOn as WaitingOn) ? (m.waitingOn as WaitingOn) : null,
    movedAt: typeof m.movedAt === "number" && Number.isFinite(m.movedAt) ? m.movedAt : null,
    preview: text(m.preview, PREVIEW_MAX),
    failed: m.failed === true,
  };
}

/** An agent reply as one plain line: markdown marks dropped, clamped with "…". */
export function toPreview(reply: string | null | undefined): string | null {
  if (!reply) return null;
  const plain = reply
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/[*_`#>]+/g, "")
    .replace(/^\s*(?:[-+]|\d+\.)\s+/gm, "")
    .replace(/\s+/g, " ")
    .trim();
  if (plain === "") return null;
  return plain.length <= PREVIEW_MAX ? plain : `${plain.slice(0, PREVIEW_MAX - 1).trimEnd()}…`;
}

/** Last sign of life on a card: the thread's activity or the last move. */
function lastTouch(updatedAt: number, movedAt: number | null): number {
  return Math.max(updatedAt, movedAt ?? 0);
}

export function isStale(column: ColumnId, updatedAt: number, movedAt: number | null, now: number): boolean {
  return column === "in_progress" && now - lastTouch(updatedAt, movedAt) > STALE_DAYS * DAY;
}

export function isOlderDone(column: ColumnId, updatedAt: number, movedAt: number | null, now: number): boolean {
  return column === "done" && now - lastTouch(updatedAt, movedAt) > DONE_VISIBLE_DAYS * DAY;
}

/** Whole days since a timestamp, for "9d here". */
export function daysSince(ts: number, now: number): number {
  return Math.floor((now - ts) / DAY);
}

/** One root per card, in the order supplied by the sidebar. */
export function groupCards<T extends { id: string }>(roots: T[], cards: ReadonlyMap<string, Pick<Card, "column">>) {
  const groups: Record<"all" | ColumnId, T[]> = {
    all: roots, backlog: [], in_progress: [], review: [], done: [],
  };
  for (const root of roots) groups[cards.get(root.id)?.column ?? "backlog"].push(root);
  return groups;
}
