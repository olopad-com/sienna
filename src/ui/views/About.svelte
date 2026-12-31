<script lang="ts">
  import { host } from '../api.svelte.ts';
  import Head from '../parts/Head.svelte';
  import Mark from '../parts/Mark.svelte';
  import Check from '../parts/Check.svelte';
  import { store } from '../store.svelte.ts';

  const { info, library, update } = $derived(store);
  const setUpdates = async (checkForUpdates: boolean): Promise<void> => {
    if (info) store.info = { ...info, preferences: await host.setPreferences({ checkForUpdates }) };
  };
  const stands = $derived.by((): string => {
    const { state, version, percent = 0 } = update;
    if (state === 'looking') return 'Looking for a new version…';
    if (state === 'latest') return 'This is the latest version.';
    if (state === 'loading') return `Downloading version ${version}, ${percent}% so far`;
    if (state === 'ready') return `Version ${version} is ready.${info?.preferences.checkForUpdates ? ' Sienna installs it when you close it.' : ''}`;
    if (state === 'newer') return `Version ${version} is available.`;
    if (state === 'failed') return version ? `Version ${version} couldn’t be downloaded.` : 'Sienna couldn’t find out whether there is a new version.';
    return 'Sienna hasn’t looked for a new version since it was opened.';
  });
  let licences = $state('');
  const showLicences = (): void => void store.attempt(async () => (licences = await (await fetch('/licences.txt')).text()));
  const open = (folder: string): void => void store.attempt(() => host.openFolder(folder));
</script>

{#if info && library}
  <Head large kind={{ tone: 'other', icon: Mark }} title="Sienna {info.version}" />
  <article>
    <p class="soft lead">Scratchpad and memory manager for Claude Code. A free product by <button class="link" onclick={() => void store.attempt(() => host.openLink('https://olopad.com'))}>OloPad</button>, not made or endorsed by Anthropic.</p>

    <h2>Updates</h2>
    <div class="stands">
      <span role="status">{stands}</span>
      {#if update.state === 'ready'}<button class="button on-raised" onclick={() => void store.attempt(() => host.restart())}>Restart now</button>
      {:else if update.state === 'newer'}<button class="button on-raised" onclick={() => void store.attempt(() => host.openLink('update'))}>Open the download page</button>
      {:else if update.state === 'failed'}<button class="button on-raised" onclick={() => void store.attempt(() => host.lookForUpdate())}>Try again</button>
      {:else if update.state === 'idle' || update.state === 'latest'}<button class="button on-raised" onclick={() => void store.attempt(() => host.lookForUpdate())}>Look now</button>{/if}
    </div>
    <div class="check">
      <Check bind:checked={() => info.preferences.checkForUpdates, (value) => void setUpdates(value)} label={update.itself ? 'Keep Sienna up to date' : 'Look for new versions'}
        detail={`Asks GitHub when Sienna opens and once a day. ${update.itself ? 'What is new is downloaded, and installed when you close Sienna.' : 'This copy can’t replace itself, so you download the new one.'}`} />
    </div>

    <h2>Where Claude Code keeps things</h2>
    <dl>
      <dt>Notes and conversations</dt><dd><button class="link path" onclick={() => open(library.configDir)}>{store.tidy(library.configDir)}</button></dd>
      <dt>Scratchpads</dt><dd><button class="link path" onclick={() => open(library.tempRoot)}>{store.tidy(library.tempRoot)}</button></dd>
      <dt>Files Sienna set aside</dt><dd><button class="link path" onclick={() => open(info.dataFolder)}>{store.tidy(info.dataFolder)}</button></dd>
    </dl>
    {#if library.customMemoryFolder}<p class="soft aside">Your Claude Code settings keep memory in {store.tidy(library.customMemoryFolder)}. Sienna does not read notes from there yet.</p>{/if}

    <h2>Privacy</h2>
    <p class="soft lead">Your notes and conversations never leave this computer. Sienna has no account and collects nothing. It uses the internet only for new versions of itself.</p>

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
  .stands { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 16px; min-height: 36px; font-variant-numeric: tabular-nums; }
  .check { margin: 6px -14px; max-width: 640px; }
  .aside { margin-top: 14px; max-width: 62ch; }
  @container (max-width: 640px) { article { padding-left: 26px; padding-right: 26px; } }
  @container (max-width: 520px) { article { padding-left: 20px; padding-right: 20px; } }
</style>
