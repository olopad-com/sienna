# How Claude Code stores what it knows

What Sienna relies on, and how each point was checked. Tested in December 2026 with Claude Code 2.1.355 on Linux, using throwaway folders and a stand-in for the Claude API. `npm run test:cli` repeats the important ones with the version you have.

## Where things are

| What | Where |
| --- | --- |
| Memory notes | `~/.claude/projects/<project>/memory/`, with `MEMORY.md` as the list Claude reads first |
| Conversations | `~/.claude/projects/<project>/<session id>.jsonl` |
| What a conversation needs to resume | `~/.claude/projects/<project>/<session id>/`, `~/.claude/file-history/<session id>/` |
| MCP servers, allowed tools, trust | `~/.claude.json`, under `projects`, by full folder path |
| Scratchpad | `<temp>/<project>/<session id>/scratchpad/` or `<temp>/s/<number>/scratchpad/` |
| Output of background commands and agents | `<temp>/<project>/<session id>/tasks/*.output`; that of an agent is a link to its own conversation |
| Long answers of tools, saved as files | `~/.claude/projects/<project>/<session id>/tool-results/` |
| Sessions open right now | `~/.claude/sessions/*.json` |

`CLAUDE_CONFIG_DIR` replaces `~/.claude`, and `.claude.json` then lives inside it. `<temp>` is `/tmp/claude-<user id>` on Linux, `/private/tmp/claude-<user id>` on macOS and `%TEMP%\claude` on Windows; `CLAUDE_CODE_TMPDIR` changes it.

## How a folder becomes a project name

Every character that is not an unaccented letter or a digit becomes `-`:

```
/home/anna/code/tide-clock  →  -home-anna-code-tide-clock
```

Names longer than 200 characters are cut there and end in `-` and a short hash of the whole path. Two folders can end up with the same name: `my.app` and `my-app` side by side are one project to Claude Code.

The number in the short scratchpad path is made from the session id: the first 8 bytes of its SHA-256, modulo 10¹², written with 12 digits.

## What we checked

| Question | Answer |
| --- | --- |
| Does a renamed folder keep its memory? | No. A new session there gets none of it. |
| Does it come back when the project folder is moved to the new name? | Yes: memory, `--resume` and `--continue`, without editing a single conversation. |
| Which folder does memory belong to? | The root of the git repository, also from a sub-folder or a worktree. Without git, the folder itself. |
| And conversations? | The folder Claude was started in. That is why Sienna also moves what is filed under sub-folders. |
| Can two projects share one memory? | Yes, if one `memory` folder is a link to the other. |
| Can a conversation be copied? | Yes, with a new session id everywhere inside the copy. Two projects must not write to one id. |
| What is deleted by itself? | A conversation nobody went on with, and its scratchpad with it. Not memory. More below. |

## What goes by itself, and when

Two things delete scratchpads, and neither says so. Sienna shows the earlier of their dates, always as "from": both come by now and then, and take what is due.

### Claude Code

Tested with 2.1.358 on Linux, with conversations and scratchpads of every age.

- A conversation can go `cleanupPeriodDays` × 24 hours after its `.jsonl` file last changed, 30 days by default. Dates inside it don't count. Its scratchpad, the output of its commands and its saved answers go with it, however new they are. A saved answer also goes by itself once it is that old.
- Going on with a conversation, or only resuming it, moves the date. Writing into its scratchpad does not, and neither does `--fork-session`.
- It happens when Claude Code cleans up: about 5 seconds into a `claude -p`, about 10 minutes after the first message in a terminal, later if it was done within the last 24 hours. If nobody starts Claude Code, nothing goes.
- The period is that of the folder Claude Code was started in, and it counts for **every** project: 5 days in one project's settings delete the conversations of all others after 5 days. Sienna takes the shortest it finds, and names the project. An organisation's settings go before all others, then those in `settings.local.json`, in the project, and your own.
- A period that is not a whole number from 1 up, or a settings file that is not valid JSON, stops the clean-up altogether. It does not fall back to 30 days.
- What was started or last continued in the Claude desktop app stays, unless `desktopSessionCleanupPeriodDays` or an organisation's `cleanupPeriodDays` is set.
- A scratchpad whose conversation is gone is left alone.

### Your system

| System | What it deletes in the temp folder |
| --- | --- |
| Linux with systemd | What was neither read nor changed for the time in the rules of `systemd-tmpfiles`, once a day. 10 days on Ubuntu since 25.10, Debian 13 when newly installed, Fedora, Arch and openSUSE Tumbleweed; 30 on Ubuntu 24.04. Older ones delete nothing by age. Sienna asks the system for its rules and for your own (`systemd-tmpfiles --cat-config`, also with `--user`), and goes by the shortest time where it isn't clear which of them count. |
| Other Linux | Not known. No date. |
| Linux in WSL | As that Linux does it. A restart is every start of it there, and Windows stops it when nothing runs in it. |
| macOS since 14 | What was neither read nor changed for four days, every night. In the folder of `$TMPDIR`, what was not read for three days. |
| Windows | Storage Sense and Disk Cleanup can, at no time that could be told. No date. |

A restart empties both folders on macOS, and `/tmp` on Linux where it is kept in memory or the rules say so. Tried on Ubuntu 26.04. How Sienna reads the rules was compared with what the programs of Ubuntu 22.04, 24.04 and 26.04 and of Debian 12 do with them. The rest comes from the packages of those systems and from Apple's published source, not from trying it.

Where the system deletes by age, reading counts as use: opening a file in Sienna puts that off, and so does a backup. It does not move the date of its conversation.

## What Sienna leaves alone

- **Login details.** `.credentials.json` is never read.
- **Paths inside conversations.** They still name the old folder after a move. Changing them would rewrite history, and resuming works without it.
- **Trust.** A copied or restored project does not take over "I trust this folder". Claude Code asks again.
- **Memory kept elsewhere.** If you set `autoMemoryDirectory`, notes live outside the folders above. Sienna says so, but does not manage them yet.
