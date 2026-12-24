<script lang="ts">
  import { tick, untrack } from 'svelte';
  import type { BackupScope, BackupSizes, Outcome } from '../../core/types.ts';
  import { count, formatBytes } from '../../shared/format.ts';
  import { host, service } from '../api.svelte.ts';
  import Archive from '@lucide/svelte/icons/archive';
  import Head from '../parts/Head.svelte';
  import Check from '../parts/Check.svelte';
  import Progress from '../parts/Progress.svelte';
  import { store } from '../store.svelte.ts';

  let { scope }: { scope: BackupScope } = $props();
  const all = $derived(scope.kind === 'everything');
  const session = $derived(scope.kind === 'session' ? store.lists?.conversations.find((one) => one.sessionId === scope.sessionId)?.title : undefined);
  const name = $derived(scope.kind === 'everything' ? 'Back up everything' : scope.kind === 'project' ? `Back up ${store.name(scope.projectId)}` : 'Back up one conversation');
  let notes = $state(true);
  let conversations = $state(true);
  let scratchpads = $state(true);
  let dependencies = $state(false);
  let personal = $state(untrack(() => scope.kind === 'everything'));
  let sizes = $state.raw<BackupSizes | null>(null);
  let working = $state(false);
  let saved = $state.raw<Outcome | null>(null);
  let title: HTMLElement | undefined = $state();

  const options = $derived({ scope, conversations, scratchpads, dependencies, personal: personal && all });
  $effect(() => {
    void store.round;
    service.backupSizes({ scope, conversations: true, scratchpads: true, dependencies: true, personal: all }).then((found) => (sizes = found), (error: unknown) => store.fail(error));
  });
  const total = $derived.by(() => {
    if (!sizes) return null;
    const parts = [sizes.notes, conversations && sizes.conversations, scratchpads && sizes.scratchpads, scratchpads && dependencies && sizes.dependencies, personal && all && sizes.personal].filter((one) => one !== false);
    return { files: parts.reduce((sum, one) => sum + one.files, 0), bytes: parts.reduce((sum, one) => sum + one.bytes, 0) };
  });

  async function save(): Promise<void> {
    const day = new Date().toLocaleDateString('sv');
    const what = scope.kind === 'everything' ? 'Claude Code' : scope.kind === 'project' ? store.name(scope.projectId) : (session ?? 'Conversation').slice(0, 60);
    const to = await store.attempt(() => host.saveAs(`${what} ${day}.sienna`, 'backup'));
    if (!to) return;
    working = true;
    saved = (await store.change(all ? 'Backing up everything' : `Backing up ${what}`, () => service.backup(options, to))) ?? null;
    working = false;
    if (!saved) return;
    await tick();
    title?.focus();
  }
</script>

<Head large bind:heading={title} kind={{ tone: 'other', icon: Archive }} title={saved ? saved.title : name} {...scope.kind === 'everything' ? {} : { projectId: scope.projectId }} />
<article>
  {#if saved}
    <p class="soft lead">{saved.detail}. The backup was read back and is undamaged.</p>
    <p class="path file">{store.tidy(saved.file ?? '')}</p>
    <p class="soft lead">Keep it somewhere other than this computer. To bring it back, here or on another computer, choose Restore at the top.</p>
  {:else}
    <p class="soft lead">{all ? 'One file with what Claude keeps for all your projects.' : (session ?? 'One file with what Claude keeps for this project. It can be restored to any folder, also on another computer.')}</p>
    <div class="checks">
      {#snippet size(part: keyof BackupSizes)}{sizes ? formatBytes(sizes[part].bytes) : ''}{/snippet}
      {#if scope.kind !== 'session'}<Check bind:checked={notes} disabled label="Memory notes" detail={sizes ? count(sizes.notes.files, 'file') : 'Always included'}>{#snippet end()}{@render size('notes')}{/snippet}</Check>{/if}
      <Check bind:checked={conversations} disabled={scope.kind === 'session'} label={scope.kind === 'session' ? 'The conversation' : 'Conversations'} detail="With what Claude needs to resume them">{#snippet end()}{@render size('conversations')}{/snippet}</Check>
      <Check bind:checked={scratchpads} label="Scratchpad files" detail={sizes ? count(sizes.scratchpads.files, 'file') : ''}>{#snippet end()}{@render size('scratchpads')}{/snippet}</Check>
      {#if sizes?.dependencies.files}<Check bind:checked={dependencies} disabled={!scratchpads} label="Downloaded packages in the scratchpad" detail="{count(sizes.dependencies.files, 'file')} in node_modules and the like, which can be downloaded again">{#snippet end()}{@render size('dependencies')}{/snippet}</Check>{/if}
      {#if all}<Check bind:checked={personal} label="Your own instructions and settings" detail="CLAUDE.md, settings, skills, agents, commands and prompt history">{#snippet end()}{@render size('personal')}{/snippet}</Check>{/if}
    </div>
    <p class="muted small note">Your Claude login is never included. The file is not encrypted: it holds your conversations as they are, and any keys you put in them or in MCP settings.</p>
  {/if}
</article>
<footer>
  {#if saved}
    <button class="button primary" onclick={() => void store.attempt(() => host.show(saved?.file ?? ''))}>Show in folder</button>
    <button class="button on-raised" onclick={() => store.back()}>Done</button>
  {:else if working}
    <Progress />
  {:else}
    <button class="button primary" disabled={!total?.files} onclick={() => void save()}>Save backup</button>
    <button class="button quiet" onclick={() => store.back()}>Cancel</button>
    {#if total}<span class="muted small">{count(total.files, 'file')}, {formatBytes(total.bytes)} before compression</span>{/if}
  {/if}
</footer>

<style>
  article { flex: 1; overflow-y: auto; padding: 24px 40px 28px 86px; }
  .lead { margin: 0 0 18px; max-width: 62ch; }
  .checks { display: grid; gap: 2px; margin: 0 -14px; max-width: 720px; }
  .note { max-width: 66ch; margin-top: 18px; }
  .file { background: var(--raised); border-radius: 8px; padding: 14px 18px; margin-bottom: 18px; font-size: 16px; }
  footer { flex: none; display: flex; align-items: center; flex-wrap: wrap; gap: 8px; min-height: 70px; padding: 14px 40px 20px 86px; background: var(--surface); }
  footer .quiet { margin-right: 6px; }
  @container (max-width: 640px) { article, footer { padding-left: 26px; padding-right: 26px; } }
  @container (max-width: 520px) { article { padding-left: 20px; padding-right: 20px; } footer { padding-left: 20px; padding-right: 20px; } footer .quiet { margin-right: 0; } }
</style>
