# Backlog

What Sienna should do one day, in no order. Whatever is done leaves this list.

## Show background workflows and their own output

Claude Code can run a workflow in the background: a script that gives work to several agents. Sienna should show which ones ran or are running, and what each of them brought back.

What is on the disk, seen with Claude Code in December 2026, in a project's folder below `~/.claude/projects`:

- `<session>/workflows/wf_….json`: one run. Name, summary, status (`completed` and `killed` were seen), start, duration, phases, number of agents, tokens and tool calls, log lines, and the result.
- `<session>/workflows/scripts/<name>-wf_….js`: the script that was run.
- `<session>/subagents/workflows/wf_…/journal.jsonl`: a line when an agent starts and one with its result.
- `<session>/subagents/workflows/wf_…/agent-….jsonl` and `.meta.json`: the whole conversation of each agent, and what it was for.

To find out first:

- Whether `wf_….json` is there while a workflow still runs, or whether only the journal says how far it is.
- Whether they belong to the conversation that started them, to a kind of their own in the menu, or to both.
- Whether agents and commands that run in the background without a workflow belong in the same list.
