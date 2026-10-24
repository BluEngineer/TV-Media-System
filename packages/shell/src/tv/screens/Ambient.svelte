<script lang="ts">
  // Ambient / decor mode (§5.14): plays the scene's items with long crossfades,
  // with widgets on top (clock, weather). Left/right skip; anything else exits.
  import { onMount, untrack } from 'svelte';
  import { fade } from 'svelte/transition';
  import type { TvState } from '@tvos/shared';
  import type { AgentClient } from '@tvos/ui';
  import Wallpaper from '../components/Wallpaper.svelte';
  import Widgets from '../components/Widgets.svelte';
  import { bridge, type WidgetSpec } from '../lib/bridge';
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

  onMount(() => {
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
      clearTimeout(timer);
      clearTimeout(hideHint);
      if (canWidgets) bridge?.widgets(null);
    };
  });

  const spec = $derived<WidgetSpec>({
    clock: scene?.clock ?? 'none',
    weather: scene?.weather && s.system.weather ? { tempC: s.system.weather.tempC, label: s.system.weather.label } : null,
    hint: hint ? `${scene?.name ?? 'Decor'} · ←/→ next · any button to return` : null,
  });
  // A Wallpaper Engine wallpaper covers this window, so its widgets go to their own window on
  // top. (An older TV app without the widget window keeps them here.)
  const canWidgets = typeof bridge?.widgets === 'function';
  const overEngine = $derived(canWidgets && current?.wallpaper.kind === 'engine');
  // Sent only when the content changes (state updates arrive several times a second).
  const widgetKey = $derived(overEngine ? JSON.stringify(spec) : '');
  $effect(() => {
    const key = widgetKey;
    if (canWidgets) untrack(() => bridge?.widgets(key ? (JSON.parse(key) as WidgetSpec) : null));
  });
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

  {#if !overEngine}
    <Widgets {spec} />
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
</style>
