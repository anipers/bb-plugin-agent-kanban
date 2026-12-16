## What you get

A **Board** page in the left sidebar with four columns: **Backlog**, **In
progress**, **Review** and **Done**. Every top-level thread of a project is a
card, and each card answers two questions at a glance:

- **What happens next.** A one-line note the agent writes when it moves the
  card ("Waiting: your OK to deploy to production"). Without a note, the card
  shows the start of the agent's last reply.
- **Whose move it is.** A badge: *Your move*, *Agent* or *Waiting on others*.
  Cards waiting on you get a colored edge and rise to the top of their column.

Threads that ask you a question are marked *Needs your answer*, failed threads
*Failed*, and an In progress card nobody touched for five days *Stuck*.
Sub-threads fold into their parent card instead of filling the board, and Done
cards older than a week collapse into one line. Pick the project at the top;
the list follows the order of projects in your sidebar.

## Agents keep it current

Agents get an `agent_kanban_move` tool and an `agent-kanban` skill with clear
rules: Review when their part is done and the next move is yours, In progress
while work runs or waits on someone, Done once the task is delivered and the
conversation reached a natural end, Backlog while nothing has started.

The board also moves cards on its own when an agent forgets: a turn starting
on a Backlog or Review card moves it to In progress, and a failed thread goes
to Review. Done cards are never reopened automatically.

## You stay in control

Drag a card to any column; click it to open the thread. The ✨ button on a card
rewrites a vague title from the conversation, using bb's own title service.
Moving a card is only a label: it never stops, archives or deploys anything.

From a terminal: `bb agent-kanban board` prints a project's board with notes,
and `bb agent-kanban move review --note "…" --waiting-on you` moves a card.

## How it works

Everything is stored on the threads themselves, in this plugin's metadata: no
database, no account, no external service. On first start the plugin reads
the last reply of your existing threads once to fill their previews. Agent
sessions that were already running get the tool and the skill when their
session next starts.
