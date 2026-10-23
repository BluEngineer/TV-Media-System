<script lang="ts">
  // Hero background (§5.2, §5.11): per-app art faded into the page (left fade for
  // the text side, bottom fade into the rows) plus a radial colour wash from the
  // art's extracted colours. Crossfades ~360 ms when focus moves. No CSS blur:
  // the soft layer is a pre-blurred image made by the agent.
  import { fade } from 'svelte/transition';

  interface Props {
    key: string;
    art: string | null;
    colors: string[];
    tint: [string, string];
  }

  let { key, art, colors, tint }: Props = $props();

  interface Layer {
    id: string;
    art: string | null;
    wash: string;
  }

  let layers = $state<Layer[]>([]);
  let seq = 0;

  function hex8(c: string, alpha: string): string {
    return /^#[0-9a-f]{6}$/i.test(c) ? c + alpha : c;
  }

  function wash(cs: string[], t: [string, string], hasArt: boolean): string {
    if (hasArt) {
      const a = cs[0] ?? t[0];
      const b = cs[1] ?? t[1];
      return [
        `radial-gradient(ellipse 55% 70% at 80% 30%, ${hex8(a, '40')} 0%, transparent 70%)`,
        `radial-gradient(ellipse 40% 55% at 98% 85%, ${hex8(b, '55')} 0%, transparent 72%)`,
      ].join(',');
    }
    const [t0, t1] = cs.length >= 2 ? [cs[0], cs[1]] : t;
    return [
      `radial-gradient(ellipse 58% 75% at 74% 30%, ${hex8(t0, 'e0')} 0%, ${hex8(t0, '60')} 38%, transparent 72%)`,
      `radial-gradient(ellipse 38% 55% at 96% 72%, ${hex8(t1, 'aa')} 0%, transparent 70%)`,
      `radial-gradient(ellipse 30% 40% at 55% 8%, ${hex8(t1, '70')} 0%, transparent 70%)`,
    ].join(',');
  }

  async function show(k: string, a: string | null, cs: string[], t: [string, string]): Promise<void> {
    const my = ++seq;
    // Let fast D-pad scrolling settle before swapping heavy layers.
    await new Promise((r) => setTimeout(r, 90));
    if (my !== seq) return;
    if (a) {
      const img = new Image();
      img.src = a;
      try {
        await img.decode();
      } catch {
        /* show anyway */
      }
      if (my !== seq) return;
    }
    layers = [...layers.slice(-1), { id: `${k}#${my}`, art: a, wash: wash(cs, t, !!a) }];
  }

  $effect(() => {
    void show(key, art, colors, tint);
  });
</script>

<div class="backdrop" aria-hidden="true">
  {#each layers as l (l.id)}
    <div class="layer" in:fade={{ duration: 360 }} out:fade={{ duration: 420 }}>
      {#if l.art}<img class="art" src={l.art} alt="" />{/if}
      <div class="wash" style:background={l.wash}></div>
    </div>
  {/each}
  <div class="fade-left"></div>
  <div class="fade-bottom"></div>
</div>

<style>
  .backdrop {
    position: absolute;
    inset: 0;
    overflow: hidden;
    pointer-events: none;
  }
  .layer {
    position: absolute;
    inset: 0;
  }
  .art {
    position: absolute;
    top: 0;
    right: 0;
    width: 78%;
    height: 80%;
    object-fit: cover;
    object-position: 60% 30%;
  }
  .wash {
    position: absolute;
    inset: 0;
  }
  .fade-left {
    position: absolute;
    inset: 0;
    background: linear-gradient(90deg, #08090b 0%, rgba(8, 9, 11, 0.94) 24%, rgba(8, 9, 11, 0.4) 56%, rgba(8, 9, 11, 0) 100%);
  }
  .fade-bottom {
    position: absolute;
    inset: 0;
    background: linear-gradient(180deg, rgba(8, 9, 11, 0) 0%, rgba(8, 9, 11, 0) 36%, rgba(8, 9, 11, 0.9) 60%, #08090b 80%);
  }
</style>
