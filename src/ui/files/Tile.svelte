<script lang="ts">
  import Audio from '@lucide/svelte/icons/audio-lines';
  import Long from '@lucide/svelte/icons/move-vertical';
  import Pdf from '@lucide/svelte/icons/file-type';
  import Play from '@lucide/svelte/icons/play';
  import type { ScratchFile } from '../../core/types.ts';
  import { fileKind } from '../kinds.ts';
  import Glyph from '../parts/Glyph.svelte';
  import { factsOf, thumb } from '../thumbs.ts';
  import { lasting } from './names.ts';
  import { soundOf } from './sound.ts';
  import Wave from './Wave.svelte';

  /** One picture, video, sound or PDF, as large as its frame. */
  let { file, small = false }: { file: ScratchFile; small?: boolean } = $props();
  const kind = $derived(fileKind(file));
  // Of their own, so that the picture is not made again when something else about the file becomes known.
  const [path, modified] = $derived([file.path, file.modified]);
  const facts = $derived(factsOf(file));
  const seconds = $derived(file.look === 'audio' ? soundOf(file)?.seconds : facts !== 'broken' ? facts?.seconds : null);
  const size = $derived(file.size ?? (facts !== 'broken' ? facts : null));
  /** Of a very long page the top is shown, and it says so. */
  const long = $derived(file.look === 'image' && !!size && size.width / size.height < 0.42);
</script>

<span class={['tile', 'k-' + kind.tone, file.look, { small }]}>
  {#if facts === 'broken'}<Glyph {kind} size={small ? 24 : 40} />
  {:else if file.look === 'image' || file.look === 'video'}
    <img alt="" class={[facts?.behind, { long, tiny: size && size.width < 200 && size.height < 200 }]} {@attach thumb(path, modified)} />
  {:else if file.look === 'audio'}<span class="wave"><Wave {file} /></span>
  {:else}<Pdf size={small ? 22 : 40} strokeWidth={1.5} />{/if}
  {#if !small}
    {#if file.look === 'video'}<span class="badge"><Play size={14} strokeWidth={2.5} /><span>{seconds ? lasting(seconds) : 'Video'}</span></span>
    {:else if file.look === 'audio'}<span class="badge"><Audio size={14} /><span>{seconds ? lasting(seconds) : 'Sound'}</span></span>
    {:else if file.look === 'pdf'}<span class="badge"><Pdf size={14} /><span>PDF</span></span>
    {:else if long}<span class="badge"><Long size={14} /><span>Long page</span></span>{/if}
  {/if}
</span>

<style>
  .tile { container-type: inline-size; position: relative; display: grid; place-items: center; width: 100%; height: 100%; overflow: hidden; border-radius: 8px; background: var(--raised); color: var(--tone); }
  /* Dark pictures keep an edge on the dark page. */
  .tile::after { content: ''; position: absolute; inset: 0; border-radius: inherit; box-shadow: inset 0 0 0 1px rgb(255 255 255 / 0.07); }
  .tile > :global(*) { grid-area: 1 / 1; }
  .audio, .pdf { background: var(--deep); }
  .video { background: var(--ground); }
  .small { border-radius: 4px; }
  img { width: 100%; height: 100%; object-fit: contain; }
  .small img { object-fit: cover; }
  .long { object-fit: cover; object-position: top; }
  .tiny { object-fit: scale-down; }
  .light { background: var(--document); }
  .wave { width: 100%; height: 100%; padding: 12% 9% 22%; }
  .small .wave { padding: 8%; }
  .badge { position: absolute; left: 8px; bottom: 8px; display: flex; align-items: center; gap: 6px; height: 26px; padding: 0 9px 0 7px; border-radius: 8px; background: color-mix(in srgb, var(--ground) 82%, transparent); color: var(--ink); font-size: 14px; font-weight: 500; white-space: nowrap; }
  .badge :global(svg) { color: var(--tone); }
  @container (max-width: 116px) { .long + .badge { padding: 0 6px; } .long + .badge span { display: none; } }
</style>
