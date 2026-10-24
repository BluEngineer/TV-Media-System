<script lang="ts" module>
  /** The item that owns the Wallpaper Engine window (crossfades overlap the old and new item). */
  let engineOwner: object | null = null;
</script>

<script lang="ts">
  // One ambient item: video loop, sandboxed web wallpaper, still image or photo
  // slideshow (slow Ken Burns pan), a built-in generative scene, or a Wallpaper Engine
  // scene (Wallpaper Engine draws it over this window; its preview shows here meanwhile).
  // Motion is transforms/opacity only so it stays cheap at 4K on the UHD 630.
  import { onMount } from 'svelte';
  import { fade } from 'svelte/transition';
  import type { Wallpaper } from '@tvos/shared';
  import type { AgentClient } from '@tvos/ui';

  interface Props {
    wallpaper: Wallpaper;
    seconds: number;
    client: AgentClient;
    onended?: () => void;
    /** Pause a video wallpaper (the PC is idle past the screen-off time, so Windows may turn the screens off). */
    hold?: boolean;
  }

  let { wallpaper: w, seconds, client, onended, hold = false }: Props = $props();

  let videoEl = $state<HTMLVideoElement>();
  $effect(() => {
    if (!videoEl) return;
    if (hold) videoEl.pause();
    else void videoEl.play().catch(() => undefined);
  });

  // Wallpaper Engine: ask the agent to put it over the TV while this item is current. Not
  // closed when held: it doesn't keep the screens awake (only video elements do), and closing
  // it left the stretched preview image on screen. Only the wanted id is tracked: the
  // wallpaper object is a new one on every state update.
  const me = {};
  const engineWant = $derived(w.kind === 'engine' ? w.id : undefined);
  $effect(() => {
    const want = engineWant;
    if (want === undefined) return;
    engineOwner = me;
    client.send({ t: 'shell.engine', id: want });
  });
  onMount(() => () => {
    if (engineOwner !== me) return;
    engineOwner = null;
    client.send({ t: 'shell.engine', id: null });
  });

  // Photo-folder wallpapers cycle their own images inside the item's time.
  let photos = $state<string[]>([]);
  let photoIndex = $state(0);
  const PHOTO_SECONDS = 12;
  const screenW = Math.min(3840, Math.round(window.innerWidth * (window.devicePixelRatio || 1)));
  const origin = ['20% 30%', '80% 30%', '30% 70%', '70% 65%', '50% 50%'][Math.floor(Math.random() * 5)];

  onMount(() => {
    let timer: ReturnType<typeof setInterval> | undefined;
    if (w.kind === 'photos' && w.folder) {
      const f = w.folder;
      void client
        .api<{ entries: { kind: string; path: string }[] }>(`/api/media/photos/list?root=${f.root}&path=${encodeURIComponent(f.path)}`)
        .then((r) => {
          const imgs = r.entries.filter((e) => e.kind === 'image').map((e) => `/media/photos/thumb?root=${f.root}&path=${encodeURIComponent(e.path)}&w=${screenW}`);
          for (let i = imgs.length - 1; i > 0; i--) {
            const j = Math.floor(Math.random() * (i + 1));
            [imgs[i], imgs[j]] = [imgs[j], imgs[i]];
          }
          photos = imgs;
          timer = setInterval(() => (photoIndex = (photoIndex + 1) % Math.max(1, photos.length)), PHOTO_SECONDS * 1000);
        })
        .catch(() => (photos = []));
    }
    return () => clearInterval(timer);
  });

  let now = $state(new Date());
  onMount(() => {
    const t = setInterval(() => (now = new Date()), 1000);
    return () => clearInterval(t);
  });
  const hh = $derived(String(now.getHours()).padStart(2, '0'));
  const mm = $derived(String(now.getMinutes()).padStart(2, '0'));
  const date = $derived(now.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' }));
</script>

<div class="wp" style:--dur="{Math.max(20, seconds)}s" style:--origin={origin}>
  {#if w.kind === 'video'}
    <!-- svelte-ignore a11y_media_has_caption -->
    <video class="fill" bind:this={videoEl} src={w.src} autoplay muted playsinline loop={seconds > 0} onended={() => onended?.()}></video>
  {:else if w.kind === 'web'}
    <iframe class="fill web" title={w.name} src={w.src} sandbox="allow-scripts" tabindex="-1" referrerpolicy="no-referrer"></iframe>
  {:else if w.kind === 'engine'}
    <!-- Only seen while Wallpaper Engine opens (or if it can't): the small preview, whole, on a blurred copy. -->
    {#if w.thumb}
      <img class="fill engine-bg" src={w.thumb} alt="" />
      <img class="fill engine-fg" src={w.thumb} alt="" />
    {/if}
  {:else if w.kind === 'image'}
    <img class="fill kb" src={w.src} alt="" />
  {:else if w.kind === 'photos'}
    {#key photoIndex}
      {#if photos[photoIndex]}
        <img class="fill kb photo" src={photos[photoIndex]} alt="" transition:fade={{ duration: 1400 }} />
      {/if}
    {/key}
  {:else if w.src === 'aurora'}
    <div class="fill aurora">
      <i class="a1"></i><i class="a2"></i><i class="a3"></i>
    </div>
  {:else if w.src === 'dusk'}
    <div class="fill dusk">
      <div class="stars"></div>
      <i class="sun"></i>
      <div class="hills"></div>
    </div>
  {:else if w.src === 'clock'}
    <div class="fill clockbg">
      <i class="b1"></i><i class="b2"></i>
      <div class="bigclock">
        <span class="time num">{hh}<span class="colon">:</span>{mm}</span>
        <span class="date">{date}</span>
      </div>
    </div>
  {:else}
    <div class="fill drift">
      <i class="d1"></i><i class="d2"></i><i class="d3"></i>
    </div>
  {/if}
</div>

<style>
  .wp {
    position: absolute;
    inset: 0;
    overflow: hidden;
    background: #050608;
  }
  .fill {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    object-fit: cover;
    border: 0;
  }
  .engine-bg {
    filter: blur(2.5rem) brightness(0.55);
    transform: scale(1.15);
  }
  .engine-fg {
    object-fit: contain;
  }
  .web {
    pointer-events: none;
    background: #000;
  }
  .kb {
    transform-origin: var(--origin);
    animation: kenburns var(--dur) linear both;
  }
  .photo {
    animation-duration: 14s;
  }
  @keyframes kenburns {
    from {
      transform: scale(1.02);
    }
    to {
      transform: scale(1.1);
    }
  }
  i {
    position: absolute;
    border-radius: 50%;
    will-change: transform;
  }
  /* Drift: slow colour blobs (like Now Playing) */
  .drift {
    background: #07080c;
  }
  .d1 {
    left: -20%;
    top: -30%;
    width: 80%;
    height: 140%;
    background: radial-gradient(circle, #2a6c8c 0%, transparent 62%);
    opacity: 0.8;
    animation: da 38s ease-in-out infinite;
  }
  .d2 {
    right: -25%;
    top: -20%;
    width: 85%;
    height: 150%;
    background: radial-gradient(circle, #6b2a62 0%, transparent 60%);
    opacity: 0.75;
    animation: db 46s ease-in-out infinite;
  }
  .d3 {
    left: 25%;
    bottom: -70%;
    width: 75%;
    height: 130%;
    background: radial-gradient(circle, #b8622f 0%, transparent 60%);
    opacity: 0.55;
    animation: dc 54s ease-in-out infinite;
  }
  @keyframes da {
    50% {
      transform: translate(14%, 8%) scale(1.15);
    }
  }
  @keyframes db {
    50% {
      transform: translate(-16%, -6%) scale(0.92);
    }
  }
  @keyframes dc {
    50% {
      transform: translate(-10%, -14%) scale(1.2);
    }
  }
  /* Aurora: soft bands moving sideways over a night sky */
  .aurora {
    background: linear-gradient(180deg, #020409 0%, #06111a 60%, #0b1a1c 100%);
  }
  .a1,
  .a2,
  .a3 {
    border-radius: 50%;
    width: 120%;
    height: 45%;
    left: -10%;
    filter: none;
  }
  .a1 {
    top: 8%;
    background: radial-gradient(ellipse at center, rgba(60, 230, 160, 0.45) 0%, transparent 65%);
    animation: aa 34s ease-in-out infinite;
  }
  .a2 {
    top: 18%;
    background: radial-gradient(ellipse at center, rgba(90, 120, 255, 0.35) 0%, transparent 65%);
    animation: ab 42s ease-in-out infinite;
  }
  .a3 {
    top: 28%;
    background: radial-gradient(ellipse at center, rgba(190, 80, 220, 0.25) 0%, transparent 65%);
    animation: ac 50s ease-in-out infinite;
  }
  @keyframes aa {
    50% {
      transform: translateX(12%) scaleY(1.3);
    }
  }
  @keyframes ab {
    50% {
      transform: translateX(-14%) scaleY(0.8);
    }
  }
  @keyframes ac {
    50% {
      transform: translateX(9%) scaleY(1.4);
    }
  }
  /* Dusk: gradient sky, a setting sun, stars, hills */
  .dusk {
    background: linear-gradient(180deg, #0a0f26 0%, #2a2350 38%, #7b3f5a 62%, #e0794a 82%, #f2b06b 100%);
  }
  .stars {
    position: absolute;
    inset: 0 0 50% 0;
    background-image:
      radial-gradient(1px 1px at 12% 20%, #fff 50%, transparent 51%),
      radial-gradient(1px 1px at 33% 8%, #fff 50%, transparent 51%),
      radial-gradient(1.5px 1.5px at 58% 26%, #fff 50%, transparent 51%),
      radial-gradient(1px 1px at 72% 12%, #fff 50%, transparent 51%),
      radial-gradient(1px 1px at 88% 30%, #fff 50%, transparent 51%),
      radial-gradient(1.5px 1.5px at 24% 38%, #fff 50%, transparent 51%),
      radial-gradient(1px 1px at 46% 42%, #fff 50%, transparent 51%);
    opacity: 0.5;
    animation: twinkle 9s ease-in-out infinite alternate;
  }
  @keyframes twinkle {
    to {
      opacity: 0.85;
    }
  }
  .sun {
    left: 58%;
    top: 58%;
    width: 18vh;
    height: 18vh;
    background: radial-gradient(circle, #ffd59a 0%, #ff9d57 45%, rgba(255, 157, 87, 0) 70%);
    animation: sunset 120s ease-in-out infinite alternate;
  }
  @keyframes sunset {
    to {
      transform: translateY(14vh);
    }
  }
  .hills {
    position: absolute;
    left: -5%;
    right: -5%;
    bottom: 0;
    height: 26%;
    background:
      radial-gradient(ellipse 60% 100% at 25% 100%, #120d1c 60%, transparent 61%),
      radial-gradient(ellipse 55% 90% at 75% 100%, #0d0a16 60%, transparent 61%);
  }
  /* Clock */
  .clockbg {
    background: #06070a;
  }
  .b1 {
    left: -10%;
    top: -20%;
    width: 70%;
    height: 120%;
    background: radial-gradient(circle, rgba(70, 90, 160, 0.45) 0%, transparent 62%);
    animation: da 50s ease-in-out infinite;
  }
  .b2 {
    right: -15%;
    bottom: -30%;
    width: 70%;
    height: 120%;
    background: radial-gradient(circle, rgba(150, 70, 110, 0.35) 0%, transparent 62%);
    animation: db 60s ease-in-out infinite;
  }
  .bigclock {
    position: absolute;
    inset: 0;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 1rem;
    color: rgba(236, 238, 242, 0.92);
  }
  .time {
    font-size: 17rem;
    font-weight: 500;
    letter-spacing: -0.05em;
    line-height: 1;
  }
  .colon {
    opacity: 0.55;
    animation: blink 2s steps(1) infinite;
  }
  @keyframes blink {
    50% {
      opacity: 0.2;
    }
  }
  .date {
    font-size: 2rem;
    font-weight: 500;
    color: rgba(236, 238, 242, 0.6);
    letter-spacing: 0.02em;
  }
</style>
