<script lang="ts">
  // Hero background (§5.2, §5.11): per-app art faded into the page (left fade for
  // the text side, bottom fade into the rows) plus a radial colour wash from the
  // art's extracted colours. Crossfades ~360 ms when focus moves. No CSS blur:
  // the soft layer is a pre-blurred image made by the agent.
  import { onMount } from 'svelte';
  import { fade } from 'svelte/transition';

  interface HeroVideo {
    url: string;
    offsetMs: number;
  }

  interface Props {
    key: string;
    art: string | null;
    /** Optional muted video over the art (Spotify's music video), started where the song is. */
    video?: HeroVideo | null;
    videoAt?: (offsetMs: number) => { t: number; playing: boolean };
    colors: string[];
    tint: [string, string];
  }

  let { key, art, video = null, videoAt, colors, tint }: Props = $props();

  interface Layer {
    id: string;
    /** key + art + video: what the layer shows. */
    sig: string;
    art: string | null;
    video: HeroVideo | null;
    wash: string;
  }

  let root = $state<HTMLDivElement>();

  /**
   * Keeps the hero's video on the song (looser than Now Playing: a seek only when over 1 s off).
   * It follows Spotify's pause and seeks, and hides itself where the clip has no frame, so the
   * cover shows instead of a finished clip's last frame.
   */
  function syncVideo(v: HeroVideo, el: HTMLVideoElement): void {
    const at = videoAt?.(v.offsetMs);
    if (!at || el.readyState < 1 || el.seeking) return;
    const inRange = at.t >= 0 && at.t < el.duration - 0.2;
    el.classList.toggle('out', !inRange);
    if (!inRange || !at.playing) {
      if (!el.paused) el.pause();
      return;
    }
    if (Math.abs(el.currentTime - at.t) > 1) el.currentTime = at.t + 0.15;
    if (el.paused) void el.play().catch(() => undefined);
  }

  onMount(() => {
    const t = setInterval(() => {
      const v = layers.at(-1)?.video;
      const el = v ? [...(root?.querySelectorAll<HTMLVideoElement>('video.vid') ?? [])].at(-1) : undefined;
      if (v && el) syncVideo(v, el);
    }, 500);
    return () => clearInterval(t);
  });

  let layers = $state<Layer[]>([]);
  let seq = 0;
  /** The picture shown or being loaded. */
  let wanted = '';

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

  async function show(k: string, a: string | null, v: HeroVideo | null, cs: string[], t: [string, string]): Promise<void> {
    // The hero is rebuilt on every state update (about once a second while music plays). Only a
    // different picture starts a new layer; otherwise just the wash may change. Restarting each
    // time would never finish loading a remote cover, and a second layer on the same video would
    // open a second player on the same stream, which YouTube doesn't like.
    const sig = `${k}|${a ?? ''}|${v?.url ?? ''}`;
    if (sig === wanted) {
      const last = layers.at(-1);
      const w = wash(cs, t, !!a);
      if (last && last.sig === sig && last.wash !== w) {
        last.wash = w;
        layers = [...layers];
      }
      return;
    }
    wanted = sig;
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
    layers = [...layers.slice(-1), { id: `${k}#${my}`, sig, art: a, video: v, wash: wash(cs, t, !!a) }];
  }

  $effect(() => {
    void show(key, art, video, colors, tint);
  });
</script>

<div class="backdrop" aria-hidden="true" bind:this={root}>
  {#each layers as l (l.id)}
    <div class="layer" in:fade={{ duration: 360 }} out:fade={{ duration: 420 }}>
      {#if l.art}
        <img
          class="art"
          src={l.art}
          alt=""
          onerror={(e) => {
            // YouTube has no 1280×720 thumbnail for some videos: fall back to the standard one.
            const img = e.currentTarget as HTMLImageElement;
            if (img.src.includes('/maxresdefault.jpg')) img.src = img.src.replace('/maxresdefault.jpg', '/hqdefault.jpg');
          }}
        />
      {/if}
      {#if l.video}
        {@const v = l.video}
        <!-- svelte-ignore a11y_media_has_caption -->
        <video
          class="art vid"
          src={v.url}
          muted
          playsinline
          onloadedmetadata={(e) => syncVideo(v, e.currentTarget as HTMLVideoElement)}
          onplaying={(e) => (e.currentTarget as HTMLElement).classList.add('on')}
        ></video>
      {/if}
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
  /* The video fades in over the cover once it actually plays; if it never does, the cover stays. */
  .vid {
    opacity: 0;
    transition: opacity 700ms var(--ease);
  }
  .vid:global(.on) {
    opacity: 1;
  }
  .vid:global(.out) {
    opacity: 0;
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
