---
name: agent-kanban
description: Decide which Kanban column a thread's card belongs in (Backlog, In progress, Review, Done) and move it with agent_kanban_move or `bb agent-kanban move`. Use whenever your task changes state, at the end of a turn that finished, blocked or handed work back to the user, and when asked to sort or re-check the board.
---

# Kanban board

Every visible thread is a card on the Kanban board (the **Board** page in the bb
sidebar). The column is stored on the thread. A thread with no column shows in
Backlog. Keep your own card honest: the user plans the day from this board.

## How to move a card

- Tool: `agent_kanban_move` with `column` and, for another thread, `threadId`.
- CLI (works in any session, including ones started before the plugin):
  `bb agent-kanban move <backlog|in_progress|review|done> [--thread thr_…]`.
  Without `--thread` it moves the calling thread.

Move once per change of state, not on every turn. Moving is only a label: it
never stops, archives or deploys anything.

## Which column

Judge by where the conversation actually stopped, not by how much was done.

**done** — the task is fulfilled and the conversation reached a natural end:
- the user thanked you, accepted the result or closed the topic ("thanks, perfect", "ok, that's all");
- or your last message delivered the final result and nothing is left to do;
- or the user dropped the task ("never mind", "I don't like it") and you stopped.
Optional offers at the end ("I can also… if you want") do not keep a card open.
Never mark your own card done on your own judgement alone when the user has not
seen the result yet: that is review.

**review** — your part is finished and the only thing left is the user's:
- check the result (on dev, in a file, live in the app);
- give a yes/no on something already prepared ("deploy to production?", "clean up the duplicates?");
- pick from finished options (choose sound numbers, approve a ready text).

**in_progress** — the goal is not reached yet:
- the work stopped midway, or your message ends with a list of remaining steps
  or "next steps" tasks, whoever owns them;
- you are waiting for a deploy, a background run, a sibling thread or a timer;
- you are blocked by something external: a colleague's OK, a key, a balance, a login;
- you asked questions you need answered to continue work you already started.

**backlog** — the thread's main task has not started:
- only a proposal, plan or set of options waits for a go-ahead ("shall we?", "where do we start?");
- you asked what the task even is before doing anything;
- the thread is empty or failed before any work.

When two columns fit, pick the one that tells the user what they have to do:
review means "your move", in_progress means "the work still runs or is stuck",
backlog means "not started".

## Sorting many threads

When asked to sort or re-check the board, start with `bb agent-kanban board` (current
columns, newest first; `--project proj_…` for another project), then read each thread's end before
judging: `bb thread log <id> --limit 1` (last user message and your answer) and
`bb thread history <id> --json` (all user prompts). Decide by the rules above,
show the user the proposed columns grouped by column, and move cards only after
their OK.
