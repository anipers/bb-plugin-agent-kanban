# Agent Kanban for bb

See every [bb](https://getbb.app) thread as a card that says **what happens next** and **whose move it is**,
in **Backlog → In progress → Review → Done** — while agents move their own card as the work moves.

![Agent Kanban board](screenshots/board-dark.png)

- **Cards you can read.** A one-line note from the agent ("Waiting: your OK to deploy"), or the start of its last reply.
- **Your move first.** *Your move*, *Needs your answer* and *Failed* cards get a colored edge and rise to the top.
- **A short board.** Sub-threads fold into their parent, Done older than a week collapses, In progress cards idle for 5 days are marked *Stuck*.
- **Agents keep it current.** An `agent_kanban_move` tool and an `agent-kanban` skill; the board also moves cards when a turn starts or a thread fails.
- **Better titles.** ✨ on a card rewrites a vague title from the conversation.
- **Nothing to set up.** No database, no account, no external service: everything is stored on the threads.

## Install

In bb, open **Plugins**, search for **Agent Kanban** and install it. Or from a terminal:

```sh
bb plugin install git:https://github.com/anipers/bb-plugin-agent-kanban
```

Open **Board** in the left sidebar. Existing threads start in Backlog with a preview of their last reply;
new agent sessions start moving their cards right away.

Board opens on the project of the thread or new draft you came from. Each window remembers
its own choice. You can still pick another project at the top of the board.

## Optional sidebar

Open the Agent Kanban plugin settings and enable **Offer a Kanban thread list on this device**.
Reload the window and choose **Kanban** as the thread list in **Settings → Appearance**.
BB may pick it on reload if you use Automatic. The plugin never writes your provider setting.

Pick a project, then use **All**, **Backlog**, **In progress**, **Review** or **Done**.
The board and list share the project selection and the same cards. A tab only filters
the list. Click a row to open the thread, or use its context menu. To return to the
usual sidebar, choose **Thread list** in Appearance.

## The columns

| Column | When | Moved by |
|---|---|---|
| **Backlog** | The main task has not started: a plan or options wait for a go-ahead. | agent, you |
| **In progress** | Work runs, waits on someone, or ends with a list of next steps. | agent, you, the board when a turn starts |
| **Review** | The agent's part is done; the next move is yours. | agent, you, the board when a thread fails |
| **Done** | The task is delivered and the conversation reached a natural end. | agent, you |

The full rules agents follow are in [`skills/agent-kanban/SKILL.md`](skills/agent-kanban/SKILL.md).

## From a terminal

```sh
bb agent-kanban board [--project proj_…]       # print a project's board with notes
bb agent-kanban move review --note "Ready: check the banner on dev" --waiting-on you [--thread thr_…]
```

Inside a thread, both default to that thread and its project.

## Develop

```sh
npm install --include=dev
npm test             # card logic
bb plugin install .
bb plugin dev        # rebuild and reload on every save
```

`columns.ts` holds the card record and its rules, `server.ts` the agent tool, events and CLI, `app.tsx` the board.

## License

[MIT](LICENSE)
