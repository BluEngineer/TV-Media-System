<script lang="ts">
  // More: Listen on this phone, Now Playing mini controls, sleep timer, accent colour,
  // PC power, guest QR, alerts, links. Guests see listening and playback controls.
  import { featureOn, formatClock, livePosition, type TvState } from '@tvos/shared';
  import { AccentPicker, Icon, type AgentClient } from '@tvos/ui';
  import { buzz } from '../lib/press';
  import { listen, setSilence, startListening, stopListening } from '../lib/listen';
  import { canInstall, fullscreenInBrowser, install, installed, setFullscreenInBrowser } from '../lib/appmode';

  interface Props {
    s: TvState;
    client: AgentClient;
    guest: boolean;
  }

  let { s, client, guest }: Props = $props();
  let now = $state(Date.now());
  let videoUrl = $state('');
  let guestQr = $state<{ svg: string; url: string; expiresAt: number } | null>(null);
  let msg = $state<string | null>(null);
  let accentTimer: ReturnType<typeof setTimeout> | undefined;

  $effect(() => {
    const t = setInterval(() => (now = Date.now()), 1000);
    return () => clearInterval(t);
  });

  const np = $derived(s.nowPlaying);
  const pos = $derived(livePosition(np.progressMs, np.sampledAt - client.serverOffset(), np.playing, np.durationMs, now));
  const alerts = $derived(s.alerts.filter((a) => !a.resolved));

  async function act(m: Parameters<AgentClient['request']>[0]): Promise<void> {
    buzz();
    try {
      await client.request(m);
    } catch (e) {
      msg = (e as Error).message;
    }
  }

  function pickAccent(hex: string): void {
    clearTimeout(accentTimer);
    accentTimer = setTimeout(() => client.send({ t: 'theme.accent', color: hex }), 120);
  }

  async function setPcPower(mode: 'always' | 'sleep'): Promise<void> {
    try {
      const { config } = await client.api<{ config: Record<string, any> }>('/api/config');
      config.power.pcWhenTvOff = mode;
      await client.api('/api/config', { method: 'PUT', json: config });
    } catch (e) {
      msg = (e as Error).message;
    }
  }

  async function showGuestQr(): Promise<void> {
    try {
      guestQr = await client.api('/api/pair/code?kind=guest');
    } catch (e) {
      msg = (e as Error).message;
    }
  }

  async function revokeGuests(): Promise<void> {
    try {
      const r = await client.api<{ revoked: number }>('/api/devices/revoke-guests', { method: 'POST' });
      msg = `Removed ${r.revoked} guest ${r.revoked === 1 ? 'device' : 'devices'}`;
      guestQr = null;
    } catch (e) {
      msg = (e as Error).message;
    }
  }

  const listenLine = $derived(
    !$listen.on
      ? 'The TV’s sound on your earbuds. The room speakers go quiet meanwhile.'
      : $listen.status === 'connecting'
        ? 'Connecting…'
        : $listen.status === 'waiting'
          ? 'Listening · the TV isn’t playing anything right now'
          : 'Listening · sound runs a little behind the picture',
  );

  function toggleListen(): void {
    buzz();
    // Started from the tap itself: Android only starts audio from a user gesture.
    if ($listen.on) stopListening();
    else void startListening(client);
  }

  // ── TV OS: version, updates, restart (owners) ──────────────────────────
  const u = $derived(s.update);
  const updateLine = $derived(
    u.phase === 'off' ? 'Development copy: no updates'
      : u.phase === 'ready' ? `Version ${u.available?.version} is ready to install`
      : u.phase === 'downloading' || u.phase === 'preparing' ? `Getting version ${u.available?.version} ready…`
      : u.phase === 'checking' ? 'Checking for updates…'
      : u.phase === 'installing' ? 'Installing…'
      : u.lastError ? `Last check failed: ${u.lastError}`
      : 'Up to date',
  );

  async function tvos(command: { t: 'update.check' } | { t: 'update.install' } | { t: 'system.restart'; target: 'pc' | 'tvos' }, ask?: string): Promise<void> {
    if (ask && !confirm(ask)) return;
    buzz();
    try {
      await client.request(command);
    } catch (e) {
      msg = (e as Error).message;
    }
  }

  async function unpair(): Promise<void> {
    // Forget this phone on the TV too; otherwise its pairing cookie would sign it straight back in.
    await client.api('/api/session', { method: 'DELETE' }).catch(() => undefined);
    localStorage.removeItem('tvos.token');
    location.replace('/');
  }
</script>

{#snippet appCard()}
  <section class="card">
    <div class="h-label">App</div>
    {#if installed}
      <p class="line muted small">Installed: it opens without browser bars.</p>
    {:else}
      {#if $canInstall}
        <button class="pbtn primary" onclick={install}><Icon name="app" size="1.125rem" />Install as app</button>
      {:else}
        <p class="line muted small">
          {isSecureContext
            ? 'To install: Chrome menu ⋮ → Add to Home screen → Install.'
            : 'Chrome only installs apps from an https address. Open the remote through the TV’s Tailscale address to install it; until then it goes full screen on the first tap.'}
        </p>
      {/if}
      <label class="check">
        <input type="checkbox" checked={$fullscreenInBrowser} onchange={(e) => setFullscreenInBrowser(e.currentTarget.checked)} />
        <span>Full screen in the browser</span>
      </label>
    {/if}
  </section>
{/snippet}

<div class="screen">
  <!-- Earbuds: the PC's sound on this phone (owners and guests). -->
  <section class="card">
    <div class="h-label">Listen on this phone</div>
    <p class="line muted small">{listenLine}</p>
    <div class="two">
      <button class="pbtn" class:primary={!$listen.on} onclick={toggleListen}>
        <Icon name="headphones" size="1.125rem" />{$listen.on ? 'Stop listening' : 'Listen'}
      </button>
      {#if $listen.on}
        <button class="pbtn" class:on={!$listen.silence} onclick={() => setSilence(!$listen.silence)}>
          {$listen.silence ? 'Room speakers off' : 'Room speakers on'}
        </button>
      {/if}
    </div>
    {#if $listen.error}<p class="line small listen-err">{$listen.error}</p>{/if}
  </section>

  {#if s.player.active}
    {@const p = s.player}
    {@const ppos = p.paused ? p.positionSec : p.positionSec + (now - (p.sampledAt - client.serverOffset())) / 1000}
    <section class="card np">
      <div class="row">
        {#if p.artUrl}<img src={p.artUrl} alt="" />{/if}
        <div class="meta">
          <div class="h-label">{p.source === 'youtube' ? 'YouTube' : 'Video player'}</div>
          <strong class="title">{p.title || 'Video'}</strong>
          {#if p.artist}<span class="muted">{p.artist}</span>{/if}
        </div>
      </div>
      <button
        class="bar seek"
        aria-label="Seek"
        onclick={(e) => {
          const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
          act({ t: 'player.command', command: 'seek', value: Math.round(((e.clientX - r.left) / r.width) * p.durationSec) });
        }}><div style:width="{p.durationSec ? Math.min(100, (ppos / p.durationSec) * 100) : 0}%"></div></button
      >
      <div class="times muted num"><span>{formatClock(ppos * 1000)}</span><span>{formatClock(p.durationSec * 1000)}</span></div>
      <div class="ctrls">
        <button class="pbtn" aria-label="Back 10 seconds" onclick={() => act({ t: 'player.command', command: 'prev' })}><Icon name="prev" size="1.125rem" /></button>
        <button class="pbtn primary" onclick={() => act({ t: 'player.command', command: 'toggle' })}>{p.paused ? 'Play' : 'Pause'}</button>
        <button class="pbtn" aria-label="Forward 30 seconds" onclick={() => act({ t: 'player.command', command: 'next' })}><Icon name="next" size="1.125rem" /></button>
      </div>
      {#if p.source === 'mpv'}
        <div class="ctrls">
          <button class="pbtn" onclick={() => act({ t: 'player.command', command: 'sub' })}>Subtitles · {p.subtitles || 'Off'}</button>
          <button class="pbtn" onclick={() => act({ t: 'player.command', command: 'audio' })}>Audio · {p.audioTrack || '1'}</button>
          <button class="pbtn" onclick={() => act({ t: 'player.command', command: 'stop' })}>Stop</button>
        </div>
      {/if}
    </section>
  {:else if np.title}
    <section class="card np">
      <div class="row">
        {#if np.artUrl}<img src={np.artUrl} alt="" />{/if}
        <div class="meta">
          <div class="h-label">{np.playing ? 'Now playing' : 'Paused'}</div>
          <strong class="title">{np.title}</strong>
          <span class="muted">{np.artist}</span>
        </div>
      </div>
      <button
        class="bar seek"
        aria-label="Seek"
        onclick={(e) => {
          const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
          act({ t: 'media.control', action: 'seek', target: 'spotify', positionMs: Math.round(((e.clientX - r.left) / r.width) * np.durationMs) });
        }}><div style:width="{np.durationMs ? (pos / np.durationMs) * 100 : 0}%"></div></button
      >
      <div class="times muted num"><span>{formatClock(pos)}</span><span>{formatClock(np.durationMs)}</span></div>
      <div class="ctrls">
        <button class="pbtn" aria-label="Previous" onclick={() => act({ t: 'media.control', action: 'prev', target: 'spotify' })}><Icon name="prev" size="1.125rem" /></button>
        <button class="pbtn primary" onclick={() => act({ t: 'media.control', action: 'playpause', target: 'spotify' })}>{np.playing ? 'Pause' : 'Play'}</button>
        <button class="pbtn" aria-label="Next" onclick={() => act({ t: 'media.control', action: 'next', target: 'spotify' })}><Icon name="next" size="1.125rem" /></button>
      </div>
      {#if !np.onThisDevice && !guest}
        <button class="pbtn" onclick={() => act({ t: 'spotify.transfer' })}>Play on the TV{np.device ? ` (now on ${np.device})` : ''}</button>
      {/if}
      {#if !guest}
        <button class="pbtn" class:on={np.musicVideo.enabled} onclick={() => act({ t: 'nowplaying.musicVideo', enabled: !np.musicVideo.enabled })}>
          Music video · {np.musicVideo.enabled ? (np.musicVideo.status === 'searching' ? 'finding…' : np.musicVideo.status === 'ready' ? 'on' : np.musicVideo.status) : 'off'}
        </button>
        {#if np.musicVideo.enabled}
          <form
            class="inline"
            onsubmit={(e) => {
              e.preventDefault();
              act({ t: 'nowplaying.videoOverride', url: videoUrl });
              videoUrl = '';
            }}
          >
            <input class="field" bind:value={videoUrl} placeholder="Wrong video? Paste a YouTube link" inputmode="url" />
            <button class="pbtn" disabled={!videoUrl.trim()}>Use</button>
          </form>
          {#if np.musicVideo.status === 'ready'}
            <!-- Video sync: + when the video runs behind the music. Remembered per track. -->
            <div class="ctrls">
              <button class="pbtn" aria-label="Video earlier" onclick={() => act({ t: 'nowplaying.videoOffset', deltaMs: -250 })}>−</button>
              <span class="sync num">
                Video sync {np.musicVideo.offsetMs >= 0 ? '+' : '−'}{(Math.abs(np.musicVideo.offsetMs) / 1000).toFixed(2)} s
                <small class="muted">{np.musicVideo.sync === 'audio' ? 'matched' : np.musicVideo.sync === 'manual' ? 'by hand' : 'estimate'}</small>
              </span>
              <button class="pbtn" aria-label="Video later" onclick={() => act({ t: 'nowplaying.videoOffset', deltaMs: 250 })}>+</button>
            </div>
          {/if}
        {/if}
      {/if}
    </section>
  {/if}

  {#if !guest && featureOn(s.ui.features, 'decor')}
    <section class="card">
      <div class="h-label">Decor</div>
      {#if s.decor.active}
        <p class="line">Showing <strong>{s.decor.scene?.name}</strong>{s.decor.reason === 'idle' ? ' (started after idle)' : ''}.</p>
        <div class="chips two">
          <button class="pbtn" onclick={() => act({ t: 'decor.next' })}>Next wallpaper</button>
          <button class="pbtn primary" onclick={() => act({ t: 'decor.stop' })}>Stop decor</button>
        </div>
      {:else}
        <p class="line muted small">
          {s.decor.suggested?.chosen ? 'Your pick' : 'Now it would show'}: “{s.decor.suggested?.sceneName ?? '—'}”{s.decor.suggested?.rule ? ` (rule: ${s.decor.suggested.rule})` : ''}. {s.decor.idle.enabled
            ? `Starts by itself after ${s.decor.idle.minutes} min idle.`
            : 'Idle start is off.'}
        </p>
        <button class="pbtn primary" onclick={() => act({ t: 'decor.start' })}>Start decor</button>
      {/if}
      <!-- Scenes and their settings are picked on the TV (Decor tab); the phone only starts, stops and mutes. -->
      <button class="pbtn" class:on={s.decor.muted} onclick={() => act({ t: 'decor.mute', muted: !s.decor.muted })}>
        {s.decor.muted ? 'Decor muted · tap for sound' : 'Mute decor'}
      </button>
    </section>

    <section class="card">
      <div class="h-label">Sleep</div>
      {#if s.sleep.active}
        <p class="line">Fading out, TV off in {Math.max(1, Math.round(((s.sleep.endsAt ?? 0) - now) / 60000))} min.</p>
        <button class="pbtn" onclick={() => act({ t: 'sleep.cancel' })}>Cancel sleep timer</button>
      {:else}
        <div class="chips">
          {#each [15, 30, 45, 60, 90] as m (m)}
            <button class="pbtn" onclick={() => act({ t: 'sleep.start', minutes: m })}>{m} min</button>
          {/each}
        </div>
      {/if}
    </section>

    <section class="card">
      <div class="h-label">Accent colour</div>
      <AccentPicker value={s.ui.accent} onpick={pickAccent} />
    </section>

    <section class="card">
      <div class="h-label">PC when TV is off</div>
      <div class="chips two">
        <button class="pbtn" class:primary={s.system.pcWhenTvOff === 'always'} onclick={() => setPcPower('always')}>Always on</button>
        <button class="pbtn" class:primary={s.system.pcWhenTvOff === 'sleep'} onclick={() => setPcPower('sleep')}>Sleep</button>
      </div>
      <p class="line muted small">
        {s.system.pcWhenTvOff === 'sleep'
          ? 'This remote is served by the PC: while it sleeps, “TV on” needs Wake-on-LAN. If waking fails, use the panel’s own remote.'
          : 'Default. Instant TV-on; only the panel switches off.'}
      </p>
    </section>

    <section class="card">
      <div class="h-label">Guests</div>
      {#if guestQr}
        <div class="qr">{@html guestQr.svg}</div>
        <p class="line muted small">Friends on your Wi-Fi scan this for a guest remote. It expires on its own.</p>
      {/if}
      <div class="chips two">
        <button class="pbtn" onclick={showGuestQr}><Icon name="qr" size="1.125rem" />Show guest QR</button>
        <button class="pbtn" onclick={revokeGuests}>Revoke guests</button>
      </div>
    </section>

    {#if alerts.length}
      <section class="card">
        <div class="h-label">Alerts</div>
        {#each alerts as a (a.id)}
          <p class="alert {a.level}"><Icon name="alert" size="1rem" stroke={2} />{a.message}</p>
        {/each}
      </section>
    {/if}

    {@render appCard()}

    <section class="card">
      <div class="h-label">TV OS {u.installed.version ?? ''}</div>
      <p class="line muted small">{updateLine}</p>
      <div class="two">
        {#if u.phase === 'ready'}
          <button class="pbtn primary" onclick={() => tvos({ t: 'update.install' }, `Install version ${u.available?.version} now? The TV restarts once, about a minute.`)}>Install on the TV</button>
        {/if}
        <button class="pbtn" disabled={u.phase === 'checking' || u.phase === 'installing' || u.phase === 'off'} onclick={() => tvos({ t: 'update.check' })}>Check for updates</button>
      </div>
      <div class="two">
        <button class="pbtn" onclick={() => tvos({ t: 'system.restart', target: 'tvos' }, 'Restart TV OS? The TV screen is back in about 20 seconds.')}>Restart TV OS</button>
        <button class="pbtn" onclick={() => tvos({ t: 'system.restart', target: 'pc' }, 'Restart the whole PC? It takes a minute or two.')}>Restart PC</button>
      </div>
    </section>

    <section class="links">
      <a class="pbtn" href="/admin/" target="_blank" rel="noopener">Advanced settings</a>
      <button class="pbtn" onclick={unpair}>Unpair this phone</button>
    </section>
  {:else}
    {@render appCard()}

    <section class="links">
      <button class="pbtn" onclick={unpair}>Leave guest mode</button>
    </section>
  {/if}

  {#if msg}<button class="msg" onclick={() => (msg = null)}>{msg}</button>{/if}
  <p class="muted small ver">TV OS {s.system.version}</p>
</div>

<style>
  section {
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
  }
  .np .row {
    display: flex;
    gap: 0.875rem;
    align-items: center;
  }
  .np img {
    width: 4.5rem;
    height: 4.5rem;
    border-radius: var(--r-2);
    object-fit: cover;
  }
  .meta {
    display: flex;
    flex-direction: column;
    gap: 0.25rem;
    min-width: 0;
  }
  .title {
    font-size: 1.0625rem;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .bar {
    height: 3px;
    background: rgba(236, 238, 242, 0.16);
  }
  .bar div {
    height: 3px;
    background: var(--accent);
  }
  .bar.seek {
    display: block;
    width: 100%;
    height: 1.5rem;
    padding: 0;
    border: 0;
    background: linear-gradient(rgba(236, 238, 242, 0.16), rgba(236, 238, 242, 0.16)) center / 100% 3px no-repeat;
    position: relative;
  }
  .bar.seek div {
    position: absolute;
    left: 0;
    top: 50%;
    transform: translateY(-50%);
  }
  .line strong {
    color: var(--text);
  }
  .times {
    display: flex;
    justify-content: space-between;
    font-size: 0.75rem;
    margin-top: -0.375rem;
  }
  .ctrls {
    display: grid;
    grid-template-columns: 1fr 1.6fr 1fr;
    gap: 0.5rem;
  }
  .pbtn.on {
    border-color: var(--accent);
  }
  .inline {
    display: flex;
    gap: 0.5rem;
  }
  .two {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 0.5rem;
  }
  .listen-err {
    color: var(--night-2);
  }
  .sync {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    font-size: 0.875rem;
    font-weight: 600;
  }
  .sync small {
    font-size: 0.6875rem;
    font-weight: 500;
  }
  .chips {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 0.5rem;
  }
  .chips.two {
    grid-template-columns: 1fr 1fr;
  }
  .line {
    margin: 0;
    font-size: 0.875rem;
    line-height: 1.45;
  }
  .small {
    font-size: 0.8125rem;
  }
  .qr {
    width: 12rem;
    height: 12rem;
    align-self: center;
  }
  .qr :global(svg) {
    width: 100%;
    height: 100%;
  }
  .alert {
    margin: 0;
    display: flex;
    gap: 0.5rem;
    align-items: flex-start;
    font-size: 0.875rem;
    line-height: 1.4;
  }
  .alert.warn {
    color: var(--night-2);
  }
  .alert.error {
    color: var(--danger);
  }
  .check {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    min-height: 2.25rem;
    font-size: 0.875rem;
  }
  .check input {
    width: 1.125rem;
    height: 1.125rem;
    accent-color: var(--accent);
  }
  .links {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 0.5rem;
  }
  a.pbtn {
    text-decoration: none;
  }
  .msg {
    padding: 0.75rem;
    border: 1px solid var(--line-strong);
    border-radius: var(--r-2);
    background: var(--surface);
    color: var(--text);
    text-align: left;
  }
  .ver {
    text-align: center;
    margin: 0.5rem 0 0;
  }
</style>
