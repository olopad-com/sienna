---
name: Sienna
description: A quiet workbench for finding, keeping and moving what Claude Code wrote down
colors:
  sienna: "#d97757"
  sienna-light: "#e58b6d"
  on-sienna: "#1c0c05"
  chosen: "#33211b"
  chosen-soft: "#d3b5a9"
  ground: "#0b0d10"
  surface: "#121519"
  raised: "#191d22"
  hover: "#21262c"
  rule: "#2b3138"
  ink: "#eef1f3"
  ink-soft: "#a7afb6"
  ink-muted: "#8d959d"
  ink-reading: "#d5dade"
  ink-off: "#6a727a"
  lost: "#f2b95e"
  danger: "#ff5d6c"
  danger-light: "#ff7884"
  danger-soft: "#ffa3ab"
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

**Creative North Star: "The Quiet Workbench"**

Sienna is OloPad's operating-screen system with one change: the accent is sienna instead of cyan. It is a tool for short visits. Someone opens it to find something, to rescue a project whose folder was renamed, or to take a backup, and then goes back to work. So the interface stays dark, flat and still, and lets the notes, conversations and pictures Claude left be the most colourful things on it.

Depth comes from steps in tone, never from lines or shadows. Colour is information: sienna says "this is where you are" or "this is what to press", amber says a project lost its folder, red says something will be deleted or has failed. If none of these applies, there is no colour.

**Key Characteristics:**
- One search field above everything; the columns below are filters on it.
- Near-black ground with four tone steps, no borders, no gradients, no glow.
- One family, Switzer, in four weights. Nothing smaller than 14px.
- Rows and controls have 8px corners, panels 16px.
- Old and new paths set one above the other, with only the changed part lit.

## Colors

Cool near-blacks carry the whole interface; one warm clay accent does the pointing.

### Primary
- **Sienna** (#d97757): the primary action, links, focus rings, ticked boxes and the changed part of a path.
- **Light Sienna** (#e58b6d): the primary action under the pointer, and the name of the chosen option.
- **Clay Shadow** (#33211b) with **Clay Dust** (#d3b5a9): ground and quiet text of whatever is selected.

### Neutral
- **Ground** (#0b0d10): the window.
- **Surface** (#121519): the search field, the results column, the reader.
- **Raised** (#191d22): record rows, panels inside the reader, dialogs, buttons.
- **Hover** (#21262c): one step up from Raised, for the pointer and for buttons that sit on Raised.
- **Rule** (#2b3138): unticked boxes, scrollbars, a pressed button, and the lines of a table inside a note.
- **Ink** (#eef1f3), **Soft Ink** (#a7afb6), **Muted Ink** (#8d959d): what is read, what explains it, and what only labels it.
- **Reading Ink** (#d5dade): long text, meaning notes, conversations and files, a step softer than Ink. **Off Ink** (#6a727a): only for controls that can't be used now.

### States
- **Lost Amber** (#f2b95e): a project whose folder is gone, and a change that was cut off half-way.
- **Danger** (#ff5d6c): the button that deletes, and the icon of a failure. **Light Danger** (#ff7884) is that button under the pointer, **Soft Danger** (#ffa3ab) the words of a failure.

### Named Rules
**The Signal Rule.** Sienna appears only on the primary action, the selection, links, focus and the changed part of a path. A screen has one primary action.

**The Amber Is Not A Warning Colour Rule.** Amber means Claude can't find something where it should be. Remarks and notes stay in Soft Ink.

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

**The Plain Heading Rule.** Group names are ordinary words in Muted Ink. No capitals, no spacing, no numbering.

## Layout

The window has a 56px bar, a 64px search field over the full width, and three columns with 16px between them: 224px of kinds and projects, a results list (at least 320px), and a reader that takes the rest. Below 1140px the columns become 188px and 296px, below 1000px 172px and 248px. The smallest window is 900 by 620.

Everything inside a column answers to the width of that column, not of the window. A results list under 340px drops the date and lets titles run over two lines; a reader under 520px stacks labels above values. Actions stay in a footer that does not scroll, so the primary action is visible at every size.

## Elevation & Depth

Flat. Ground, Surface, Raised and Hover are four steps of the same cool black, and each thing sits one step above what it lies on. Only things that float over the window have a shadow (0 12px 32px at 45% black): dialogs and toasts.

### Named Rules
**The Change The Tone Rule.** If two areas need separating, change the tone, not the edge.

**The One Step Up Rule.** A control on a Raised row is filled with Hover, so it stays visible.

## Shapes

Two radii: 8px for what you press or pick, 16px for what holds other things. Toasts are in between at 12px. Tick boxes, thumbnails and scrollbars have 6px, code and links inside text 4px. Icons are Lucide outlines at 16 to 20px, always beside words or with a tooltip.

## Components

### Buttons
- **Shape:** gently rounded (8px), 36px high, weight 600.
- **Primary:** Sienna with near-black text, once per screen, and it says what will happen: "Move to harbour-clock", not "OK".
- **Default and quiet:** Raised, or no fill in Soft Ink for the least important.
- **Danger:** only inside the dialog that confirms a deletion.
- **Focus:** a 2px Sienna outline, 2px away.

### Inputs / Fields
- **Search:** 64px high, 21px text, Surface, 16px corners. Focus is a 2px inset Sienna ring. A chosen project appears inside it as a Clay Shadow chip with a cross.
- **Tick boxes:** 20px, Rule when empty, Sienna when ticked, with a label and one line that says what it does.
- **Choices:** two or three filled tiles side by side. The chosen one is Clay Shadow with a Light Sienna name.

### Lists
- **Results:** rows without a fill, Raised under the pointer, Clay Shadow when open. Title in 600, second line in Muted Ink starting with the project's name. The list is one tab stop: arrows walk it, Enter goes on to the page.
- **Records:** what happened, what will happen, what is kept. Raised rows, 8px corners, 4px apart.

### Navigation
36px rows in Soft Ink with the count on the right in Muted Ink. The current one is Raised with Ink in 600.

### Path Panel (signature)
The old path above the new one, 21px, in Muted Ink except for the part that differs: amber when the old folder is gone, Ink when it is not, Sienna for the new one. What travels stands between them in counts ("7 notes", "3 conversations") and, once done, moves down under the new path in 650ms.

### Dialogs and toasts
Dialogs only ask before something is deleted. They close on Escape, on Cancel, and on a click whose press and release were both on the backdrop. Toasts leave by themselves unless they report a failure or are being read.

### Motion
Colour changes take 160ms, things that arrive 280 to 650ms, all with one fast-out curve. With reduced motion everything is immediate.

## Do's and Don'ts

### Do:
- **Do** say what a button does with the name of the thing it does it to.
- **Do** show exactly what will run, in Code, before restoring something that lets Claude Code run programs.
- **Do** put the project's name first on the second line of a row, at every width.
- **Do** use the four tone steps in order: Ground, Surface, Raised, Hover.

### Don't:
- **Don't** use borders, glows, gradients or resting shadows to separate things.
- **Don't** use Sienna for a heading, an icon at rest or a background area.
- **Don't** use red for anything but deletion and failure.
- **Don't** set text under 14px, or labels in capitals.
- **Don't** close a dialog because a drag that began inside it ended outside.
