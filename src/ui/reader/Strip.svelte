<script lang="ts">
  import { firstFrom } from './find.ts';
  import type { Reading } from './reading.svelte.ts';

  /** The whole loaded text at a glance, at its right edge: errors, warnings and matches, and the part on screen. It scrolls, too. */
  let { reading }: { reading: Reading } = $props();

  const WIDTH = 16;
  const SMALLEST = 28;
  let height = $state(0);
  let thumb = $state.raw({ top: 0, size: 0 });
  let canvas: HTMLCanvasElement | undefined = $state();
  let grip: { y: number; top: number } | null = $state.raw(null);

  $effect(() => {
    void [reading.moved, reading.version, reading.places, reading.errors, reading.warnings, height];
    const frame = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frame);
  });

  function draw(): void {
    const paint = canvas?.getContext('2d');
    if (!canvas || !paint || !height) return;
    const { view, places, errors, warnings } = reading;
    const { scrollTop, scrollHeight, clientHeight } = view.scrollDOM;
    const size = scrollHeight > clientHeight + 1 ? Math.max(SMALLEST, (clientHeight / scrollHeight) * height) : 0;
    thumb = { size, top: size ? (scrollTop / (scrollHeight - clientHeight)) * (height - size) : 0 };

    const sharp = devicePixelRatio;
    canvas.width = WIDTH * sharp;
    canvas.height = height * sharp;
    paint.scale(sharp, sharp);
    if (!errors.length && !warnings.length && !places.length) return;
    const style = getComputedStyle(canvas);
    const scale = Math.max(scrollHeight, clientHeight) / height;
    const placeAt = (y: number): number => {
      if (y >= view.contentHeight) return Infinity;
      const { from, length, top, height: tall } = view.lineBlockAtHeight(y);
      // One line can be many rows high.
      return tall > scale * 2 ? from + Math.floor((Math.max(0, y - top) / tall) * length) : from;
    };
    const rows = Array.from({ length: Math.ceil(height) + 1 }, (_, y) => placeAt(y * scale - view.documentPadding.top - view.defaultLineHeight / 2));
    const marks = (list: number[], colour: string, x: number, wide: number): void => {
      if (!list.length) return;
      paint.fillStyle = style.getPropertyValue(colour);
      // Many close together stay separate marks.
      for (let y = 0, free = 0; y < rows.length - 1; y++) {
        const at = list[firstFrom(list, rows[y] ?? 0)];
        if (y < free || at === undefined || at >= (rows[y + 1] ?? 0)) continue;
        paint.fillRect(x, Math.min(y, height - 2), wide, 2);
        free = y + 4;
      }
    };
    marks(warnings, '--warn', 3, 10);
    marks(errors, '--danger', 3, 10);
    marks(places, '--accent', 5, 6);
  }

  function press(event: PointerEvent): void {
    if (event.button !== 0) return;
    event.preventDefault();
    const { scrollHeight, clientHeight } = reading.view.scrollDOM;
    const y = event.clientY - (event.currentTarget as HTMLElement).getBoundingClientRect().top;
    if (y < thumb.top || y > thumb.top + thumb.size) reading.scrollTo((y / height) * scrollHeight - clientHeight / 2);
    grip = { y: event.clientY, top: reading.view.scrollDOM.scrollTop };
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
  }
  function drag(event: PointerEvent): void {
    if (!grip || height <= thumb.size) return;
    const { scrollHeight, clientHeight } = reading.view.scrollDOM;
    reading.scrollTo(grip.top + ((event.clientY - grip.y) / (height - thumb.size)) * (scrollHeight - clientHeight));
  }
</script>

<div class="strip" role="presentation" bind:clientHeight={height} onpointerdown={press} onpointermove={drag} onpointerup={() => (grip = null)} onpointercancel={() => (grip = null)}>
  {#if thumb.size}<span class={{ held: grip }} style:height="{thumb.size}px" style:transform="translateY({thumb.top}px)"></span>{/if}
  <canvas bind:this={canvas} width={WIDTH} aria-hidden="true"></canvas>
</div>

<style>
  .strip { position: relative; flex: none; width: 16px; touch-action: none; overflow: hidden; }
  span { position: absolute; inset: 0 0 auto; }
  span::before { content: ''; display: block; height: 100%; border-radius: 4px; background: var(--off); transition: background 0.16s var(--ease); }
  .strip:hover span::before { background: var(--muted); }
  .strip span.held::before { background: var(--soft); }
  canvas { position: absolute; inset: 0; width: 16px; height: 100%; pointer-events: none; }
  @media (forced-colors: active) { span::before { background: ButtonText; } }
</style>
