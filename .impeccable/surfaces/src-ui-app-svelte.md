---
version: 1
slug: "src-ui-app-svelte"
primary_target: "src/ui/App.svelte"
related_targets: []
---

# Sienna main window

Mode: Operate. One window, desktop, from 900x620 up. Used in short visits: find something, rescue a renamed project, take or restore a backup.

Audience and job: someone who uses Claude Code and wants to find what it wrote, keep it safe, or make it follow a project to a new folder. Most frequent job is finding; most urgent is reconnecting a project that lost its folder.

Constraints: OloPad design system (operating screens) with accent #D97757 in place of cyan. Real installations hold 30 projects, 170 notes in one project, 90,000 scratchpad files. Claude Code may be running.

Memorable moment: the old and new folder paths set one above the other with only the changed part lit, and the notes, conversations and files counted across from one to the other.

## Direction contract

THESIS: One field finds anything Claude wrote down; everything else is a filter on it. Refuses the category's file tree and its dashboard of tiles.

OWN-WORLD: OloPad's quiet workbench. Ground #0B0D10, tone steps, no borders or resting shadows, Switzer, 8px and 16px corners. Sienna #D97757 only on the primary action, selection, links, focus and the changed part of a path. Amber marks a project that lost its folder; red only for deletion and failure.

STORY: the visitor understands that the knowledge is still here and filed by folder, trusts that nothing happens unannounced, and reconnects, backs up or reads.

FIRST VIEWPORT: full-width 64px search field under a 56px title bar that holds the name, Restore and Back up everything. Below, three columns: 224px of kinds and projects with counts; a results list grouped by kind, starting with projects that need attention; a wide reader with the opened item, its project and its actions. With a project selected, the reader opens on that project's page, whose primary action is Carry to another folder.

FORM: search-led, seventh on my ordered list, dealt lead and chosen by the user from three sketches. seed:59a5963b2a7ea7fc

FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance

## Unresolved

Source repository public or binaries only; when to publish. Owner decides.
