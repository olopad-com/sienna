<script lang="ts">
  let { size = 22 }: { size?: number | string } = $props();
</script>

<!-- Two layers of earth in one square: what was laid down first stays underneath. -->
<svg viewBox="0 0 64 64" width={size} height={size} aria-hidden="true">
  <rect width="64" height="64" rx="15" fill="#e79a7e" />
  <path d="M0 27C13 15 23 17 33 27S52 41 64 31V49A15 15 0 0 1 49 64H15A15 15 0 0 1 0 49Z" fill="#d97757" />
  <path d="M0 45C12 35 22 37 32 45S52 57 64 48V49A15 15 0 0 1 49 64H15A15 15 0 0 1 0 49Z" fill="#8f4128" />
</svg>
