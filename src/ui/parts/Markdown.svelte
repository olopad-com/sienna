<script lang="ts">
  import { host } from '../api.svelte.ts';
  import { toHtml } from '../markdown.ts';
  import { store } from '../store.svelte.ts';

  let { text, folder, onnote }: { text: string; folder?: string; onnote?: (name: string) => void } = $props();
  const html = $derived(toHtml(text, folder));

  function follow(event: MouseEvent): void {
    const link = (event.target as Element).closest('a');
    if (!link) return;
    event.preventDefault();
    const to = link.getAttribute('href') ?? '';
    if (to.startsWith('note:')) onnote?.(decodeURIComponent(to.slice(5)));
    else if (/^https?:/.test(to)) void store.attempt(() => host.openLink(to));
    else if (/\.md(#.*)?$/.test(to)) onnote?.(decodeURIComponent(to.replace(/#.*$/, '')));
  }
</script>

<!-- The links inside are real links; this only decides where they go. -->
<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<div class="prose" onclick={follow}>
  <!-- eslint-disable-next-line svelte/no-at-html-tags -- rendered with html: false -->
  {@html html}
</div>

<style>
  .prose { max-width: 70ch; overflow-wrap: break-word; color: var(--reading); font-size: 16px; line-height: 1.6; }
  .prose :global(:is(p, ul, ol, pre, blockquote, .table)) { margin: 0 0 14px; }
  .prose :global(:is(h1, h2, h3, h4)) { color: var(--ink); margin: 26px 0 8px; font-size: 18px; line-height: 1.3; letter-spacing: -0.015em; }
  .prose :global(h1) { font-size: 21px; letter-spacing: -0.02em; }
  .prose :global(strong) { color: var(--ink); font-weight: 600; }
  .prose :global(:is(ul, ol)) { padding-left: 22px; }
  .prose :global(li + li) { margin-top: 4px; }
  .prose :global(li::marker) { color: var(--muted); }
  .prose :global(a) { color: var(--accent); text-decoration: underline; text-decoration-color: rgb(217 119 87 / 0.45); text-underline-offset: 3px; text-decoration-thickness: 1px; border-radius: 4px; }
  .prose :global(a:hover) { text-decoration-color: currentcolor; }
  .prose :global(code) { font-family: var(--mono); font-size: 0.875em; background: var(--raised); border-radius: 4px; padding: 2px 5px; overflow-wrap: anywhere; }
  .prose :global(pre) { background: var(--ground); border-radius: 8px; padding: 14px 16px; overflow-x: auto; line-height: 1.5; }
  .prose :global(pre code) { background: none; padding: 0; font-size: 14px; overflow-wrap: normal; }
  .prose :global(blockquote) { color: var(--soft); padding-left: 18px; font-style: italic; }
  .prose :global(hr) { border: 0; height: 1px; background: var(--rule); margin: 22px 0; }
  .prose :global(img) { max-width: 100%; border-radius: 8px; }
  .prose :global(.table) { overflow-x: auto; }
  .prose :global(table) { border-collapse: collapse; font-size: 15px; }
  .prose :global(:is(th, td)) { text-align: left; padding: 7px 22px 7px 0; border-bottom: 1px solid var(--rule); vertical-align: top; }
  .prose :global(th) { color: var(--soft); font-weight: 600; }
  .prose :global(> :first-child) { margin-top: 0; }
  .prose :global(> :last-child) { margin-bottom: 0; }
</style>
