<script lang="ts">
  import { ICONS } from './icons';

  let { name, size = '1.5rem', stroke = 1.7 }: { name: string; size?: string; stroke?: number } = $props();
</script>

<svg
  width={size}
  height={size}
  viewBox="0 0 24 24"
  fill="none"
  stroke="currentColor"
  stroke-width={stroke}
  stroke-linecap="round"
  stroke-linejoin="round"
  aria-hidden="true"
>
  {@html ICONS[name] ?? ICONS.app}
</svg>

<style>
  svg {
    display: block;
    flex-shrink: 0;
  }
</style>
