<script lang="ts">
  // Spotify Now Playing (§5.12): big artwork, title, artist, progress, controls,
  // up next. Background: slowly drifting blobs in the artwork's colours (CSS
  // transforms, 26–38 s cycles). Optional muted music video full-bleed behind.
  import { onMount } from 'svelte';
  import { fade } from 'svelte/transition';
  import { formatClock, livePosition, type TvState } from '@tvos/shared';
  import { focusable, Icon, type AgentClient } from '@tvos/ui';
  import { pushHandler } from '../lib/nav';

  interface Props {
    s: TvState;
    client: AgentClient;
    lastActivity: number;
    notify: (t: string) => void;
  }

  let { s, client, lastActivity, notify }: Props = $props();

  let now = $state(Date.now());
  let controlsVisible = $state(true);
  let videoReady = $state(false);
  // A stream the player can't decode falls back to the artwork layout.
  let videoFailed = $state(false);

  const np = $derived(s.nowPlaying);
  const palette = $derived(np.palette.length >= 3 ? np.palette : [...np.palette, '#d8683a', '#2a6c8c', '#6b2a62'].slice(0, 3));
  const offset = $derived(client.serverOffset());
  const pos = $derived(livePosition(np.progressMs, np.sampledAt - offset, np.playing, np.durationMs, now));
  const pct = $derived(np.durationMs ? Math.min(100, (pos / np.durationMs) * 100) : 0);
  const video = $derived(np.musicVideo.enabled && np.musicVideo.status === 'ready' && !!np.musicVideo.streamUrl && !videoFailed);
  const hasTrack = $derived(np.source === 'spotify' && !!np.title);

  $effect(() => {
    // Controls hide after 5 s without input; any button brings them back.
    const since = now - lastActivity;
    controlsVisible = since < 5000;
  });

  // A primitive derived, so the reset below runs only when the stream changes
  // (not on every state patch, which replaces the nowPlaying object).
  const streamUrl = $derived(np.musicVideo.streamUrl);
  $effect(() => {
    void streamUrl;
    videoReady = false;
    videoFailed = false;
  });

  function seek(deltaMs: number): void {
    void act({ t: 'media.control', action: 'seek', positionMs: Math.max(0, Math.min(np.durationMs - 1000, pos + deltaMs)) });
  }

  async function act(msg: Parameters<AgentClient['request']>[0]): Promise<void> {
    try {
      await client.request(msg);
    } catch (e) {
      notify((e as Error).message);
    }
  }

  onMount(() => {
    const t = setInterval(() => (now = Date.now()), 250);
    // While controls are hidden, the first press only reveals them.
    const off = pushHandler((a) => {
      if (!controlsVisible && a !== 'back' && a !== 'home') {
        controlsVisible = true;
        return true;
      }
      return false;
    });
    return () => {
      clearInterval(t);
      off();
    };
  });
</script>

<div class="np" style:--c1={palette[0]} style:--c2={palette[1]} style:--c3={palette[2]}>
  <div class="blob a" aria-hidden="true"></div>
  <div class="blob b" aria-hidden="true"></div>
  <div class="blob c" aria-hidden="true"></div>

  {#if video && streamUrl}
    <!-- svelte-ignore a11y_media_has_caption -->
    <video
      class="mv"
      class:ready={videoReady}
      src={streamUrl}
      autoplay
      muted
      loop
      playsinline
      oncanplay={() => (videoReady = true)}
      onerror={() => {
        videoReady = false;
        videoFailed = true;
      }}
    ></video>
  {/if}
  <div class="scrim" class:video></div>

  <div class="layout">
    <header class:hidden={!controlsVisible}>
      <span class="label-np">Now playing</span>
      <span>{np.device ? `Spotify Connect · ${np.onThisDevice ? 'on this TV' : np.device}` : 'Spotify Connect'}</span>
    </header>

    {#if hasTrack}
      <div class="main">
        <div class="art" class:small={video}>
          {#if np.artUrl}<img src={np.artUrl} alt="" />{/if}
        </div>
        <div class="info">
          <div class="album">{np.album}{np.year ? ` · ${np.year}` : ''}</div>
          <h1>{np.title}</h1>
          <div class="artist">{np.artist}</div>

          <div
            class="progress"
            role="slider"
            tabindex="-1"
            aria-label="Position"
            aria-valuemin={0}
            aria-valuemax={Math.round(np.durationMs / 1000)}
            aria-valuenow={Math.round(pos / 1000)}
            use:focusable={{ group: 'np-progress', onKey: (d) => (d === 'left' || d === 'right' ? (seek(d === 'right' ? 10_000 : -10_000), true) : false) }}
          >
            <div class="track"><div class="fill" style:width="{pct}%"></div></div>
            <div class="times num"><span>{formatClock(pos)}</span><span>-{formatClock(Math.max(0, np.durationMs - pos))}</span></div>
          </div>

          <div class="controls" class:hidden={!controlsVisible}>
            <button class="ctl" aria-label="Previous" use:focusable={{ group: 'np', onSelect: () => act({ t: 'media.control', action: 'prev' }) }}>
              <Icon name="prev" size="1.625rem" stroke={1.8} />
            </button>
            <button
              class="ctl play"
              aria-label={np.playing ? 'Pause' : 'Play'}
              use:focusable={{ group: 'np', autofocus: true, onSelect: () => act({ t: 'media.control', action: 'playpause' }) }}
            >
              <Icon name={np.playing ? 'pause' : 'play'} size="1.75rem" stroke={2.4} />
            </button>
            <button class="ctl" aria-label="Next" use:focusable={{ group: 'np', onSelect: () => act({ t: 'media.control', action: 'next' }) }}>
              <Icon name="next" size="1.625rem" stroke={1.8} />
            </button>
            <span class="vsep"></span>
            <button
              class="mvbtn"
              class:on={np.musicVideo.enabled}
              aria-pressed={np.musicVideo.enabled}
              use:focusable={{ group: 'np', onSelect: () => act({ t: 'nowplaying.musicVideo', enabled: !np.musicVideo.enabled }) }}
            >
              <span class="dot"></span>
              Music video · {np.musicVideo.enabled ? (np.musicVideo.status === 'searching' ? 'Finding…' : np.musicVideo.status === 'unavailable' ? 'Not found' : np.musicVideo.status === 'error' ? 'Error' : 'On') : 'Off'}
            </button>
            {#if !np.onThisDevice}
              <button class="mvbtn" use:focusable={{ group: 'np', onSelect: () => act({ t: 'spotify.transfer' }) }}>Play on this TV</button>
            {/if}
          </div>
        </div>
      </div>
    {:else}
      <div class="main empty" in:fade>
        <div class="info">
          <div class="album">Spotify Connect</div>
          <h1>Nothing playing</h1>
          <div class="artist">Cast from the Spotify app on your phone and pick this TV.</div>
          <div class="controls">
            <button class="mvbtn" use:focusable={{ group: 'np', autofocus: true, onSelect: () => act({ t: 'app.launch', appId: 'spotify', action: 'open' }) }}>Open Spotify</button>
          </div>
        </div>
      </div>
    {/if}

    <footer class:hidden={!controlsVisible}>
      {#if np.upNext.length}
        <div class="next">
          <span class="label-np">Up next</span>
          <div class="list">
            {#each np.upNext as t, i (i)}<span>{t.title} — {t.artist}</span>{/each}
          </div>
        </div>
      {:else}
        <span></span>
      {/if}
      <span class="hint">Controls hide after 5 s · press any button</span>
    </footer>
  </div>
</div>

<style>
  .np {
    position: absolute;
    inset: 0;
    overflow: hidden;
    background: #0b0a10;
    color: #f3f2ef;
  }
  .blob {
    position: absolute;
    border-radius: 50%;
    will-change: transform;
  }
  .blob.a {
    left: -18.75rem;
    top: -18.75rem;
    width: 87.5rem;
    height: 87.5rem;
    background: radial-gradient(circle, var(--c1) 0%, transparent 62%);
    opacity: 0.85;
    animation: drift-a 26s ease-in-out infinite;
  }
  .blob.b {
    right: -25rem;
    top: -12.5rem;
    width: 93.75rem;
    height: 93.75rem;
    background: radial-gradient(circle, var(--c2) 0%, transparent 60%);
    opacity: 0.8;
    animation: drift-b 32s ease-in-out infinite;
  }
  .blob.c {
    left: 31.25rem;
    bottom: -43.75rem;
    width: 81.25rem;
    height: 81.25rem;
    background: radial-gradient(circle, var(--c3) 0%, transparent 60%);
    opacity: 0.75;
    animation: drift-c 38s ease-in-out infinite;
  }
  @keyframes drift-a {
    50% {
      transform: translate(11.25rem, 5.625rem) scale(1.15);
    }
  }
  @keyframes drift-b {
    0%,
    100% {
      transform: scale(1.1);
    }
    50% {
      transform: translate(-13.75rem, -3.75rem) scale(0.95);
    }
  }
  @keyframes drift-c {
    50% {
      transform: translate(-7.5rem, 8.75rem) scale(1.2);
    }
  }
  .mv {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    object-fit: cover;
    opacity: 0;
    transition: opacity 900ms var(--ease);
  }
  .mv.ready {
    opacity: 1;
  }
  .scrim {
    position: absolute;
    inset: 0;
    background: linear-gradient(180deg, rgba(8, 8, 11, 0.15) 0%, rgba(8, 8, 11, 0.45) 100%);
    transition: background var(--t-slow) var(--ease);
  }
  .scrim.video {
    background: linear-gradient(90deg, rgba(8, 8, 11, 0.88) 0%, rgba(8, 8, 11, 0.55) 50%, rgba(8, 8, 11, 0.35) 100%);
  }
  .layout {
    position: relative;
    height: 100%;
    padding: 3.5rem 6rem 4rem;
    display: flex;
    flex-direction: column;
  }
  header,
  footer {
    display: flex;
    justify-content: space-between;
    transition: opacity 600ms var(--ease);
  }
  header {
    align-items: center;
    font-size: 1.0625rem;
    font-weight: 500;
    color: rgba(243, 242, 239, 0.78);
  }
  footer {
    align-items: flex-end;
  }
  .hidden {
    opacity: 0;
  }
  .label-np {
    font-size: 0.875rem;
    font-weight: 600;
    letter-spacing: 0.22em;
    text-transform: uppercase;
    color: rgba(243, 242, 239, 0.7);
  }
  .main {
    flex: 1;
    display: flex;
    gap: 6rem;
    align-items: center;
    min-height: 0;
  }
  .art {
    width: 38.75rem;
    height: 38.75rem;
    flex-shrink: 0;
    border-radius: var(--r-3);
    overflow: hidden;
    background: linear-gradient(135deg, var(--c1) 0%, var(--c3) 100%);
    box-shadow: 0 3.125rem 8.75rem rgba(0, 0, 0, 0.55);
    transition:
      width var(--t-slow) var(--ease),
      height var(--t-slow) var(--ease);
  }
  .art.small {
    width: 27.5rem;
    height: 27.5rem;
  }
  .art img {
    width: 100%;
    height: 100%;
    object-fit: cover;
    display: block;
  }
  .info {
    flex: 1;
    min-width: 0;
    max-width: 56.25rem;
    display: flex;
    flex-direction: column;
    gap: 1.125rem;
  }
  .album {
    font-size: 1.375rem;
    font-weight: 500;
    color: rgba(243, 242, 239, 0.72);
  }
  h1 {
    margin: 0;
    font-size: 6.5rem;
    line-height: 0.98;
    font-weight: 600;
    letter-spacing: -0.045em;
    display: -webkit-box;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
  }
  .artist {
    font-size: 2.375rem;
    font-weight: 500;
    color: rgba(243, 242, 239, 0.88);
  }
  .empty .artist {
    font-size: 1.75rem;
    color: rgba(243, 242, 239, 0.7);
  }
  .progress {
    margin-top: 2.25rem;
    display: flex;
    flex-direction: column;
    gap: 0.625rem;
  }
  .track {
    height: 4px;
    background: rgba(243, 242, 239, 0.22);
    transition: height var(--t-fast) var(--ease);
  }
  .progress {
    outline: none;
    padding: 0.5rem 0;
    margin: -0.5rem 0;
  }
  .progress:global(.focused) .track {
    height: 8px;
  }
  .progress:global(.focused) .times {
    color: var(--white);
  }
  .fill {
    height: 4px;
    background: var(--accent);
    transition: width 250ms linear;
  }
  .times {
    display: flex;
    justify-content: space-between;
    font-size: 1.125rem;
    color: rgba(243, 242, 239, 0.7);
  }
  .controls {
    margin-top: 1.125rem;
    display: flex;
    gap: 0.875rem;
    align-items: center;
    transition: opacity 600ms var(--ease);
  }
  .ctl {
    width: 4rem;
    height: 4rem;
    border-radius: var(--r-2);
    border: 1px solid rgba(243, 242, 239, 0.28);
    background: transparent;
    color: #fff;
    display: flex;
    align-items: center;
    justify-content: center;
  }
  .ctl.play {
    width: 5rem;
    border: 0;
    background: var(--accent);
    color: var(--accent-fg);
  }
  .ctl:global(.focused),
  .mvbtn:global(.focused) {
    outline: 2px solid var(--white);
    outline-offset: 4px;
  }
  .vsep {
    width: 1px;
    height: 2.25rem;
    background: rgba(243, 242, 239, 0.2);
    margin: 0 0.625rem;
  }
  .mvbtn {
    height: 4rem;
    padding: 0 1.5rem;
    border-radius: var(--r-2);
    border: 1px solid rgba(243, 242, 239, 0.28);
    background: transparent;
    color: #fff;
    font-size: 1.125rem;
    font-weight: 600;
    display: flex;
    gap: 0.75rem;
    align-items: center;
  }
  .mvbtn.on {
    border-color: var(--accent);
  }
  .dot {
    width: 0.625rem;
    height: 0.625rem;
    border-radius: 50%;
    background: rgba(243, 242, 239, 0.35);
  }
  .mvbtn.on .dot {
    background: var(--accent);
  }
  .next {
    display: flex;
    flex-direction: column;
    gap: 0.625rem;
  }
  .list {
    display: flex;
    gap: 2.25rem;
    font-size: 1.125rem;
    color: rgba(243, 242, 239, 0.82);
  }
  .hint {
    font-size: 0.9375rem;
    color: rgba(243, 242, 239, 0.55);
  }
</style>
