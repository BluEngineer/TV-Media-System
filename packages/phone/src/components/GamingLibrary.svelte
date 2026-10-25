<script lang="ts">
  // The gaming PC's games on the phone (owner): its status with Wake, a grid of covers,
  // and a sheet with Play / Quit. Play wakes the PC if needed, starts the game there and
  // switches the TV to its HDMI input; "Back to TV" returns to the media PC. "Change box art"
  // picks from SteamGridDB.
  import { fade, fly } from 'svelte/transition';
  import { STORE_NAMES, type GameTile, type TvState } from '@tvos/shared';
  import { Icon, type AgentClient } from '@tvos/ui';
  import { buzz } from '../lib/press';
  import ArtChooser from './ArtChooser.svelte';

  interface Props {
    s: TvState;
    client: AgentClient;
  }

  let { s, client }: Props = $props();
  let openId = $state<string | null>(null);
  let error = $state<string | null>(null);
  let note = $state<string | null>(null);
  let artFor = $state<GameTile | null>(null);

  const host = $derived(s.gaming.host);
  const games = $derived(s.gaming.games);
  const launch = $derived(s.gaming.launch);
  const busy = $derived(!!launch && (launch.stage === 'waking' || launch.stage === 'starting' || launch.stage === 'switching'));
  const sel = $derived(games.find((g) => g.id === openId) ?? null);
  const pc = $derived(host.name ?? 'Gaming PC');
  /** The TV shows the gaming PC (HDMI 2), or a game runs over the TV window on this same PC. */
  const onGame = $derived(s.panel.input === 'game' || (host.local && s.gaming.running.length > 0 && !s.foreground.launcher));

  const status = $derived(
    host.status === 'online' ? (host.local ? 'Online · this PC' : 'Online') : host.status === 'waking' ? 'Waking…' : host.canWake ? 'Asleep or off' : 'Offline',
  );

  async function run(fn: () => Promise<unknown>): Promise<void> {
    buzz();
    error = null;
    try {
      await fn();
    } catch (e) {
      error = (e as Error).message;
    }
  }

  function play(g: GameTile): void {
    openId = null;
    void run(() => client.request({ t: 'gaming.play', gameId: g.id }, 180_000));
  }

  function quit(g: GameTile): void {
    if (!confirm(`Quit ${g.name}? Unsaved progress is lost.`)) return;
    void run(() => client.request({ t: 'gaming.quit', gameId: g.id }, 20_000));
  }

  function backToTv(): void {
    void run(() => (s.panel.input === 'game' ? client.request({ t: 'input.set', source: 'media' }, 20_000) : client.request({ t: 'home' })));
  }

  function tint(id: string): string {
    let h = 0;
    for (const ch of id) h = (h * 31 + ch.charCodeAt(0)) % 360;
    return `linear-gradient(160deg, hsl(${h} 45% 30%), hsl(${(h + 50) % 360} 50% 14%))`;
  }

  function ago(at: number | null): string {
    if (!at) return 'Not played from the TV yet';
    const d = Math.floor((Date.now() - at) / 86400_000);
    return d <= 0 ? 'Played today' : d === 1 ? 'Played yesterday' : `Played ${d} days ago`;
  }
</script>

<section class="gaming">
  <div class="head">
    <div class="h-label">Gaming · {pc}</div>
    {#if host.status !== 'unpaired'}<span class="chip"><i class="dot" class:on={host.status === 'online'} class:busy={host.status === 'waking' || busy}></i>{status}</span>{/if}
  </div>

  {#if host.status === 'unpaired'}
    <p class="muted small">Pair your gaming PC to start its games from here: Advanced settings → Gaming.</p>
    <a class="pbtn" href="/admin/#gaming" target="_blank" rel="noopener">Advanced settings</a>
  {:else}
    {#if launch}
      <p class="launch" class:bad={launch.stage === 'failed'}>{launch.message}</p>
    {/if}
    {#if error && !launch}<p class="launch bad">{error}</p>{/if}
    {#if note && !launch && !error}<p class="launch">{note}</p>{/if}

    {#if onGame || (host.status === 'offline' && host.canWake)}
      <div class="acts">
        {#if onGame}<button class="pbtn" onclick={backToTv}><Icon name="tv" size="1.125rem" />Back to TV</button>{/if}
        {#if host.status === 'offline' && host.canWake}<button class="pbtn" disabled={busy} onclick={() => run(() => client.request({ t: 'gaming.wake' }))}><Icon name="power" size="1.125rem" />Wake {pc}</button>{/if}
      </div>
    {/if}

    {#if games.length}
      <div class="grid">
        {#each games as g (g.id)}
          <button class="cover" class:off={!g.playable} onclick={() => (openId = g.id)} aria-label={g.name}>
            {#if g.art.cover}<img src={g.art.cover} alt="" loading="lazy" />{:else}<span class="fb" style:background={g.art.hero ? `center / cover url("${g.art.hero}")` : tint(g.id)}><span>{g.name}</span></span>{/if}
            {#if g.running}<i class="badge">Running</i>{/if}
          </button>
        {/each}
      </div>
    {:else}
      <p class="muted small">{host.status === 'online' ? 'No games found yet. Add games by hand in Advanced settings → Gaming.' : `Turn on ${pc} once so it can send its list of games.`}</p>
    {/if}
  {/if}
</section>

{#if sel}
  {@const g = sel}
  <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
  <div class="scrim" transition:fade={{ duration: 160 }} onclick={() => (openId = null)}></div>
  <div class="sheet" role="dialog" aria-label={g.name} transition:fly={{ y: 60, duration: 220 }}>
    <div class="art" style:background={g.art.hero ? `center / cover url("${g.art.hero}")` : tint(g.id)}>
      {#if g.art.logo}<img class="logo" src={g.art.logo} alt={g.name} />{/if}
    </div>
    <div class="body">
      {#if !g.art.logo}<h2>{g.name}</h2>{/if}
      <p class="muted small">{STORE_NAMES[g.store]} · {g.running ? 'Running now' : ago(g.lastPlayed)} · {g.launchLabel}</p>
      {#if g.description}<p class="small">{g.description}</p>{/if}
      <button class="pbtn primary big" disabled={busy || !g.playable} onclick={() => play(g)}>
        <Icon name="play" size="1.25rem" />{g.running ? 'Show on the TV' : host.status === 'online' ? 'Play' : host.canWake ? `Wake ${pc} and play` : 'Play'}
      </button>
      {#if !g.playable}<p class="muted small">Nothing to start yet: choose its .exe in Advanced settings → Gaming.</p>{/if}
      <div class="acts">
        {#if g.running}<button class="pbtn" onclick={() => quit(g)}>Quit game</button>{/if}
        <button class="pbtn" onclick={() => ((artFor = g), (openId = null))}>Change box art</button>
        <button class="pbtn" onclick={() => (openId = null)}>Close</button>
      </div>
    </div>
  </div>
{/if}

{#if artFor}
  <ArtChooser
    game={artFor}
    {client}
    onclose={(m) => {
      artFor = null;
      note = m ?? null;
    }}
  />
{/if}

<style>
  .gaming {
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
  }
  .head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.75rem;
  }
  .chip {
    display: inline-flex;
    align-items: center;
    gap: 0.375rem;
    font-size: 0.75rem;
    color: var(--text-2);
  }
  .dot {
    width: 0.4375rem;
    height: 0.4375rem;
    border-radius: 50%;
    background: var(--text-4);
  }
  .dot.on {
    background: var(--accent);
  }
  .dot.busy {
    background: var(--night);
  }
  .small {
    margin: 0;
    font-size: 0.8125rem;
    line-height: 1.45;
  }
  .launch {
    margin: 0;
    font-size: 0.875rem;
    color: var(--accent);
  }
  .launch.bad {
    color: #ffb4aa;
  }
  .acts {
    display: flex;
    gap: 0.5rem;
    flex-wrap: wrap;
  }
  .grid {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 0.625rem;
  }
  .cover {
    position: relative;
    aspect-ratio: 2 / 3;
    padding: 0;
    border: 1px solid var(--line);
    border-radius: var(--r-2);
    overflow: hidden;
    background: var(--surface);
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
  .fb {
    position: absolute;
    inset: 0;
    display: flex;
    align-items: flex-end;
    padding: 0.5rem;
  }
  .fb span {
    font-size: 0.8125rem;
    font-weight: 600;
    color: #fff;
    text-align: left;
    text-shadow: 0 1px 6px rgba(0, 0, 0, 0.8);
  }
  .badge {
    position: absolute;
    left: 0.375rem;
    top: 0.375rem;
    padding: 0.0625rem 0.375rem;
    border-radius: var(--r-1);
    background: var(--accent);
    color: #08090b;
    font-style: normal;
    font-size: 0.625rem;
    font-weight: 700;
    letter-spacing: 0.08em;
    text-transform: uppercase;
  }
  .scrim {
    position: fixed;
    inset: 0;
    z-index: 20;
    background: rgba(5, 6, 8, 0.6);
  }
  .sheet {
    position: fixed;
    left: 0;
    right: 0;
    bottom: 0;
    z-index: 21;
    background: var(--surface);
    border-top: 1px solid var(--line-strong);
    border-radius: var(--r-4) var(--r-4) 0 0;
    overflow: hidden;
    padding-bottom: env(safe-area-inset-bottom);
  }
  .art {
    position: relative;
    height: 11rem;
    display: flex;
    align-items: flex-end;
    padding: 1rem 1.25rem;
  }
  .art::after {
    content: '';
    position: absolute;
    inset: 0;
    background: linear-gradient(180deg, rgba(0, 0, 0, 0) 40%, var(--surface) 100%);
  }
  .logo {
    position: relative;
    z-index: 1;
    max-width: 70%;
    max-height: 5.5rem;
    object-fit: contain;
    object-position: left bottom;
  }
  .body {
    padding: 0.5rem 1.25rem 1.25rem;
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
  }
  h2 {
    margin: 0;
    font-size: 1.375rem;
    letter-spacing: -0.02em;
  }
  .big {
    height: 3.25rem;
    font-size: 1rem;
  }
</style>
