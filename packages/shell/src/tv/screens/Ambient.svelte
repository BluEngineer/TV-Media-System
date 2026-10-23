<script lang="ts">
  // Ambient / decor mode (§5.14): plays the scene's items with long crossfades,
  // optional clock and weather overlay. Left/right skip; anything else exits.
  import { onMount, untrack } from 'svelte';
  import { fade } from 'svelte/transition';
  import type { TvState } from '@tvos/shared';
  import type { AgentClient } from '@tvos/ui';
  import Wallpaper from '../components/Wallpaper.svelte';
  import { pushHandler } from '../lib/nav';

  interface Props {
    s: TvState;
    client: AgentClient;
  }

  let { s, client }: Props = $props();

  const scene = $derived(s.decor.scene);
  let order = $state<number[]>([]);
  let pos = $state(0);
  let cycle = $state(0);
  let timer: ReturnType<typeof setTimeout> | undefined;
  let lastSkip = -1;
  let hint = $state(true);
  let sceneId = '';

  function makeOrder(n: number, shuffle: boolean): number[] {
    const o = Array.from({ length: n }, (_, i) => i);
    if (shuffle) {
      for (let i = o.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [o[i], o[j]] = [o[j], o[i]];
      }
    }
    return o;
  }

  const current = $derived(scene && order.length ? scene.items[order[pos % order.length]] : null);

  function schedule(): void {
    clearTimeout(timer);
    const item = current;
    if (!item) return;
    // Videos with "0 seconds" advance on their ended event instead.
    if (item.wallpaper.kind === 'video' && item.seconds === 0) return;
    timer = setTimeout(() => step(1), Math.max(10, item.seconds) * 1000);
  }

  function step(d: number): void {
    if (!scene) return;
    const n = scene.items.length;
    if (n <= 1) {
      cycle++;
      schedule();
      return;
    }
    let next = pos + d;
    if (next >= n) {
      order = makeOrder(n, scene.shuffle);
      next = 0;
    } else if (next < 0) next = n - 1;
    pos = next;
    cycle++;
    schedule();
  }

  // New scene → new order.
  $effect(() => {
    const sc = scene;
    if (!sc) return;
    untrack(() => {
      if (sc.id !== sceneId || order.length !== sc.items.length) {
        sceneId = sc.id;
        order = makeOrder(sc.items.length, sc.shuffle);
        pos = 0;
        cycle++;
        schedule();
      }
    });
  });

  // "Next" from the phone.
  $effect(() => {
    const k = s.decor.skip;
    untrack(() => {
      if (lastSkip !== -1 && k !== lastSkip) step(1);
      lastSkip = k;
    });
  });

  let now = $state(new Date());

  onMount(() => {
    const clock = setInterval(() => (now = new Date()), 1000);
    const hideHint = setTimeout(() => (hint = false), 5000);
    const off = pushHandler((a) => {
      if (a === 'left' || a === 'right') {
        step(a === 'right' ? 1 : -1);
        return true;
      }
      client.send({ t: 'decor.stop' });
      return true;
    });
    return () => {
      off();
      clearInterval(clock);
      clearTimeout(timer);
      clearTimeout(hideHint);
    };
  });

  const time = $derived(`${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`);
  const date = $derived(now.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' }));
</script>

<!-- A click ends ambient mode, like any button (pointer movement doesn't: remote sessions jitter). -->
<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<div class="ambient" transition:fade={{ duration: 900 }} onclick={() => client.send({ t: 'decor.stop' })}>
  {#if current}
    {#key `${cycle}:${current.wallpaper.id}`}
      <div class="layer" transition:fade={{ duration: 1600 }}>
        <Wallpaper wallpaper={current.wallpaper} seconds={current.seconds} {client} onended={() => step(1)} hold={s.system.screensIdle} />
      </div>
    {/key}
  {/if}

  {#if scene && (scene.clock !== 'none' || scene.weather)}
    <div class="overlay" class:large={scene.clock === 'large'}>
      {#if scene.clock !== 'none'}
        <span class="time num">{time}</span>
        <span class="date">{date}</span>
      {/if}
      {#if scene.weather && s.system.weather}
        <span class="weather num">{s.system.weather.tempC}° {s.system.weather.label}</span>
      {/if}
    </div>
  {/if}

  {#if hint}
    <div class="hint" transition:fade={{ duration: 600 }}>{scene?.name ?? 'Decor'} · ←/→ next · any button to return</div>
  {/if}
</div>

<style>
  .ambient {
    position: absolute;
    inset: 0;
    background: #000;
    overflow: hidden;
  }
  .layer {
    position: absolute;
    inset: 0;
  }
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
  }
</style>
