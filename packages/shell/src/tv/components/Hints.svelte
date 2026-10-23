<script lang="ts">
  // Optional controller hints (§5.2), labelled for the connected pad.
  import type { TvState } from '@tvos/shared';

  let { s }: { s: TvState } = $props();

  const sony = $derived(s.controller.connected.some((c) => c.kind === 'dualsense' || c.kind === 'dualshock4'));
  const hints = $derived(
    sony
      ? [['✕', 'Open'], ['○', 'Back'], ['△', 'Quick'], ['Options', 'Tile options'], ['PS', 'Home']]
      : [['A', 'Open'], ['B', 'Back'], ['Y', 'Quick'], ['Menu', 'Tile options'], ['Guide', 'Home']],
  );
</script>

<div class="hints">
  {#each hints as [k, v] (k)}
    <span><b>{k}</b>{v}</span>
  {/each}
</div>

<style>
  .hints {
    position: absolute;
    right: 5rem;
    bottom: 1.25rem;
    display: flex;
    gap: 1.5rem;
    font-size: 0.875rem;
    color: var(--text-3);
  }
  span {
    display: flex;
    align-items: center;
    gap: 0.5rem;
  }
  b {
    min-width: 1.5rem;
    height: 1.5rem;
    padding: 0 0.375rem;
    border: 1px solid var(--line-strong);
    border-radius: var(--r-1);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    font-size: 0.75rem;
    font-weight: 600;
    color: var(--text-2);
  }
</style>
