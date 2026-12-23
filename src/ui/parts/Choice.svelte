<script lang="ts" generics="T extends string">
  let { value = $bindable(), options, label }: { value: T; options: { value: T; label: string; detail: string }[]; label: string } = $props();
  const id = $props.id();
</script>

<fieldset>
  <legend class="hidden">{label}</legend>
  {#each options as option (option.value)}
    <label class={{ chosen: value === option.value }}>
      <input type="radio" name={id} value={option.value} bind:group={value} />
      <span class="name">{option.label}</span>
      <span class="small detail">{option.detail}</span>
    </label>
  {/each}
</fieldset>

<style>
  fieldset { border: 0; padding: 0; min-width: 0; display: grid; grid-auto-flow: column; grid-auto-columns: 1fr; gap: 6px; }
  label { position: relative; display: grid; align-content: start; gap: 2px; padding: 12px 14px; border-radius: 8px; background: var(--raised); cursor: pointer; transition: background 0.16s var(--ease); }
  label:hover { background: var(--hover); }
  .chosen, .chosen:hover { background: var(--chosen); }
  input { position: absolute; opacity: 0; }
  label:has(:focus-visible) { outline: 2px solid var(--accent); outline-offset: 2px; }
  .name { font-weight: 600; }
  .chosen .name { color: var(--accent-hover); }
  .detail { color: var(--muted); }
  label:hover:not(.chosen) .detail { color: var(--soft); }
  .chosen .detail { color: var(--chosen-soft); }
  @media (forced-colors: active) { label { border: 1px solid ButtonText; } .chosen { outline: 2px solid Highlight; } }
  @media (max-width: 1080px) { fieldset { grid-auto-flow: row; } }
</style>
