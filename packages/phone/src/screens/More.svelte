<script lang="ts">
  // More: Now Playing mini controls, sleep timer, accent colour, PC power,
  // guest QR, alerts, links. Guests only see playback controls.
  import { formatClock, livePosition, type TvState } from '@tvos/shared';
  import { AccentPicker, Icon, type AgentClient } from '@tvos/ui';
  import { buzz } from '../lib/press';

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

  function unpair(): void {
    localStorage.removeItem('tvos.token');
    location.replace('/');
  }
</script>

<div class="screen">
  {#if s.player.active}
    <section class="card np">
      <div class="h-label">Video player</div>
      <strong class="title">{s.player.title || 'Video'}</strong>
      <span class="muted num">{formatClock(s.player.positionSec * 1000)} / {formatClock(s.player.durationSec * 1000)}</span>
      <div class="ctrls">
        <button class="pbtn" aria-label="Back 10 seconds" onclick={() => act({ t: 'player.command', command: 'prev' })}><Icon name="prev" size="1.125rem" /></button>
        <button class="pbtn primary" onclick={() => act({ t: 'player.command', command: 'toggle' })}>{s.player.paused ? 'Play' : 'Pause'}</button>
        <button class="pbtn" aria-label="Forward 30 seconds" onclick={() => act({ t: 'player.command', command: 'next' })}><Icon name="next" size="1.125rem" /></button>
      </div>
      <div class="ctrls">
        <button class="pbtn" onclick={() => act({ t: 'player.command', command: 'sub' })}>Subtitles · {s.player.subtitles || 'Off'}</button>
        <button class="pbtn" onclick={() => act({ t: 'player.command', command: 'audio' })}>Audio · {s.player.audioTrack || '1'}</button>
        <button class="pbtn" onclick={() => act({ t: 'player.command', command: 'stop' })}>Stop</button>
      </div>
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
      <div class="bar"><div style:width="{np.durationMs ? (pos / np.durationMs) * 100 : 0}%"></div></div>
      <div class="times muted num"><span>{formatClock(pos)}</span><span>{formatClock(np.durationMs)}</span></div>
      <div class="ctrls">
        <button class="pbtn" aria-label="Previous" onclick={() => act({ t: 'media.control', action: 'prev' })}><Icon name="prev" size="1.125rem" /></button>
        <button class="pbtn primary" onclick={() => act({ t: 'media.control', action: 'playpause' })}>{np.playing ? 'Pause' : 'Play'}</button>
        <button class="pbtn" aria-label="Next" onclick={() => act({ t: 'media.control', action: 'next' })}><Icon name="next" size="1.125rem" /></button>
      </div>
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
        {/if}
      {/if}
    </section>
  {/if}

  {#if !guest}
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

    <section class="links">
      <a class="pbtn" href="/admin/" target="_blank" rel="noopener">Advanced settings</a>
      <button class="pbtn" onclick={unpair}>Unpair this phone</button>
    </section>
  {:else}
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
