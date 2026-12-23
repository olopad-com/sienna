<script lang="ts">
  let { label, on, title, onchange }: { label: string; on: boolean; title?: string; onchange: (on: boolean) => void } = $props();
</script>

<button role="switch" aria-checked={on} {title} onclick={() => onchange(!on)}>{label}<i></i></button>

<style>
  button { flex: none; display: inline-flex; align-items: center; gap: 10px; min-height: 36px; padding: 0 6px; border-radius: 8px; color: var(--soft); font-weight: 600; white-space: nowrap; }
  button:hover, button[aria-checked='true'] { color: var(--ink); }
  i { position: relative; width: 34px; height: 20px; border-radius: 10px; background: var(--rule); transition: background 0.16s var(--ease); }
  i::after { content: ''; position: absolute; left: 3px; top: 3px; width: 14px; height: 14px; border-radius: 50%; background: var(--ink); transition: transform 0.2s var(--ease), background 0.16s var(--ease); }
  button:hover i { background: var(--off); }
  [aria-checked='true'] i { background: var(--accent); }
  [aria-checked='true']:hover i { background: var(--accent-hover); }
  [aria-checked='true'] i::after { transform: translateX(14px); background: var(--on-accent); }
  @media (forced-colors: active) {
    i { border: 1px solid ButtonText; }
    i::after { left: 2px; top: 2px; background: ButtonText; }
    [aria-checked='true'] i { background: Highlight; forced-color-adjust: none; }
    [aria-checked='true'] i::after { background: HighlightText; }
  }
</style>
