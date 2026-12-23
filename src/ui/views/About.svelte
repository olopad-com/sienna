<script lang="ts">
  import { host } from '../api.svelte.ts';
  import Head from '../parts/Head.svelte';
  import Mark from '../parts/Mark.svelte';
  import Check from '../parts/Check.svelte';
  import { store } from '../store.svelte.ts';

  const { info, library } = $derived(store);
  const setUpdates = async (checkForUpdates: boolean): Promise<void> => {
    if (!info) return;
    store.info = { ...info, preferences: await host.setPreferences({ checkForUpdates }) };
    store.update = await host.update();
  };
  let licences = $state('');
  const showLicences = (): void => void store.attempt(async () => (licences = await (await fetch('/licences.txt')).text()));
  const open = (folder: string): void => void store.attempt(() => host.openFolder(folder));
</script>

{#if info && library}
  <Head large kind={{ tone: 'other', icon: Mark }} title="Sienna {info.version}" />
  <article>
    <p class="soft lead">Scratchpad and memory manager for Claude Code. A free product by <button class="link" onclick={() => void store.attempt(() => host.openLink('https://olopad.com'))}>OloPad</button>, not made or endorsed by Anthropic.</p>

    <h2>Where Claude Code keeps things</h2>
    <dl>
      <dt>Notes and conversations</dt><dd><button class="link path" onclick={() => open(library.configDir)}>{store.tidy(library.configDir)}</button></dd>
      <dt>Scratchpads</dt><dd><button class="link path" onclick={() => open(library.tempRoot)}>{store.tidy(library.tempRoot)}</button></dd>
      <dt>Files Sienna set aside</dt><dd><button class="link path" onclick={() => open(info.dataFolder)}>{store.tidy(info.dataFolder)}</button></dd>
    </dl>
    {#if library.customMemoryFolder}<p class="soft aside">Your Claude Code settings keep memory in {store.tidy(library.customMemoryFolder)}. Sienna does not read notes from there yet.</p>{/if}

    <h2>Privacy</h2>
    <p class="soft lead">Your notes and conversations never leave this computer. Sienna has no account and collects nothing.</p>
    <div class="check"><Check bind:checked={() => info.preferences.checkForUpdates, (value) => void setUpdates(value)} label="Look for a new version once a day" detail="Asks GitHub for the latest version number. This is the only thing Sienna uses the internet for." /></div>

    <h2>Made with</h2>
    <p class="soft lead">Electron, Svelte, markdown-it, yauzl, yazl and Lucide icons. Set in Switzer by Indian Type Foundry.</p>
    {#if licences}<!-- svelte-ignore a11y_no_noninteractive_tabindex --><pre tabindex="0">{licences}</pre>{:else}<button class="link" onclick={showLicences}>Show their licences</button>{/if}
  </article>
{/if}

<style>
  article { flex: 1; overflow-y: auto; padding: 24px 40px 40px 86px; }
  .lead { margin: 0 0 8px; max-width: 62ch; }
  h2 { margin: 30px 0 8px; }
  dl { display: grid; grid-template-columns: max-content 1fr; gap: 8px 24px; }
  dt { color: var(--soft); }
  dd { margin: 0; }
  pre { font: 14px/1.5 var(--mono); color: var(--soft); background: var(--ground); border-radius: 8px; padding: 14px 16px; max-height: 420px; overflow: auto; white-space: pre-wrap; overflow-wrap: anywhere; }
  .check { margin: 6px -14px; max-width: 640px; }
  .aside { margin-top: 14px; max-width: 62ch; }
  @container (max-width: 640px) { article { padding-left: 26px; padding-right: 26px; } }
  @container (max-width: 520px) { article { padding-left: 20px; padding-right: 20px; } }
</style>
