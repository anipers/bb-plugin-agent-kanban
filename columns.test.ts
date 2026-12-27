// Run: npm test  (node --experimental-strip-types --test)
import { test } from "node:test";
import assert from "node:assert/strict";
import { columnOf, groupCards, isOlderDone, isStale, parseCard, toPreview } from "./columns.ts";
import { projectFor, projectSelection } from "./project.ts";

const DAY = 86_400_000;

test("columnOf accepts only known columns", () => {
  assert.equal(columnOf({ column: "review" }), "review");
  assert.equal(columnOf({ column: "bogus" }), "backlog");
  assert.equal(columnOf(null), "backlog");
});

test("parseCard keeps valid fields and drops untrusted ones", () => {
  assert.deepEqual(
    parseCard({ column: "review", note: "  Waiting: your OK  ", waitingOn: "you", movedAt: 5, preview: "Done.", failed: true }),
    { column: "review", note: "Waiting: your OK", waitingOn: "you", movedAt: 5, preview: "Done.", failed: true },
  );
  assert.deepEqual(parseCard({ note: 42, waitingOn: "boss", movedAt: "yesterday", preview: "", failed: "yes" }), {
    column: "backlog",
    note: null,
    waitingOn: null,
    movedAt: null,
    preview: null,
    failed: false,
  });
  assert.equal(parseCard({ note: "x".repeat(500) }).note?.length, 140);
});

test("toPreview strips markdown and clamps length", () => {
  assert.equal(
    toPreview("**Done.** Deployed `v2` — see [the PR](https://x.y/1).\n\n- next: check dev"),
    "Done. Deployed v2 — see the PR. next: check dev",
  );
  assert.equal(toPreview("a ".repeat(300))?.length, 200);
  assert.ok(toPreview("a ".repeat(300))?.endsWith("…"));
  assert.equal(toPreview("   \n "), null);
  assert.equal(toPreview(null), null);
});

test("isStale flags in-progress cards untouched for more than 5 days", () => {
  const now = 100 * DAY;
  assert.equal(isStale("in_progress", now - 6 * DAY, null, now), true);
  assert.equal(isStale("in_progress", now - 6 * DAY, now - DAY, now), false); // moved recently
  assert.equal(isStale("in_progress", now - 2 * DAY, null, now), false);
  assert.equal(isStale("review", now - 30 * DAY, null, now), false);
});

test("isOlderDone hides Done cards quiet for more than 7 days", () => {
  const now = 100 * DAY;
  assert.equal(isOlderDone("done", now - 8 * DAY, null, now), true);
  assert.equal(isOlderDone("done", now - 8 * DAY, now - DAY, now), false);
  assert.equal(isOlderDone("in_progress", now - 80 * DAY, null, now), false);
});

test("opening Board with a project-less route keeps each window's last project", () => {
  const projects = [{ id: "a" }, { id: "b" }];
  const first = projectSelection();
  const second = projectSelection();
  first.pick("b");
  second.pick("a");
  first.pick(null);
  assert.equal(projectFor(projects, first.read(), null), "b");
  assert.equal(projectFor(projects, second.read(), null), "a");
  first.pick("a");
  assert.equal(projectFor([...projects].reverse(), first.read()), "a");
});

test("project selection handles late loading, removed projects and a cold start", () => {
  assert.equal(projectFor([], "a"), null);
  const projects = [{ id: "a" }, { id: "b" }];
  assert.equal(projectFor(projects, "removed", "b"), "b");
  assert.equal(projectFor(projects, "removed"), "a");
  assert.equal(projectFor(projects, null), "a");
});

test("filtering preserves order, includes unassigned roots in Backlog and follows moves", () => {
  const roots = [{ id: "inbox" }, { id: "first" }, { id: "second" }];
  const cards = new Map([
    ["first", { column: "review" as const }],
    ["second", { column: "review" as const }],
    ["child", { column: "done" as const }],
  ]);
  const before = groupCards(roots, cards);
  assert.deepEqual(before.all, roots);
  assert.deepEqual(before.backlog, [roots[0]]);
  assert.deepEqual(before.review, roots.slice(1));
  assert.deepEqual(before.done, []);
  cards.set("first", { column: "done" });
  const after = groupCards(roots, cards);
  assert.deepEqual(after.review, [roots[2]]);
  assert.deepEqual(after.done, [roots[1]]);
  assert.deepEqual(after.in_progress, []);
});
