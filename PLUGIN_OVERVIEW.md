## What you get

A **Board** page in the left sidebar. Every active thread of a project is a
card in one of four columns: **Backlog**, **In progress**, **Review** and
**Done**. Inside a column the most recently active thread is on top, with its
date and whether an agent is working on it right now. Pick the project at the
top; the list follows the order of projects in your sidebar.

## Agents keep it current

Agents get an `agent_kanban_move` tool and an `agent-kanban` skill with clear rules:

- **In progress** while the work runs, is stuck, or ends with a list of next steps;
- **Review** when their part is finished and the next move is yours: check a result, say yes or no;
- **Done** once the task is delivered and the conversation reached a natural end;
- **Backlog** while the main task has not started.

So the board answers one question at a glance: what waits on me?

## You stay in control

Drag a card to any column. A click opens the thread. Moving a card is only a
label: it never stops, archives or deploys anything.

From a terminal or an older agent session:

- `bb agent-kanban board` prints the board of a project;
- `bb agent-kanban move review --thread thr_…` moves a card.

## How it works

The column is stored on the thread itself, in this plugin's metadata. There
is no database, no account and no external service. Threads without a column
show in Backlog. Agent sessions that were already running pick up the tool
and the skill when their session next starts.
