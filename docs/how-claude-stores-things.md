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
| What is deleted by itself? | A conversation that nobody went on with for `cleanupPeriodDays`, 30 by default, and its scratchpad with it. It happens the next time Claude Code cleans up, not on the day. Not memory. Your system can empty the temp folder sooner, and on many a restart does. |

## What Sienna leaves alone

- **Login details.** `.credentials.json` is never read.
- **Paths inside conversations.** They still name the old folder after a move. Changing them would rewrite history, and resuming works without it.
- **Trust.** A copied or restored project does not take over "I trust this folder". Claude Code asks again.
- **Memory kept elsewhere.** If you set `autoMemoryDirectory`, notes live outside the folders above. Sienna says so, but does not manage them yet.
