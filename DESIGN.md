---
name: Sienna
description: A quiet workbench for finding, keeping and moving what Claude Code wrote down
colors:
  sienna: "#d97757"
  sienna-light: "#e58b6d"
  on-sienna: "#1c0c05"
  chosen: "#43291f"
  chosen-soft: "#e2c4b8"
  ground: "#08090c"
  well: "#0c0f13"
  surface: "#12161b"
  page: "#1f252c"
  raised: "#2b323b"
  hover: "#363f49"
  rule: "#424c57"
  ink: "#f1f4f6"
  ink-reading: "#dce1e6"
  ink-soft: "#b6bec6"
  ink-muted: "#9aa3ac"
  ink-off: "#7c858e"
  live: "#4fe08c"
  live-deep: "#15302a"
  warn: "#f2b95e"
  warn-deep: "#2e2512"
  danger: "#ff5d6c"
  danger-light: "#ff7884"
  danger-soft: "#ff9aa3"
  danger-deep: "#3a1d23"
  about: "#86e0e8"
  you: "#5fb4f5"
  how: "#d8b2f2"
  where: "#d6e2f0"
  talk: "#a9bccf"
  media: "#f48dc0"
  code: "#bcd96f"
  log: "#6fb9a8"
  data: "#9793f2"
  document: "#dcd2bb"
  folder: "#c9a98a"
  asleep: "#a29688"
typography:
  headline:
    fontFamily: "Switzer, system-ui, sans-serif"
    fontSize: "28px"
    fontWeight: 700
    lineHeight: 1.15
    letterSpacing: "-0.03em"
  path:
    fontFamily: "Switzer, system-ui, sans-serif"
    fontSize: "21px"
    fontWeight: 400
    lineHeight: 1.35
    letterSpacing: "-0.02em"
  title:
    fontFamily: "Switzer, system-ui, sans-serif"
    fontSize: "18px"
    fontWeight: 700
    lineHeight: 1.3
    letterSpacing: "-0.015em"
  reading:
    fontFamily: "Switzer, system-ui, sans-serif"
    fontSize: "16px"
    fontWeight: 400
    lineHeight: 1.6
  body:
    fontFamily: "Switzer, system-ui, sans-serif"
    fontSize: "15px"
    fontWeight: 400
    lineHeight: 1.5
  label:
    fontFamily: "Switzer, system-ui, sans-serif"
    fontSize: "14px"
    fontWeight: 500
    lineHeight: 1.5
  code:
    fontFamily: "ui-monospace, SF Mono, Cascadia Mono, JetBrains Mono, DejaVu Sans Mono, monospace"
    fontSize: "14px"
    fontWeight: 400
    lineHeight: 1.5
rounded:
  inline: "4px"
  small: "6px"
  row: "8px"
  toast: "12px"
  panel: "16px"
spacing:
  row-gap: "4px"
  control: "8px"
  row: "12px"
  columns: "16px"
  panel: "24px"
components:
  button:
    backgroundColor: "{colors.raised}"
    textColor: "{colors.ink}"
    rounded: "{rounded.row}"
    padding: "0 14px"
    height: "36px"
  button-hover:
    backgroundColor: "{colors.hover}"
  button-primary:
    backgroundColor: "{colors.sienna}"
    textColor: "{colors.on-sienna}"
    rounded: "{rounded.row}"
    padding: "0 14px"
    height: "36px"
  button-primary-hover:
    backgroundColor: "{colors.sienna-light}"
  button-quiet:
    textColor: "{colors.ink-soft}"
    rounded: "{rounded.row}"
    padding: "0 10px"
    height: "36px"
  search-field:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    rounded: "{rounded.panel}"
    padding: "0 14px 0 22px"
    height: "64px"
  row-selected:
    backgroundColor: "{colors.chosen}"
    textColor: "{colors.ink}"
    rounded: "{rounded.row}"
    padding: "9px 12px"
  record-row:
    backgroundColor: "{colors.raised}"
    textColor: "{colors.ink}"
    rounded: "{rounded.row}"
    padding: "10px 16px"
  path-panel:
    backgroundColor: "{colors.raised}"
    typography: "{typography.path}"
    rounded: "{rounded.panel}"
    padding: "20px 24px"
---

# Design System: Sienna

## Overview

**Creative North Star: "The Labelled Workbench"**

Sienna is OloPad's operating-screen system with two changes: the accent is sienna instead of cyan, and colour is a language. It is a tool for short visits. Someone opens it to find something, to watch what Claude is writing, to rescue a project whose folder was renamed, or to take a backup, and then goes back to work. The interface stays dark and still, and everything on the bench carries a label you can read from across the room: a shape for the family, an icon and a colour for the kind, a word beside it.

An earlier version used no colour at all. It was calm, and it was hard to read: a note, a conversation and a file looked the same. That is why the rules below exist.

**Key Characteristics:**
- One search field above everything; the columns below are filters on it.
- Three planes that are clearly different: the window, the lists on it, and what is open on top of them.
- A thing looks the same wherever it appears: in the menu, in a list, at the top of its page, inside a conversation.
- No borders around areas, no gradients, no glow.
- One family, Switzer, in four weights. Nothing smaller than 14px, except a key's name in the search field.
- Rows and controls have 8px corners, panels 16px.
- Old and new paths set one above the other, with only the changed part lit.

## Colors

Cool near-blacks carry the interface, one warm clay accent does the pointing, and twelve quiet hues say what things are.

### Primary
- **Sienna** (#d97757): the primary action, links, focus rings, ticked boxes and the icon of the current menu row.
- **Light Sienna** (#e58b6d): the primary action under the pointer, the name of the chosen option, and Sienna words on a Raised area: the new part of a path, a link in a row. Sienna itself is too dark to read there.
- **Clay** (#43291f) with **Clay Dust** (#e2c4b8): ground and quiet text of whatever is selected.

### Planes
- **Ground** (#08090c): the window and the menu.
- **Surface** (#12161b): the search field, the lists, the file browser. Also the foot of a page, and its head where it is about no kind of thing: what scrolls goes under them.
- **Page** (#1f252c): what is open. It lies on the list and casts a shadow on it.
- **Raised** (#2b323b) and **Hover** (#363f49): buttons and rows on a page, and one step up for the pointer.
- **Well** (#0c0f13): cut into a page. Code, logs, steps and pictures lie in it.
- **Rule** (#424c57): the parts of a control that are not words: unticked boxes, switches that are off, tracks, scrollbars, a pressed button. Also the ring around a picture under the pointer, and a line that Claude drew in a text.

### Words
- **Ink** (#f1f4f6), **Reading Ink** (#dce1e6), **Soft Ink** (#b6bec6), **Muted Ink** (#9aa3ac): names, long text, what explains, and what only labels. **Off Ink** (#7c858e) is never the colour of words that matter: only of controls that can't be used now. It also draws the edge of an empty tick box, a scrollbar or switch under the pointer, and the place marker in a log's strip.

### Kinds
Each kind has three values: the tone for its icon and its word, `deep` for the body of the icon, `wash` for the band at the top of its page. They are set once, by a class such as `k-media`, and everything inside takes them.

| Kind | Tone | Shape and sign |
| --- | --- | --- |
| Note, about the project | #86e0e8 | card with a flag |
| Note, about you; your own messages | #5fb4f5 | card with a person |
| Note, how to work | #d8b2f2 | card with a checklist |
| Note, where to look; Claude's list of notes | #d6e2f0 | card with a signpost, a notebook |
| Conversation | #a9bccf | speech bubble |
| Picture, video, sound | #f48dc0 | tile with a picture, a film, a wave |
| Code | #bcd96f | tile with brackets |
| Log and command output | #6fb9a8 | tile with a prompt |
| Data | #9793f2 | tile with braces or cells |
| Document | #dcd2bb | tile with lines |
| Folder, project | #c9a98a | folder |
| Downloaded packages | #a29688 | box |

### States
- **Live** (#4fe08c): happening now. A conversation that is open, a file being written, a log being followed.
- **Warn** (#f2b95e): what can be deleted by itself today or tomorrow, a project whose folder is gone, a change that was cut off half-way, a warning in a log.
- **Danger** (#ff5d6c): the button that deletes, and the icon of a failure. **Light Danger** (#ff7884) is that button under the pointer, **Soft Danger** (#ff9aa3) the words of a failure, **Deep Danger** (#3a1d23) the row it is in.

### Named Rules
**The Two Questions Rule.** A kind's colour answers "what is this?". Sienna answers "where am I, and what can I press?". Neither ever does the other's work.

**The Never Alone Rule.** A colour always comes with an icon and, where there is room, a word. Someone who can't tell two of them apart loses nothing.

**The Seven Apart Rule.** No two kinds, and no kind and state, are closer than 7 in OKLab (times 100). Measure before changing one.

**The One Primary Rule.** A screen has one primary action.

## Typography

**Display and Body Font:** Switzer (with system-ui)
**Mono Font:** the system's own monospace

**Character:** a plain, slightly tight grotesque that stays readable at 15px on black. Weight does the work that size does elsewhere.

### Hierarchy
- **Headline** (700, 28px, 1.15): one per page, the title of what is open.
- **Path** (400, 21px, 1.35): the two paths when a project is carried, with the changed part in 600. Also the search text, the counts on a project's page (700) and the title inside a note.
- **Title** (700, 18px, 1.3): sections inside a page.
- **Reading** (400, 16px, 1.6): notes and conversations, at most 70 characters a line, and a path or file name that stands alone under a title.
- **Body** (400, 15px, 1.5): everything else, at most about 66 characters a line in explanations. Names in rows are 600.
- **Label** (500, 14px): counts, dates, second lines, group names in the lists.
- **Code** (400, 14px): file contents, commands, what an MCP server runs.

### Named Rules
**The Fourteen Rule.** No text is smaller than 14px.

**The Plain Heading Rule.** Group names are ordinary words in bold Ink at 17px, with their count beside them in Muted Ink. No capitals, no spacing, no numbering.

**The Loose Body Rule.** Text at 15px has 0.01em of extra space between letters. Without it, Switzer sets “files” so tight that it reads “fIles”. Headings stay tight.

## Layout

The window has a 56px bar, a 64px search field over the full width, and three columns with 16px between them: 224px of kinds and projects, a list (at least 320px), and the page, which takes the rest. The chosen kind unfolds in the menu into what it is made of, with counts, which also makes the menu the key to the colours.

Files have a browser instead of a list. It takes the whole width until a file is opened, then it becomes the narrow column beside it. Pictures, videos and sounds can also open over the whole window.

Everything inside a column answers to the width of that column, not of the window. In a narrow list the facts of a row take a second line rather than losing words, and in a wider one the name of the project gives way before what the thing is. Actions stay in a footer or a head that does not scroll. The smallest window is 900 by 620.

A large zoom leaves less room than that. Under 860px of width the list and the page take turns in one column, and a button at the top of the page brings the list back. Under 600px of height a page scrolls as a whole, with its head and its footer.

## Elevation & Depth

Three planes, and wells cut into the topmost. The page casts a shadow to the left, onto the list it came from. It is the only shadow at rest; dialogs and toasts float with one of their own (0 12px 32px at 45% black).

### Named Rules
**The Change The Tone Rule.** If two areas need separating, change the tone, not the edge.

**The One Step Up Rule.** A control on a Raised row is filled with Hover, so it stays visible.

## Shapes

Two radii: 8px for what you press or pick, 16px for what holds other things. Toasts are in between at 12px. Tick boxes, thumbnails and scrollbars have 6px, code and links inside text 4px. Icons are Lucide outlines at 16 to 20px, always beside words or with a tooltip.

The icon of a thing has a body, and its outline says the family: a card with a folded corner is a note, a bubble is a conversation, a tile is a file. That works at a glance and without colour.

## Components

### Buttons
- **Shape:** gently rounded (8px), 36px high, weight 600.
- **Primary:** Sienna with near-black text, once per screen, and it says what will happen: "Move to harbour-clock", not "OK".
- **Default and quiet:** Raised, or no fill in Soft Ink for the least important.
- **Danger:** only inside the dialog that confirms a deletion.
- **Off:** when an action has to wait, the reason stands beside its button, or in its place when there is something to choose first: "Choose a folder first".
- **Focus:** a 2px Sienna outline, 2px away.

### Inputs / Fields
- **Search:** 64px high, 21px text, Surface, 16px corners. Focus is a 2px inset Sienna ring. A chosen project appears inside it as a Clay Shadow chip with a cross.
- **Tick boxes:** 20px, Rule with an Off Ink edge when empty, Sienna when ticked, with a label and one line that says what it does.
- **Choices:** two or three filled tiles side by side. The chosen one is Clay Shadow with a Light Sienna name.

### Lists
- **Rows:** the icon of the thing, its title in 600, one line of what it says, and a line of facts: its kind in the kind's colour, the project, the date at the right. Page under the pointer, Clay when open. The list is one tab stop: arrows walk it, Enter goes on to the page.
- **Conversations** also show what they left behind: up to four pictures, or how many files of each kind, as far as there is room. The date always stays.
- **Records:** what happened and what will happen. Raised rows, 8px corners, 4px apart.
- **See-through pictures** with dark ink lie on the colour of a document, wherever their file is shown.

### Heads
Whatever is open begins with a band in the wash of its kind: icon, title, the kind as a word, the facts, and what can be done with it at the right. Notes, projects and tasks have a tall one, conversations and files a low one. What is only learned later, such as the lines of a file, and what can change, such as the day it expires, stands last and never moves the page below. The name of a project stays in one piece where a title wraps.

### Navigation
36px rows in Soft Ink with an icon and the count on the right in Muted Ink. The current one is Raised with Ink in 600 and its icon in Sienna. A project's folder icon changes when the folder is missing or its memory is shared, and a green dot says it is open in Claude Code now.

### What is still being counted
A number is right or not there. As long as part of it is unknown, a small bar that breathes takes its place, as wide as a short number, and a screen reader hears "counting". The names of files are counted first, which gives every number within a moment; sizes, pictures and dates follow, each with a bar of its own where it will stand. Beside the search field stands what is being done, in words and with how much there is: "counting files, 5 of 32 projects", "looking at 31,796 files", "reading conversations, 12 of 90".

Everything on screen follows the disk by itself within a few seconds. The sign of two arrows at the top reads everything again for whoever wants to be sure, as F5 and Ctrl+R do. It turns as long as anything is being read, also when nobody pressed it, and shows a green check mark for a moment when that is done.

### A newer version
It never interrupts. While it is downloaded only the page about Sienna says so, with how far it is. Then one line in the accent colour appears beside the name, *Restart to update*, and stays until somebody wants it; closing Sienna does the same. Where Sienna can't replace itself, the line says which version there is and opens the download page. That nobody could be reached is said only on that page.

### File browser
Folders first, then files, with name, kind, size, date and the day it expires to sort by. By that day, what goes next is on top, folder or file, and for the rest of the day the order stays, for whoever goes through it, although every look at a file moves its date. The day is always "from", never "on", and what sets it stands at the foot of the list. In a small window, the column the list is sorted by is the last to go. Folders, gallery and latest are three ways to look at the same place. A number of files means the same everywhere: a folder of downloaded packages counts for all that are in it, links count nowhere, and a list that leaves files out says how many. A file that is being written says so, and offers to follow it. A name that has no room loses its middle, because its ending says what it is; the title of a conversation, or of a command's output, is a sentence and loses its end.

### Conversations
Your messages lie on the wash of *About you* and carry the only coloured name; Claude's text has the page to itself. What Claude did is folded into one row in a well: how many steps, the icons of what they touched, and in Soft Danger the first line of what failed. A day, a summary and a place where you stopped Claude are single quiet lines between the messages. All your messages stand in a panel at the right, which says which one you are reading.

### Gallery
Rows of one height that fill the width, and every picture whole. The name stands below it. A narrow picture has no room for the ending of its name and leaves it out, but a number at the end always stays: it tells one screenshot from the next. A picture has to be opened to tell its shape, which can take long, so the gallery waits for the first window of them and for no more than half a second. The others get their shape while one looks, and what is in sight stays where it is.

### Reader
Text lies in a well with line numbers. In a log only what matters is coloured: errors and warnings, with a mark for each in the strip at the right edge. Following is one control at the bottom, and scrolling up pauses it without moving the text; the newest lines then wait in a small well below it. What is counted is what is loaded, and in a large file the words "in this part" say so.

### Path Panel (signature)
The old path above the new one, 21px, in Muted Ink except for the part that differs: amber when the old folder is gone, Ink when it is not, Light Sienna for the new one. What travels stands between them in counts ("7 notes", "3 conversations") and, once done, moves down under the new path in 650ms.

### Dialogs and toasts
Dialogs only ask: before something is deleted, and before the window closes while files are being changed. They close on Escape, on Cancel, and on a click whose press and release were both on the backdrop. Everywhere, the second press of a double click counts only for what the first one was on: a folder that opens at the first never opens a file in it at the second. A press that just missed a button takes nothing from the next one that hits it. Toasts leave by themselves unless they report a failure, tell of something that ended while no window was open, or are being read. A change shows how far it is on its own page, and in the corner while any other page is open.

### Motion
Colour changes take 160ms, things that arrive 280 to 650ms, all with one fast-out curve. With reduced motion everything is immediate.

### Contrast themes
Windows can replace every colour with a few of its own, and then planes and fills are gone. Only there, lines say what tone says elsewhere: buttons, dialogs and tick boxes get an edge, and what is chosen gets an outline. The icons of things and pictures keep their colours.

## Do's and Don'ts

### Do:
- **Do** give a new kind of thing its shape, icon, colour and word in `src/ui/kinds.ts`, and use them everywhere.
- **Do** say what a button does with the name of the thing it does it to.
- **Do** show exactly what will run, in Code, before restoring something that lets Claude Code run programs.
- **Do** use the planes in order: Ground, Surface, Page, Raised, Hover.

### Don't:
- **Don't** use borders, glows or gradients to separate things, or a coloured edge to mark them. A contrast theme is the one exception.
- **Don't** colour a title, a long text or a whole row by its kind.
- **Don't** give projects colours. Their number has no end, and ten more hues would end the language.
- **Don't** use Sienna for a heading, for an icon at rest or for anything's kind.
- **Don't** use red for anything but deletion and failure.
- **Don't** let anything move by itself but the dot of a log that is being followed, and what stands for something that is still being read.
- **Don't** show a part of a sum as if it were all of it.
- **Don't** set text under 14px, or labels in capitals.
- **Don't** close a dialog because a drag that began inside it ended outside.
