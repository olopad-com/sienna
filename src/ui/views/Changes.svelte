<script lang="ts">
  import { count, formatBytes } from '../../shared/format.ts';
  import { service } from '../api.svelte.ts';
  import History from '@lucide/svelte/icons/history';
  import Head from '../parts/Head.svelte';
  import { store } from '../store.svelte.ts';
  import { fullDate } from '../words.ts';

  const forgetting = ({ bytes, undone, newer }: { bytes: number; undone: boolean; newer: number }): string => {
    if (!bytes) return undone ? 'It disappears from this list.' : 'It disappears from this list, and can no longer be undone.';
    const files = `${formatBytes(bytes)} of files it set aside are deleted for good`;
    return undone ? `${files}${newer ? `, ${count(newer, 'file')} written after the change among them` : ''}.` : `${files}, and it can no longer be undone.`;
  };
  let round = $state(0);
  const list = $derived((void round, void store.round, service.activity()));
</script>

<Head large kind={{ tone: 'other', icon: History }} title="Changes" />
<article>
  <p class="soft lead">Everything Sienna changed, newest first. Undo puts files back where they were, and keeps what Claude wrote since.</p>
  {#await list then items}
    {#if items.length}
      <ul>
        {#each items as item (item.id)}
          <li class={{ undone: item.undone }}>
            <div class="words"><strong>{item.title}</strong>{#if item.unfinished}<span class="small cut">Cut off half-way. Some files may be in the wrong place until you put them back.{item.why ? ` ${item.why}` : ''}</span>{/if}<span class="soft small">{store.short(item.detail, undefined)}</span><span class="muted small">{fullDate(item.time)}{item.interrupted ? ', cut off and put back' : item.undone ? ', undone' : ''}{item.bytes ? `, ${formatBytes(item.bytes)} set aside` : ''}</span></div>
            {#if item.unfinished}<button class="button primary" onclick={() => void store.undo(item.id, item.title).then(() => round++)}>Put everything back</button>{/if}
            {#if item.undoable}<button class="button on-raised" onclick={() => void store.undo(item.id, item.title).then(() => round++)}>Undo</button>{/if}
            {#if !item.unfinished}
              <button class="button quiet" onclick={() => (store.question = {
                title: 'Forget this change?', text: forgetting(item), yes: 'Forget it', doing: 'Deleting',
                run: async () => { await service.forget(item.id); round++; } })}>Forget</button>
            {/if}
          </li>
        {/each}
      </ul>
    {:else}
      <p class="none"><strong>No changes yet</strong><span class="soft">Moving, copying, sharing, restoring and removing are listed here, each with Undo.</span></p>
    {/if}
  {:catch error}
    <p class="soft">{(error as Error).message}</p>
  {/await}
</article>

<style>
  article { flex: 1; overflow-y: auto; padding: 24px 40px 40px 86px; }
  .lead { margin: 0 0 18px; max-width: 62ch; }
  ul { list-style: none; padding: 0; display: grid; gap: 4px; }
  li { display: flex; align-items: center; gap: 8px; padding: 12px 10px 12px 16px; background: var(--raised); border-radius: 8px; }
  .words { flex: 1; min-width: 0; display: grid; gap: 1px; overflow-wrap: anywhere; padding-right: 12px; }
  strong { font-weight: 600; }
  .cut { color: var(--warn); }
  .undone strong { color: var(--muted); }
  .none { display: grid; gap: 4px; padding-top: 14px; }
  @container (max-width: 640px) { article { padding-left: 26px; padding-right: 26px; } }
  @container (max-width: 520px) { article { padding-left: 20px; padding-right: 20px; } }
</style>
