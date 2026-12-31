# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Stack

Electron desktop app, chosen by the owner: one codebase, double-click to run on Windows, Linux and macOS, no runtime to install. On Windows there is an installer that needs no administrator, and one file that runs without being installed. The interface is web technology inside the Electron window.

## Users

Anyone who uses Claude Code on their own computer, on Windows, Linux or macOS. Public from day one, so nothing may assume the reader already knows where Claude Code keeps its files.

The situation that brings them here is usually one of three: they renamed or moved a project folder and Claude has forgotten everything about it; they want a safe copy before a reboot, a new laptop or a risky change; or they want to see what Claude has actually written down and left lying around.

## Product Purpose

Claude Code keeps what it has learned about a project (memory notes, conversations, scratchpad files) outside the project, filed under a name derived from the folder's path. Change the path and the knowledge is still on disk but Claude no longer finds it.

Sienna shows that hidden state as projects and sessions, opens the text and images in it, backs it up and restores it, and re-files it when a project's folder changes. Success is: after a rename, a new session in the new folder starts with the old memory, and past conversations are listed for resuming.

## Positioning

It understands how Claude Code files things: the path-to-name rule, sub-folder projects, memory shared through links, the short and long scratchpad locations, which sessions are running right now. A file manager or a zip of `~/.claude` has none of that.

## Operating Context

- Data lives in `~/.claude` (or `CLAUDE_CONFIG_DIR`), `~/.claude.json`, and the system temp folder. The scratchpad is in the temp folder, which many systems empty at restart.
- Claude Code deletes transcripts and their scratchpads after a retention period, 30 days by default. It does not delete memory.
- Claude Code is often running while Sienna is open, and it writes to these files at any time.
- Real installations are large and uneven: one project can hold a gigabyte and 170 notes, another a single note.

## Capabilities and Constraints

- Browse projects, sessions, memory, scratchpad files; view text, Markdown, code, images and PDFs; search.
- Back up everything, one project, or one session to a single file; restore it to the same folder or to a different one, including on another computer.
- Move, copy or share a project's knowledge between folders.
- Never include login credentials in a backup.
- Never change a project that has a running session without saying so.
- Every change must be recoverable: a safety copy first, and the system trash instead of deletion.
- Works offline, no telemetry, no account. The only thing it uses the network for is a newer version of itself from GitHub Releases, as in OloPDF: it looks at the start and once a day, and where it can, it downloads and installs it. That can be switched off.
- Windows and macOS builds are produced but, for now, not run on real machines (owner's decision: local only).

## Brand Commitments

- Name: Sienna, chosen by the owner, with the subtitle "Scratchpad and memory manager for Claude Code". Always "for Claude Code", never presented as an Anthropic product, and no Anthropic or Claude logo.
- Accent `#D97757` is binding: the name refers to it.
- An OloPad product: free, listed on olopad.com beside OloTune and OloPort, builds published through GitHub Releases. It inherits OloPad's design system (operating screens: Switzer, tone-stepped dark surfaces, flat, 8px and 16px radii) with its own accent in place of OloPad cyan.
- Plain wording. Terms from Claude Code itself (memory, session, scratchpad) are used as they are and explained where they first appear.

## Evidence on Hand

- The owner's real Claude Code data on this machine, for testing only. It is private: never in screenshots, fixtures, docs or commits. Published screenshots use an invented sample library.
- Behaviour verified against the real CLI 2.1.355 with a local stand-in for the API, recorded in `docs/how-claude-stores-things.md`.
- No users, reviews, download counts or benchmarks exist. Do not invent any.

## Product Principles

1. Show the real thing. Actual notes, actual files, actual sizes, never a summary that hides what is on disk.
2. Say what will happen before it happens, item by item, and make it possible to go back.
3. The folder is the identity. Every screen makes clear which folder a piece of knowledge belongs to.
4. Leave Claude's files as Claude wrote them. Re-file, do not rewrite.
5. Refuse clearly rather than guess when the state is ambiguous.

## Accessibility & Inclusion

Full keyboard operation, visible focus, WCAG AA contrast (one dark theme, as in the OloPad design system), respects reduced motion.
