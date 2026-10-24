<script lang="ts">
  // Remote (default screen): TV on/off, a large D-pad + OK, Back/Home/Quick, a volume
  // row for the active output, media keys, and a Now Playing strip.
  import type { RemoteKey, TvState } from '@tvos/shared';
  import { Icon, type AgentClient } from '@tvos/ui';
  import { buzz, repeatPress } from '../lib/press';

  interface Props {
    s: TvState;
    client: AgentClient;
    guest: boolean;
  }

  let { s, client, guest }: Props = $props();
  let powerBusy = $state(false);
  let error = $state<string | null>(null);

  const key = (k: RemoteKey) => () => client.send({ t: 'remote.key', key: k });
  const target = $derived(s.panel.input === 'game' ? s.audio.gameAudio : s.audio.output);
  const vol = $derived(s.audio.volumes[target]);
  // Only what the panel reports counts as on: "unknown" (not answering) offers Turn on.
  const tvOn = $derived(s.panel.power === 'on');
  // The strip shows (and its button controls) what is playing; a paused video yields to playing music.
  const spotifyStrip = $derived(
    s.nowPlaying.title ? { title: s.nowPlaying.title, artist: s.nowPlaying.artist, playing: s.nowPlaying.playing, art: s.nowPlaying.artUrl, target: 'spotify' as const } : null,
  );
  const playerStrip = $derived(
    s.player.active
      ? { title: s.player.title || 'Video', artist: s.player.artist || (s.player.source === 'youtube' ? 'YouTube' : 'Video player'), playing: !s.player.paused, art: s.player.artUrl, target: 'player' as const }
      : null,
  );
  const np = $derived(playerStrip && (playerStrip.playing || !spotifyStrip?.playing) ? playerStrip : (spotifyStrip ?? playerStrip));

  async function power(): Promise<void> {
    buzz(15);
    powerBusy = true;
    error = null;
    try {
      await client.request({ t: 'power', on: !tvOn }, 30_000);
    } catch (e) {
      error = (e as Error).message;
    } finally {
      powerBusy = false;
    }
  }
</script>

<div class="screen">
  {#if !guest}
    <button class="power" class:on={tvOn} disabled={powerBusy} onclick={power}>
      <Icon name="power" size="1.375rem" stroke={2} />
      <span>{powerBusy ? (tvOn ? 'Turning off…' : 'Turning on…') : tvOn ? 'Turn off TV' : 'Turn on TV'}</span>
    </button>
    {#if error}<p class="err">{error}</p>{/if}
  {/if}

  {#if np}
    <div class="np">
      {#if np.art}<img src={np.art} alt="" />{/if}
      <div class="t">
        <strong>{np.title}</strong>
        <span>{np.artist}</span>
      </div>
      <button class="ic" aria-label={np.playing ? 'Pause' : 'Play'} onclick={() => { buzz(); client.send({ t: 'media.control', action: 'playpause', target: np.target }); }}>
        <Icon name={np.playing ? 'pause' : 'play'} size="1.25rem" stroke={2} />
      </button>
    </div>
  {/if}

  <!-- Position classes are "at-…": repeatPress toggles a "down" class for the pressed look,
       so a position class named "down" would be removed on release and the button would jump. -->
  <div class="dpad">
    <button class="d at-up" aria-label="Up" use:repeatPress={{ fire: key('up') }}><Icon name="up" size="1.75rem" stroke={2} /></button>
    <button class="d at-left" aria-label="Left" use:repeatPress={{ fire: key('left') }}><Icon name="left" size="1.75rem" stroke={2} /></button>
    <button class="d ok" aria-label="OK" use:repeatPress={{ fire: key('ok'), repeat: false }}>OK</button>
    <button class="d at-right" aria-label="Right" use:repeatPress={{ fire: key('right') }}><Icon name="right" size="1.75rem" stroke={2} /></button>
    <button class="d at-down" aria-label="Down" use:repeatPress={{ fire: key('down') }}><Icon name="down" size="1.75rem" stroke={2} /></button>
  </div>

  <div class="row3">
    <button class="k" use:repeatPress={{ fire: key('back'), repeat: false }}><Icon name="back" size="1.25rem" stroke={1.8} /><span>Back</span></button>
    <button class="k" use:repeatPress={{ fire: key('home'), repeat: false }}><Icon name="home" size="1.25rem" stroke={1.8} /><span>Home</span></button>
    {#if !guest}
      <button class="k" use:repeatPress={{ fire: key('quick'), repeat: false }}><Icon name="quick" size="1.25rem" stroke={1.8} /><span>Quick</span></button>
    {:else}
      <button class="k" use:repeatPress={{ fire: key('menu'), repeat: false }}><Icon name="more" size="1.25rem" stroke={1.8} /><span>Menu</span></button>
    {/if}
  </div>

  <div class="volume" aria-label="Volume">
    <button class="v" aria-label="Volume down" use:repeatPress={{ fire: key('voldown') }}><span class="minus"></span></button>
    <div class="vinfo">
      <span class="num">{s.audio.muted[target] ? '—' : vol}</span>
      <small>{target === 'tv' ? 'TV' : 'Speakers'}</small>
    </div>
    <button class="v" aria-label="Volume up" use:repeatPress={{ fire: key('volup') }}><Icon name="add" size="1.25rem" stroke={2} /></button>
    <button class="v mute" class:on={s.audio.muted[target]} aria-label="Mute" use:repeatPress={{ fire: key('mute'), repeat: false }}><Icon name="mute" size="1.125rem" stroke={1.8} /></button>
  </div>

  <div class="row3 media">
    <button class="k" aria-label="Previous" use:repeatPress={{ fire: key('prev'), repeat: false }}><Icon name="prev" size="1.25rem" stroke={1.8} /></button>
    <button class="k" aria-label="Play or pause" use:repeatPress={{ fire: key('playpause'), repeat: false }}><Icon name="playpause" size="1.25rem" stroke={1.8} /></button>
    <button class="k" aria-label="Next" use:repeatPress={{ fire: key('next'), repeat: false }}><Icon name="next" size="1.25rem" stroke={1.8} /></button>
  </div>
</div>

<style>
  .power {
    height: 3.5rem;
    border-radius: var(--r-3);
    border: 1px solid var(--line-strong);
    background: transparent;
    color: var(--text);
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 0.625rem;
    font-size: 1rem;
    font-weight: 600;
  }
  .power.on {
    border-color: var(--accent);
  }
  .power:not(.on) {
    background: var(--accent);
    border-color: var(--accent);
    color: var(--accent-fg);
  }
  .err {
    margin: -0.5rem 0 0;
    font-size: 0.8125rem;
    color: var(--night-2);
  }
  .np {
    display: flex;
    align-items: center;
    gap: 0.75rem;
    padding: 0.5rem;
    border: 1px solid var(--line);
    border-radius: var(--r-3);
    background: var(--surface);
  }
  .np img {
    width: 2.75rem;
    height: 2.75rem;
    border-radius: var(--r-1);
    object-fit: cover;
  }
  .np .t {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
  }
  .np strong,
  .np span {
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .np strong {
    font-size: 0.9375rem;
  }
  .np span {
    font-size: 0.8125rem;
    color: var(--text-3);
  }
  .ic {
    width: 2.75rem;
    height: 2.75rem;
    border-radius: var(--r-2);
    border: 1px solid var(--line-strong);
    background: transparent;
    color: var(--text);
    display: flex;
    align-items: center;
    justify-content: center;
  }
  .dpad {
    width: 100%;
    aspect-ratio: 1;
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    grid-template-rows: repeat(3, 1fr);
    gap: 0.5rem;
  }
  .d {
    border: 1px solid var(--line-strong);
    border-radius: var(--r-4);
    background: var(--surface);
    color: var(--text);
    display: flex;
    align-items: center;
    justify-content: center;
    touch-action: none;
    transition: background 80ms;
  }
  .d.at-up {
    grid-area: 1 / 2;
  }
  .d.at-left {
    grid-area: 2 / 1;
  }
  .d.ok {
    grid-area: 2 / 2;
    background: var(--accent);
    border-color: var(--accent);
    color: var(--accent-fg);
    font-weight: 700;
    font-size: 1.25rem;
    letter-spacing: 0.04em;
  }
  .d.at-right {
    grid-area: 2 / 3;
  }
  .d.at-down {
    grid-area: 3 / 2;
  }
  .d:global(.down),
  .v:global(.down),
  .k:global(.down) {
    background: var(--surface-2);
    border-color: var(--line-focus);
  }
  .d.ok:global(.down) {
    background: var(--accent);
    filter: brightness(0.88);
  }
  .volume {
    display: grid;
    grid-template-columns: 1fr 1.2fr 1fr 3.25rem;
    gap: 0.5rem;
  }
  .v {
    height: 3.25rem;
    border: 1px solid var(--line-strong);
    border-radius: var(--r-4);
    background: var(--surface);
    color: var(--text);
    display: flex;
    align-items: center;
    justify-content: center;
    touch-action: none;
  }
  .v.mute.on {
    color: var(--night);
    border-color: var(--night);
  }
  .minus {
    width: 1.1rem;
    height: 2px;
    background: currentColor;
    border-radius: 1px;
  }
  .vinfo {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
  }
  .vinfo span {
    font-size: 1.125rem;
    font-weight: 600;
  }
  .vinfo small {
    font-size: 0.625rem;
    letter-spacing: 0.12em;
    text-transform: uppercase;
    color: var(--text-3);
  }
  .row3 {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 0.5rem;
  }
  .k {
    height: 3.25rem;
    border: 1px solid var(--line-strong);
    border-radius: var(--r-3);
    background: transparent;
    color: var(--text);
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 0.5rem;
    font-size: 0.875rem;
    font-weight: 600;
    touch-action: none;
  }
  .media .k {
    background: var(--surface);
  }
</style>
