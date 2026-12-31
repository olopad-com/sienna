# Sienna

**Scratchpad and memory manager for Claude Code.**

Claude Code writes down what it learns about your project, keeps your conversations so you can resume them, and leaves scripts and pictures in a scratchpad. All of it is filed under your project folder's path. Rename the folder, and Claude starts from zero, although everything it learned is still on your disk.

Sienna shows you what is there, and makes it follow your project.

![Reconnecting a renamed project: the old and the new folder one above the other, and a list of what will be moved](docs/images/reconnect.png)

## What it does

- **Find anything.** One search over memory notes, conversations and files, in all your projects.
- **Read it properly.** Formatted notes that link to each other, and conversations with Claude's steps folded away and your own messages one key apart.
- **Browse the files.** Folders as they are on the disk, a gallery of every picture, video, sound and PDF, and the latest files of all projects by kind and by name.
- **See when files expire.** Files, conversations and projects say from when on they can be deleted by themselves, and by what, where that can be known. Sort the files by that, and what goes next is on top.
- **See what happens now.** Lists, numbers and the gallery follow the disk by themselves within a few seconds, also with tens of thousands of files.
- **Follow a log while it is written.** New lines appear by themselves, and wait below when you scroll up. Errors and warnings are counted and one click away. Files of a hundred megabytes open at once, because they are read in parts. CSV opens as a table.
- **Reconnect a renamed project.** Sienna notices when a project's folder is gone, suggests where it went, and moves notes, conversations, scratchpad and folder settings to the new place.
- **Start a new project from an old one.** Copy what Claude knows, or let two folders share one memory.
- **Back up and restore.** Everything, one project or one conversation, in a single file you can restore on another computer, to any folder.
- **Undo.** Every change is listed under *Changes* and can be taken back, also a week later: what Claude wrote since stays. If Sienna or the computer stops half-way, everything is put back at the next start. Nothing is deleted until you choose *Forget*.

| Gallery | Log |
| --- | --- |
| ![Every picture, video and sound of a conversation](docs/images/gallery.png) | ![A log with its errors marked, followed while it is written](docs/images/log.png) |

| Conversation | Search |
| --- | --- |
| ![A conversation with the files it left and its steps folded away](docs/images/conversation.png) | ![Search results beside an open memory note](docs/images/search.png) |

## Download

From the [latest release](https://github.com/olopad-com/sienna/releases/latest):

| System | File | How to start it | New versions |
| --- | --- | --- | --- |
| Windows 10 or 11 | `Sienna-Setup-…-windows-x64.exe` or `-arm64.exe` | Double-click. It installs Sienna for you alone, without an administrator, and opens it. | By themselves |
| Windows, without installing | `Sienna-Portable-…-windows-x64.exe` or `-arm64.exe` | Double-click. | Sienna tells you |
| macOS 13 or later | `Sienna-…-mac.dmg` | Drag Sienna into Applications. | Sienna tells you |
| Ubuntu, Debian | `Sienna-…-linux-amd64.deb` or `-arm64.deb` | `sudo apt install ./Sienna-…-linux-amd64.deb` | Sienna tells you |
| Other Linux | `Sienna-…-linux-x86_64.AppImage` or `-arm64.AppImage` | Make it executable, then double-click. | By themselves |

**By themselves** means: Sienna looks when it opens and once a day, downloads what changed, and puts it in place when you close it. *Restart to update* at the top does it at once. An AppImage takes the new version's name, unless you gave it a name without a version, such as `Sienna.AppImage`. What is new is in the [changelog](CHANGELOG.md).

**The first start shows a warning on Windows and macOS**, because Sienna is not signed with a paid certificate.

- **Windows:** choose *More info*, then *Run anyway*.
- **macOS:** try to open it once, then go to *System Settings → Privacy & Security* and choose *Open Anyway*.

Sienna works with the files Claude Code keeps on this computer. Chats on claude.ai are not among them.

## Move, copy or share?

| | Choose it when | What happens |
| --- | --- | --- |
| **Move** | You renamed or moved the folder | Notes, conversations, scratchpad and settings go to the new folder. Sub-folders too. |
| **Copy** | A new project starts from this one | The new folder gets what you tick: notes, conversations, settings. Each goes its own way from then on. Folders that share one memory go on sharing it, unless you tick the notes. Copy again later, and only what is new comes along. |
| **Share** | Two folders are really one project | One memory for both. What Claude learns in one, it knows in the other. |

Close Claude Code in that project before moving it. Sienna checks, and refuses while a session is open.

A change that takes longer shows how far it is, on every page. If you close the window before it is done, Sienna finishes it and tells you how it went the next time you open it.

## Good to know

- **Scratchpads are temporary.** They live in the system's temp folder. On macOS and many Linux systems a restart deletes them, and the system also deletes what was not used for some days; Sienna reads its rules and tells you. Claude Code deletes a conversation with its scratchpad once it was not used for 30 days, unless you set `cleanupPeriodDays`. Memory notes stay. Every date is the earliest one, as what deletes only comes by now and then. Going on with a conversation moves its date. Reading or changing a file only puts off the system, not Claude Code.
- **A backup is not encrypted.** It holds your conversations as they are. Your Claude login is never in it, but keys you typed into a conversation or into MCP settings are. It is an ordinary zip file with another ending.
- **Only restore settings from your own backups.** MCP servers, allowed tools and personal settings can start programs. Sienna shows what they would run, and leaves them out unless you tick the box.
- **Old paths inside conversations stay as they were.** After a move, a conversation may still mention the previous folder. It can be resumed all the same.
- **Privacy.** Nothing leaves your computer. Sienna uses the internet only for new versions of itself: it asks GitHub when it opens and once a day, without anything that would tell your computer from another. You can switch that off by clicking the name at the top left.

How Claude Code files all this, and how we checked it: [docs/how-claude-stores-things.md](docs/how-claude-stores-things.md).

## Build it yourself

Node 22 or later.

```sh
npm ci
npm run sample -- /tmp/sample   # an invented library to try it on; prints the command to start with
npm start                       # with your own library
npm run dist                    # packages for this system, in release/
```

The interface font, [Switzer](https://www.fontshare.com/fonts/switzer), is not in this repository, because its licence allows it inside an app but not in a repository. The first build fetches it from Fontshare.

| Check | Command |
| --- | --- |
| Types | `npm run check` |
| Moving, copying, restoring, undo | `npm test`, and `npm run test:electron` in Electron's own Node |
| Every change and undo, stopped at each single step | `npm run test:cuts` |
| The window, driven like a person would | `npm run build && npm run test:ui` |
| An older Sienna updates itself | `npm run build && npm run test:update` |
| The real Claude Code finds what Sienna moved | `npm run test:cli` (needs `claude`, but no account) |

### Make a new version

Write what is new under `## Next` in [CHANGELOG.md](CHANGELOG.md), and commit it. Then:

```sh
npm run release              # 1.0.0 becomes 1.0.1; or: npm run release -- minor, major, 1.2.3
```

That gives the version its number, commits, tags and pushes. GitHub then tests and packages it for the three systems and puts everything in a draft release. Nobody gets it until you publish that draft; from then on every Sienna finds it.

---

A free product by [OloPad](https://olopad.com), under the [MIT licence](LICENSE). The licences of the software inside are listed in the app: click *Sienna*, then *Show their licences*. Not made or endorsed by Anthropic. Claude and Claude Code are trademarks of Anthropic.
