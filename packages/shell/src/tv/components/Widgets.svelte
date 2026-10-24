<script lang="ts">
  // Widgets over an ambient wallpaper: clock (small or large), weather, the short "how
  // to leave" hint, and more widgets later. Drawn inside the ambient screen, or, over a
  // Wallpaper Engine wallpaper (whose window covers the launcher), in a transparent
  // window of their own on top (WidgetsApp.svelte). The spec is plain data so it can
  // travel to that window.
  import { onMount } from 'svelte';
  import { fade } from 'svelte/transition';
  import type { WidgetSpec } from '../lib/bridge';

  let { spec }: { spec: WidgetSpec } = $props();

  let now = $state(new Date());
  onMount(() => {
    const t = setInterval(() => (now = new Date()), 1000);
    return () => clearInterval(t);
  });
  const time = $derived(`${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`);
  const date = $derived(now.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' }));
</script>

{#if spec.clock !== 'none' || spec.weather}
  <div class="overlay" class:large={spec.clock === 'large'}>
    {#if spec.clock !== 'none'}
      <span class="time num">{time}</span>
      <span class="date">{date}</span>
    {/if}
    {#if spec.weather}
      <span class="weather num">{spec.weather.tempC}° {spec.weather.label}</span>
    {/if}
  </div>
{/if}

{#if spec.hint}
  <div class="hint" transition:fade={{ duration: 600 }}>{spec.hint}</div>
{/if}

<style>
  .overlay {
    position: absolute;
    left: 5rem;
    bottom: 4rem;
    display: flex;
    flex-direction: column;
    gap: 0.25rem;
    color: rgba(255, 255, 255, 0.92);
    text-shadow: 0 0.25rem 2rem rgba(0, 0, 0, 0.55);
  }
  .overlay .time {
    font-size: 4.5rem;
    font-weight: 600;
    letter-spacing: -0.04em;
    line-height: 1;
  }
  .overlay .date,
  .overlay .weather {
    font-size: 1.375rem;
    font-weight: 500;
    color: rgba(255, 255, 255, 0.75);
  }
  .overlay.large {
    left: 0;
    right: 0;
    bottom: auto;
    top: 50%;
    transform: translateY(-50%);
    align-items: center;
  }
  .overlay.large .time {
    font-size: 14rem;
  }
  .overlay.large .date {
    font-size: 2rem;
  }
  .hint {
    position: absolute;
    right: 3rem;
    top: 2.5rem;
    font-size: 1rem;
    letter-spacing: 0.04em;
    color: rgba(255, 255, 255, 0.55);
    text-shadow: 0 0.125rem 1rem rgba(0, 0, 0, 0.6);
  }
</style>
