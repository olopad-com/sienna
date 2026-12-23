<script lang="ts">
  import { mount, unmount } from 'svelte';
  import NotYet from '@lucide/svelte/icons/circle-dashed';
  import Copy from '@lucide/svelte/icons/copy';
  import { host } from '../api.svelte.ts';
  import { fileKind, noteKind } from '../kinds.ts';
  import { colourCode } from '../languages.ts';
  import { noteNamed, toHtml, type Page } from '../markdown.ts';
  import { store, viewOf } from '../store.svelte.ts';
  import { grounds } from '../thumbs.ts';

  let { text, folder, notes, memory, file, breaks }: { text: string } & Page = $props();
  const html = $derived(toHtml(text, { folder, notes, memory, file, breaks }));

  const targetOf = (link: Element): string => decodeURIComponent(link.getAttribute('href')?.replace(/^(note|own):/, '') ?? '');

  /** Puts the icons in their places. The text itself is plain HTML. */
  const signs = (root: HTMLElement): (() => void) => {
    void html;
    const made = [...root.querySelectorAll<HTMLElement>('a > .sign')].map((target) => {
      const link = target.parentElement!;
      if (link.classList.contains('missing')) return mount(NotYet, { target, props: { size: 16 } });
      const own = link.classList.contains('file') ? file?.(targetOf(link)) : null;
      const kind = own ? fileKind(own) : noteKind(link.dataset.type ?? '');
      link.classList.add(`k-${kind.tone}`);
      return mount(kind.icon, { target, props: { size: 16 } });
    });
    made.push(...[...root.querySelectorAll('button[data-copy]')].map((target) => mount(Copy, { target, props: { size: 16 } })));
    return () => {
      for (const one of made) void unmount(one);
    };
  };

  function follow(event: MouseEvent): void {
    const from = event.target as Element;
    const button = from.closest('button[data-copy]');
    if (button) return void host.copy(button.closest('.code')?.querySelector('code')?.textContent ?? '').then(() => store.say({ text: 'Copied' }));
    const link = from.closest('a');
    if (!link) return;
    event.preventDefault();
    const to = link.getAttribute('href') ?? '';
    if (/^https?:/i.test(to)) return void store.attempt(() => host.openLink(to));
    if (to.startsWith('own:')) {
      const own = file?.(targetOf(link));
      if (own) store.open(viewOf(own));
    } else if (to.startsWith('note:')) {
      const name = targetOf(link);
      const note = noteNamed(notes ?? [], name);
      if (note) store.open(viewOf(note));
      else store.say({ text: 'That note does not exist yet', detail: `Claude refers to “${name}”, but has not written it.` });
    }
  }
</script>

<!-- The links inside are real links; this only decides where they go. -->
<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<div class="prose" onclick={follow} {@attach signs} {@attach colourCode} {@attach grounds}>
  <!-- eslint-disable-next-line svelte/no-at-html-tags -- rendered with html: false -->
  {@html html}
</div>

<style>
  .prose { max-width: 70ch; overflow-wrap: break-word; color: var(--reading); font-size: 16px; line-height: 1.6; }
  .prose :global(:is(p, ul, ol, blockquote, .table, .code)) { margin: 0 0 14px; }
  .prose :global(:is(h2, h3, h4, h5, h6)) { color: var(--ink); line-height: 1.3; }
  .prose :global(h2) { font-size: 22px; letter-spacing: -0.02em; margin: 32px 0 10px; }
  .prose :global(h3) { font-size: 18px; letter-spacing: -0.015em; margin: 28px 0 8px; }
  .prose :global(:is(h4, h5, h6)) { font-size: 16px; font-weight: 600; letter-spacing: -0.005em; margin: 22px 0 4px; }
  .prose :global(:is(h2, h3, h4) + :is(h3, h4, h5)) { margin-top: 12px; }
  .prose :global(strong) { color: var(--ink); font-weight: 600; }
  .prose :global(:is(ul, ol)) { padding-left: 24px; }
  .prose :global(:is(ul, ol) :is(ul, ol)) { margin: 5px 0 0; }
  .prose :global(li + li) { margin-top: 5px; }
  .prose :global(li > p) { margin-bottom: 6px; }
  .prose :global(.unseen) { color: var(--muted); }
  .prose :global(li::marker) { color: var(--muted); }
  .prose :global(ol > li::marker) { font-weight: 600; font-size: 15px; }

  .prose :global(.task) { list-style: none; position: relative; }
  .prose :global(.tick) { position: absolute; left: -25px; top: 4px; width: 17px; height: 17px; border-radius: 4px; background: var(--rule); }
  .prose :global(.tick.done) { background: var(--soft); }
  .prose :global(.tick svg) { display: block; width: 17px; height: 17px; fill: none; stroke: var(--well); stroke-width: 2.2; stroke-linecap: round; stroke-linejoin: round; }

  .prose :global(a) { border-radius: 4px; }
  .prose :global(a[href]) { color: var(--accent); text-decoration: underline; text-decoration-color: color-mix(in srgb, var(--accent) 45%, transparent); text-underline-offset: 3px; text-decoration-thickness: 1px; }
  .prose :global(a[href]:hover) { color: var(--accent-hover); text-decoration-color: currentcolor; }
  .prose :global(.sign) { display: inline-grid; vertical-align: -3px; margin-right: 5px; color: var(--tone, var(--soft)); }
  .prose :global(a.missing) { color: var(--muted); text-decoration-style: dashed; text-decoration-color: var(--off); }
  .prose :global(a.missing:hover) { color: var(--soft); }
  .prose :global(a.missing .sign) { color: var(--muted); }

  .prose :global(code) { font-family: var(--mono); font-size: 0.875em; background: var(--well); border-radius: 4px; padding: 2px 5px; overflow-wrap: anywhere; }
  .prose :global(.code) { position: relative; background: var(--well); border-radius: 8px; }
  .prose :global(pre) { padding: 14px 16px; overflow-x: auto; line-height: 1.5; tab-size: 4; }
  .prose :global(pre code) { background: none; padding: 0; font-size: 14px; overflow-wrap: normal; }
  .prose :global(.named pre) { padding-top: 32px; }
  .prose :global(.one pre) { margin-right: 36px; padding-right: 0; }
  .prose :global(.one:has(.bar span:not(:empty)) pre) { margin-right: 116px; }
  .prose :global(.bar) { position: absolute; top: 4px; right: 4px; display: flex; flex-direction: row-reverse; align-items: center; border-radius: 4px; background: var(--well); color: var(--muted); font-size: 14px; line-height: 28px; }
  .prose :global(.one .bar) { top: 10.5px; }
  .prose :global(.bar span:not(:empty)) { padding: 0 10px 0 4px; }
  .prose :global(.bar button) { display: grid; place-items: center; width: 28px; height: 28px; border-radius: 4px; color: var(--soft); opacity: 0; transition: opacity 0.16s var(--ease); }
  .prose :global(.code:hover .bar button), .prose :global(.bar button:focus-visible) { opacity: 1; }
  .prose :global(.bar button:hover) { background: var(--raised); color: var(--ink); }

  .prose :global(blockquote) { color: var(--soft); padding: 12px 16px; border-radius: 8px; background: var(--raised); }
  .prose :global(blockquote > :last-child) { margin-bottom: 0; }
  .prose :global(hr) { border: 0; height: 1px; background: var(--rule); margin: 26px 0; }
  .prose :global(img) { max-width: 100%; border-radius: 8px; background: var(--under, none); }
  .prose :global(.table) { overflow-x: auto; margin-bottom: 18px; }
  .prose :global(table) { border-collapse: collapse; font-size: 15px; line-height: 1.45; }
  .prose :global(:is(th, td)) { text-align: left; padding: 8px 28px 8px 0; border-bottom: 1px solid var(--hover); vertical-align: top; }
  .prose :global(:is(th, td).right) { text-align: right; }
  .prose :global(:is(th, td).center) { text-align: center; }
  .prose :global(:is(th, td):last-child) { padding-right: 4px; }
  .prose :global(th) { color: var(--ink); font-weight: 600; font-size: 14px; border-bottom-color: var(--off); vertical-align: bottom; }
  .prose :global(tbody tr:last-child td) { border-bottom: 0; }

  .prose :global(.labelled) { display: grid; grid-template-columns: 124px minmax(0, 1fr); }
  .prose :global(.labelled .label) { color: var(--tone, var(--ink)); font-weight: 600; padding-right: 16px; }
  .prose :global(.labelled + :not(.labelled)) { margin-top: 10px; }
  .prose :global(:not(.labelled) + .labelled) { margin-top: 20px; }
  @container (max-width: 600px) {
    .prose :global(.labelled) { display: block; margin-top: 18px; }
    .prose :global(.labelled .label) { margin-bottom: 2px; }
  }
  .prose :global(> :first-child) { margin-top: 0; }
  .prose :global(> :last-child), .prose :global(.beside > :last-child) { margin-bottom: 0; }
  .prose :global(.labelled > .beside) { margin-bottom: 14px; }
  .prose :global(.labelled:last-child > .beside) { margin-bottom: 0; }
</style>
