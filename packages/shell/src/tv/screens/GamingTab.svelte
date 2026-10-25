<script lang="ts">
  // Gaming: the games on the gaming PC (its HDMI is the panel's second input). Hero with
  // the focused game's art and logo, the PC's status (online / asleep / waking), Play, and
  // a grid of covers; OK on a cover plays it. The companion on that PC starts the game's
  // own exe and the agent switches the panel over (or raises the game, when it is this PC).
  // "Change box art" (or Options on a cover) opens the SteamGridDB chooser.
  import { onMount } from 'svelte';
  import { get } from 'svelte/store';
  import { fly } from 'svelte/transition';
  import { STORE_NAMES, type GameTile, type TvState } from '@tvos/shared';
  import { focus, focusable, type AgentClient } from '@tvos/ui';
  import { openAdmin } from '../lib/bridge';
  import { pushHandler } from '../lib/nav';
  import GameArtPicker from '../overlays/GameArtPicker.svelte';
  import type { TabBackdrop } from '../lib/hero';

  interface Props {
    s: TvState;
    client: AgentClient;
    notify: (t: string) => void;
    onhero: (h: TabBackdrop) => void;
  }

  let { s, client, notify, onhero }: Props = $props();

  const use4k = window.innerHeight > 1400;
  let focusedId = $state<string | null>(null);
  let confirmQuit = $state<string | null>(null);
  let artFor = $state<GameTile | null>(null);
  /** Width ÷ height of the logo shown: square and stacked logos get a lower height cap. */
  let logoRatio = $state(4);
  let quitTimer: ReturnType<typeof setTimeout> | undefined;

  const host = $derived(s.gaming.host);
  const games = $derived(s.gaming.games);
  const game = $derived(games.find((x) => x.id === focusedId) ?? games[0] ?? null);
  const launch = $derived(s.gaming.launch);
  const busy = $derived(!!launch && (launch.stage === 'waking' || launch.stage === 'starting' || launch.stage === 'switching'));
  const pc = $derived(host.name ?? 'Gaming PC');

  function tintFor(id: string): [string, string] {
    let h = 0;
    for (const ch of id) h = (h * 31 + ch.charCodeAt(0)) % 360;
    return [`hsl(${h} 45% 30%)`, `hsl(${(h + 50) % 360} 50% 14%)`];
  }

  // Hand the backdrop to Home (it sits behind the top bar), only when the picture changes.
  const heroKey = $derived(game ? `game:${game.id}` : 'gaming');
  const heroArt = $derived(game ? (use4k && game.art.hero4k) || game.art.hero : null);
  const heroColors = $derived(game?.art.colors.join(',') ?? '');
  $effect(() => {
    onhero({ key: heroKey, art: heroArt, colors: heroColors ? heroColors.split(',') : [], tint: game ? tintFor(game.id) : ['#2b3a67', '#141a2e'] });
  });

  const statusLine = $derived.by(() => {
    if (launch && (busy || launch.gameId === game?.id)) return launch.message;
    switch (host.status) {
      case 'unpaired':
        return 'No gaming PC paired yet.';
      case 'online':
        return host.local ? `${pc} is online · this PC` : `${pc} is online`;
      case 'waking':
        return `Waking ${pc}…`;
      default:
        return host.canWake ? `${pc} is asleep or off · Play wakes it` : `${pc} is offline`;
    }
  });

  const dot = $derived(launch?.stage === 'failed' && launch.gameId === game?.id ? 'bad' : busy || host.status === 'waking' ? 'busy' : host.status === 'online' ? 'on' : 'off');

  function eyebrow(t: GameTile): string {
    const parts = [STORE_NAMES[t.store]];
    if (t.running) parts.push('Running');
    else if (t.lastPlayed) parts.push(`Played ${ago(t.lastPlayed)}`);
    return parts.join(' · ');
  }

  function ago(at: number): string {
    const d = Math.floor((Date.now() - at) / 86400_000);
    if (d <= 0) return 'today';
    if (d === 1) return 'yesterday';
    if (d < 30) return `${d} days ago`;
    return new Date(at).toLocaleDateString([], { day: 'numeric', month: 'short' });
  }

  async function play(t: GameTile): Promise<void> {
    if (busy) return;
    if (!t.playable) {
      notify(`Nothing to start for ${t.name}: choose its exe in Advanced Settings → Gaming`);
      return;
    }
    try {
      await client.request({ t: 'gaming.play', gameId: t.id }, 180_000);
    } catch (e) {
      notify((e as Error).message);
    }
  }

  async function quit(t: GameTile): Promise<void> {
    if (confirmQuit !== t.id) {
      confirmQuit = t.id;
      clearTimeout(quitTimer);
      quitTimer = setTimeout(() => (confirmQuit = null), 4000);
      return;
    }
    confirmQuit = null;
    try {
      await client.request({ t: 'gaming.quit', gameId: t.id }, 20_000);
    } catch (e) {
      notify((e as Error).message);
    }
  }

  async function send(msg: { t: 'gaming.wake' } | { t: 'gaming.rescan' }): Promise<void> {
    try {
      await client.request(msg, 180_000);
    } catch (e) {
      notify((e as Error).message);
    }
  }

  function playLabel(t: GameTile): string {
    if (busy && launch?.gameId === t.id) return launch.stage === 'waking' ? 'Waking…' : launch.stage === 'switching' ? 'Switching…' : 'Starting…';
    return t.running ? 'Show game' : 'Play';
  }

  // Options / Menu on a cover opens its art chooser.
  onMount(() =>
    pushHandler((a) => {
      if (a !== 'menu') return false;
      if (artFor) return true; // already choosing
      const id = get(focus.focusedId);
      const t = id?.startsWith('game:') ? games.find((g) => `game:${g.id}` === id) : undefined;
      if (!t) return false;
      artFor = t;
      return true;
    }),
  );

  function fallback(t: GameTile): string {
    const [a, b] = tintFor(t.id);
    return t.art.hero ? `linear-gradient(180deg, rgba(8,9,11,0.1), rgba(8,9,11,0.75)), center / cover no-repeat url("${t.art.hero}")` : `linear-gradient(160deg, ${a}, ${b})`;
  }
</script>

<div class="tab">
  {#key game?.id ?? host.status}
    <section class="top" in:fly={{ y: 10, duration: 260 }}>
      {#if host.status === 'unpaired'}
        <div class="eyebrow">Gaming</div>
        <h1>Gaming PC</h1>
        <p class="line">Pair your gaming PC to see its games here and start them from the couch: Advanced Settings → Gaming → Pair. Its picture comes in on the panel’s second HDMI input.</p>
        <div class="buttons">
          <button class="tv-btn primary" use:focusable={{ group: 'g-hero', autofocus: true, onSelect: openAdmin }} onclick={openAdmin}>Set up in Advanced Settings</button>
        </div>
      {:else if game}
        {@const t = game}
        <div class="eyebrow">{eyebrow(t)}</div>
        <!-- A fixed-height slot: the page doesn't shift while moving between games with different logos. -->
        <div class="mark">
          {#if t.art.logo}
            <img
              class="logo"
              class:mid={logoRatio < 3}
              class:tall={logoRatio < 2}
              src={t.art.logo}
              alt={t.name}
              onload={(e) => {
                const img = e.currentTarget as HTMLImageElement;
                logoRatio = img.naturalWidth / Math.max(1, img.naturalHeight);
              }}
            />
          {:else}
            <h1>{t.name}</h1>
          {/if}
        </div>
        <p class="status"><i class="dot {dot}"></i>{statusLine}</p>
        <p class="desc">{t.description ?? ''}</p>
        <p class="via">{t.launchLabel}</p>
        <div class="buttons">
          <button class="tv-btn primary" class:dim={busy} use:focusable={{ group: 'g-hero', id: 'g-play', preferred: true, onSelect: () => play(t) }} onclick={() => play(t)}>{playLabel(t)}</button>
          {#if t.running}
            <button class="tv-btn" class:warn={confirmQuit === t.id} use:focusable={{ group: 'g-hero', onSelect: () => quit(t) }} onclick={() => quit(t)}>{confirmQuit === t.id ? 'Press again to quit' : 'Quit game'}</button>
          {/if}
          {#if host.status === 'offline' && host.canWake && !busy}
            <button class="tv-btn" use:focusable={{ group: 'g-hero', onSelect: () => send({ t: 'gaming.wake' }) }} onclick={() => send({ t: 'gaming.wake' })}>Wake {pc}</button>
          {/if}
          <button class="tv-btn" use:focusable={{ group: 'g-hero', onSelect: () => (artFor = t) }} onclick={() => (artFor = t)}>Change box art</button>
        </div>
      {:else}
        <div class="eyebrow">Gaming</div>
        <h1>{pc}</h1>
        <p class="status"><i class="dot {dot}"></i>{statusLine}</p>
        <p class="line">
          {host.status === 'online'
            ? 'No games found. Steam, GOG and Epic games are found by themselves; add others in Advanced Settings → Gaming.'
            : `Turn on ${pc} once, so it can send its list of games.`}
        </p>
        <div class="buttons">
          {#if host.status === 'online'}
            <button class="tv-btn primary" use:focusable={{ group: 'g-hero', autofocus: true, onSelect: () => send({ t: 'gaming.rescan' }) }} onclick={() => send({ t: 'gaming.rescan' })}>{host.scanning ? 'Looking…' : 'Look again'}</button>
          {:else if host.canWake}
            <button class="tv-btn primary" use:focusable={{ group: 'g-hero', autofocus: true, onSelect: () => send({ t: 'gaming.wake' }) }} onclick={() => send({ t: 'gaming.wake' })}>Wake {pc}</button>
          {/if}
          <button class="tv-btn" use:focusable={{ group: 'g-hero', onSelect: openAdmin }} onclick={openAdmin}>Advanced Settings</button>
        </div>
      {/if}
    </section>
  {/key}

  {#if games.length}
    <section class="library scroller" aria-label="Games">
      {#each games as t (t.id)}
        <button
          class="cover"
          class:off={!t.playable}
          aria-label={t.name}
          data-menu=""
          use:focusable={{ group: 'g-games', id: 'game:' + t.id, onFocus: () => (focusedId = t.id), onSelect: () => play(t) }}
          onclick={() => play(t)}
        >
          {#if t.art.cover}
            <img src={t.art.cover} alt="" loading="lazy" />
          {:else}
            <span class="fallback" style:background={fallback(t)}>
              {#if t.art.logo}<img class="flogo" src={t.art.logo} alt="" />{:else}<span class="fname">{t.name}</span>{/if}
            </span>
          {/if}
          {#if t.running}<i class="badge">Running</i>{/if}
        </button>
      {/each}
    </section>
  {/if}
</div>

{#if artFor}
  <GameArtPicker game={artFor} {client} {notify} onclose={() => (artFor = null)} />
{/if}

<style>
  .tab {
    flex: 1;
    min-height: 0;
    display: flex;
    flex-direction: column;
    gap: 3rem;
  }
  .top {
    margin-top: 4rem;
    max-width: 60rem;
    display: flex;
    flex-direction: column;
    gap: 1.125rem;
  }
  h1 {
    margin: 0;
    font-size: 5.5rem;
    line-height: 0.95;
    font-weight: 600;
    letter-spacing: -0.045em;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .mark {
    height: 11.5rem;
    display: flex;
    align-items: flex-end;
    min-width: 0;
  }
  .mark h1 {
    max-width: 100%;
  }
  .logo {
    display: block;
    max-width: 46rem;
    max-height: 11.5rem;
    object-fit: contain;
    object-position: left bottom;
    filter: drop-shadow(0 0.5rem 2rem rgba(0, 0, 0, 0.6));
  }
  /* Less wide logos would get very tall at full width: lower caps (wide ones look the same). */
  .logo.mid {
    max-height: 9.5rem;
  }
  .logo.tall {
    max-height: 7.5rem;
  }
  .line {
    margin: 0;
    font-size: 1.375rem;
    line-height: 1.5;
    color: var(--text-2);
  }
  .status {
    margin: 0;
    display: flex;
    align-items: center;
    gap: 0.75rem;
    font-size: 1.375rem;
    color: var(--text-2);
    min-height: 1.5em;
  }
  .desc {
    margin: 0;
    max-width: 52rem;
    font-size: 1.25rem;
    line-height: 1.5;
    color: var(--text-2);
    display: -webkit-box;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    min-height: 3em; /* two lines, also when shorter or missing: Play doesn't move between games */
    -webkit-box-orient: vertical;
    overflow: hidden;
  }
  .via {
    margin: -0.25rem 0 0;
    font-size: 1rem;
    color: var(--text-3);
  }
  .dot {
    width: 0.625rem;
    height: 0.625rem;
    border-radius: 50%;
    background: var(--text-4);
    flex-shrink: 0;
  }
  .dot.on {
    background: var(--accent);
  }
  .dot.busy {
    background: var(--night);
    animation: pulse 1s ease-in-out infinite alternate;
  }
  .dot.bad {
    background: #ff6b5a;
  }
  @keyframes pulse {
    to {
      opacity: 0.3;
    }
  }
  .buttons {
    display: flex;
    gap: 0.875rem;
    margin-top: 1.25rem;
    min-height: 3.625rem;
  }
  .tv-btn.dim {
    opacity: 0.7;
  }
  .tv-btn.warn {
    border-color: #ff6b5a;
    color: #ffb4aa;
  }
  .library {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    display: grid;
    grid-template-columns: repeat(8, minmax(0, 1fr));
    align-content: start;
    gap: 1.5rem 1.25rem;
    /* Room for the focus outline inside the scroll box. */
    /* To the screen's bottom edge (through the page's bottom padding), so a full row of
       covers always fits under the hero, whatever the logo and description take. */
    margin: 0 -5rem -2.75rem -1rem;
    padding: 0.75rem 5rem 2.75rem 1rem;
  }
  .cover {
    position: relative;
    aspect-ratio: 2 / 3;
    padding: 0;
    border: 0;
    border-radius: var(--r-3);
    overflow: hidden;
    background: #14161c;
    outline: 2px solid transparent;
    outline-offset: 4px;
    transition:
      outline-color var(--t-fast) var(--ease),
      transform var(--t-fast) var(--ease);
  }
  .cover:global(.focused) {
    outline-color: var(--accent);
    transform: scale(1.04);
  }
  .cover.off {
    opacity: 0.5;
  }
  .cover img {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    object-fit: cover;
  }
  .fallback {
    position: absolute;
    inset: 0;
    display: flex;
    align-items: flex-end;
    justify-content: center;
    padding: 1rem;
  }
  .fallback .flogo {
    position: static;
    width: 90%;
    height: auto;
    max-height: 40%;
    object-fit: contain;
  }
  .fname {
    font-size: 1.25rem;
    font-weight: 600;
    line-height: 1.2;
    text-align: center;
    color: var(--white);
    text-shadow: 0 1px 8px rgba(0, 0, 0, 0.7);
  }
  .badge {
    position: absolute;
    left: 0.625rem;
    top: 0.625rem;
    padding: 0.125rem 0.5rem;
    border-radius: var(--r-1);
    background: var(--accent);
    color: #08090b;
    font-style: normal;
    font-size: 0.75rem;
    font-weight: 700;
    letter-spacing: 0.08em;
    text-transform: uppercase;
  }
</style>
