<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { Icon as Sign } from '../kinds.ts';

  /** Said where files would be. */
  let { icon: Icon, title, text, children }: { icon: Sign; title: string; text: string; children?: Snippet } = $props();
</script>

<div role="status">
  <Icon size={34} strokeWidth={1.5} />
  <h2>{title}</h2>
  <p class="soft">{text}</p>
  {@render children?.()}
</div>

<style>
  div { flex: 1; display: grid; align-content: center; justify-items: center; gap: 8px; padding: 32px 28px 64px; text-align: center; color: var(--muted); }
  h2 { color: var(--ink); margin-top: 6px; }
  p { max-width: 46ch; text-wrap: balance; }
  div > :global(.button) { margin-top: 10px; }
</style>
