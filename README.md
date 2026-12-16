# Agent Kanban for bb

See every [bb](https://getbb.app) thread as a card in **Backlog → In progress → Review → Done**,
while agents move their own card as the work moves.

- **One board per project.** A **Board** page in the sidebar, cards sorted by last activity, live status on each card.
- **Agents keep it current.** An `agent_kanban_move` tool and an `agent-kanban` skill tell agents which column fits and when to move.
- **You stay in control.** Drag cards between columns, click to open the thread.
- **Nothing to set up.** No database, no account, no external service: the column is stored on the thread itself.

## Install

In bb, open **Plugins**, search for **Agent Kanban** and install it. Or from a terminal:

```sh
bb plugin install git:https://github.com/anipers/bb-plugin-agent-kanban
```

Open **Board** in the left sidebar. Threads without a column start in Backlog;
new agent sessions start moving their cards right away.

## The columns

| Column | When |
|---|---|
| **Backlog** | The main task has not started: only a plan or options wait for a go-ahead. |
| **In progress** | The work runs, is stuck on something external, or ends with a list of next steps. |
| **Review** | The agent's part is done; the next move is yours — check a result, say yes or no. |
| **Done** | The task is delivered and the conversation reached a natural end. |

The full rules agents follow are in [`skills/agent-kanban/SKILL.md`](skills/agent-kanban/SKILL.md).

## From a terminal

```sh
bb agent-kanban board [--project proj_…]                                 # print a project's board
bb agent-kanban move <backlog|in_progress|review|done> [--thread thr_…]  # move a card
```

Inside a thread, both default to that thread and its project.

## Develop

```sh
npm install --include=dev
bb plugin install .
bb plugin dev        # rebuild and reload on every save
```

`columns.ts` holds the columns, `server.ts` the agent tool and CLI, `app.tsx` the board.

## License

[MIT](LICENSE)
