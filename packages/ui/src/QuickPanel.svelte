<script lang="ts">
  // The shared Quick panel (§5.5): identical content and behaviour on the TV
  // (controller, right-side overlay) and the phone (full screen, touch).
  // Order: Brightness, Audio, Blue light, Input (+PiP), Picture. Footer: Sleep, Settings, Turn off TV.
  import type { AudioOutput, Corner, TvState } from '@tvos/shared';
  import type { AgentClient } from './client';
  import { focusable } from './focus';
  import Slider from './Slider.svelte';
  import Toggle from './Toggle.svelte';
  import Icon from './Icon.svelte';

  interface Props {
    s: TvState;
    client: AgentClient;
    size?: 'tv' | 'phone';
    onsettings?: () => void;
    /** Slightly hidden entry to Advanced Settings (a dim link in the footer). */
    onadvanced?: () => void;
  }

  let { s, client, size = 'tv', onsettings, onadvanced }: Props = $props();
  const tv = $derived(size === 'tv');

  let error = $state<string | null>(null);
  let errorTimer: ReturnType<typeof setTimeout> | undefined;
  let sleepOpen = $state(false);
  let now = $state(Date.now());

  $effect(() => {
    const t = setInterval(() => (now = Date.now()), 15_000);
    return () => clearInterval(t);
  });

  async function act(msg: Parameters<AgentClient['request']>[0]): Promise<void> {
    try {
      await client.request(msg);
    } catch (e) {
      error = (e as Error).message;
      clearTimeout(errorTimer);
      errorTimer = setTimeout(() => (error = null), 3500);
    }
  }

  /** Slider changes stream at most every ~70 ms; the agent and MDC queue coalesce further. */
  function streamer<T>(fn: (v: T) => void, every = 70): (v: T) => void {
    let last = 0;
    let trailing: ReturnType<typeof setTimeout> | undefined;
    let latest: T;
    return (v: T) => {
      latest = v;
      const wait = every - (Date.now() - last);
      clearTimeout(trailing);
      if (wait <= 0) {
        last = Date.now();
        fn(v);
      } else trailing = setTimeout(() => {
        last = Date.now();
        fn(latest);
      }, wait);
    };
  }

  const setBacklight = streamer((v: number) => act({ t: 'panel.backlight', value: v }));
  const setSpk = streamer((v: number) => act({ t: 'volume.set', output: 'speakerset', value: v }));
  const setTv = streamer((v: number) => act({ t: 'volume.set', output: 'tv', value: v }));
  const setWarmth = streamer((v: number) => act({ t: 'night.set', warmth: v }), 150);

  const game = $derived(s.panel.input === 'game');
  const activeOut = $derived<AudioOutput>(game ? s.audio.gameAudio : s.audio.output);
  const mediaPresets = $derived(s.picture.presets.filter((p) => !p.locked));
  const sleepLeft = $derived(s.sleep.active && s.sleep.endsAt ? Math.max(1, Math.round((s.sleep.endsAt - now) / 60_000)) : 0);
  const corners: { id: Corner; label: string }[] = [
    { id: 'tl', label: 'Top left' },
    { id: 'tr', label: 'Top right' },
    { id: 'bl', label: 'Bottom left' },
    { id: 'br', label: 'Bottom right' },
  ];

  function pickOutput(out: AudioOutput): void {
    if (game) act({ t: 'audio.gameOutput', output: out });
    else act({ t: 'audio.output', output: out });
  }
</script>

<div class="qp" class:tv class:phone={!tv}>
  <div class="head">
    <h2>Quick menu</h2>
    <span class="small">
      {#if !s.panel.online}
        <span class="warn">Panel offline{s.panel.fallback ? ' · software brightness' : ''}</span>
      {:else}
        {game ? 'Gaming PC · HDMI 2' : 'Media PC'}
      {/if}
    </span>
  </div>

  <section>
    <div class="label">Brightness</div>
    <div class="row">
      <Slider {tv} group="qp-bright" label="Brightness" value={s.panel.backlight} oninput={setBacklight} />
      <span class="val num">{s.panel.backlight}</span>
    </div>
  </section>

  <section>
    <div class="label">Audio{game ? ' · Gaming PC' : ''}</div>
    {#each [{ id: 'speakerset' as const, name: 'Speakerset', set: setSpk }, { id: 'tv' as const, name: 'TV speakers', set: setTv }] as o (o.id)}
      <div class="out" class:active={activeOut === o.id}>
        <button
          class="out-head"
          aria-pressed={activeOut === o.id}
          tabindex={tv ? -1 : 0}
          use:focusable={{ enabled: tv, group: 'qp-audio-' + o.id, onSelect: () => pickOutput(o.id) }}
          onclick={() => pickOutput(o.id)}
        >
          <span>{o.name}</span>
          <span class="tag">{activeOut === o.id ? 'Active' : 'Use'}</span>
        </button>
        <div class="row">
          <Slider {tv} group={'qp-audio-' + o.id} label={o.name + ' volume'} value={s.audio.volumes[o.id]} oninput={o.set} />
          <span class="val num small">{s.audio.muted[o.id] ? 'Muted' : s.audio.volumes[o.id]}</span>
        </div>
      </div>
    {/each}
    {#if game}
      <div class="note">Game audio → {s.audio.gameAudio === 'tv' ? 'TV speakers' : 'Speakerset'} (tap a row to switch)</div>
    {/if}
  </section>

  <section>
    <div class="row between">
      <div class="label">Blue light</div>
      <Toggle {tv} group="qp-night" label="Blue light filter" color="var(--night)" on={s.night.active} onclick={() => act({ t: 'night.toggle' })} />
    </div>
    <div class="row" class:dim={!s.night.active}>
      <Slider {tv} group="qp-night" label="Warmth" color="var(--night)" value={s.night.warmth} oninput={setWarmth} />
      <span class="val warm small">{s.night.warmthLabel}</span>
    </div>
    <div class="note">{s.night.note}</div>
  </section>

  <section>
    <div class="label">Input</div>
    <div class="grid2">
      <button
        class="choice"
        class:sel={!game}
        aria-pressed={!game}
        tabindex={tv ? -1 : 0}
        use:focusable={{ enabled: tv, group: 'qp-input', onSelect: () => act({ t: 'input.set', source: 'media' }) }}
        onclick={() => act({ t: 'input.set', source: 'media' })}>Media PC</button
      >
      <button
        class="choice"
        class:sel={game}
        aria-pressed={game}
        tabindex={tv ? -1 : 0}
        use:focusable={{ enabled: tv, group: 'qp-input', onSelect: () => act({ t: 'input.set', source: 'game' }) }}
        onclick={() => act({ t: 'input.set', source: 'game' })}>Gaming · HDMI 2</button
      >
    </div>
    {#if game}
      <div class="note accent">Game preset active · low latency always on</div>
    {/if}
    <div class="row between pip">
      <span class="item">Picture-in-picture</span>
      <Toggle {tv} group="qp-pip" label="Picture-in-picture" on={s.panel.pip.on} onclick={() => act({ t: 'pip.set', on: !s.panel.pip.on })} />
    </div>
    {#if s.panel.pip.on}
      <div class="row corners">
        <span class="note grow">{game ? 'Media PC' : 'HDMI 2'} in corner</span>
        {#each corners as c (c.id)}
          <button
            class="corner"
            class:sel={s.panel.pip.corner === c.id}
            aria-label={c.label}
            aria-pressed={s.panel.pip.corner === c.id}
            tabindex={tv ? -1 : 0}
            use:focusable={{ enabled: tv, group: 'qp-pip-corner', onSelect: () => act({ t: 'pip.set', corner: c.id }) }}
            onclick={() => act({ t: 'pip.set', corner: c.id })}
          >
            <span class="mini {c.id}"></span>
          </button>
        {/each}
      </div>
    {/if}
  </section>

  <section>
    <div class="label">Picture</div>
    {#if game}
      <div class="locked">
        <span>Game</span><span class="small">Locked to HDMI 2</span>
      </div>
    {:else}
      <div class="grid4">
        {#each mediaPresets as p (p.id)}
          <button
            class="choice"
            class:sel={s.picture.preset === p.id}
            aria-pressed={s.picture.preset === p.id}
            tabindex={tv ? -1 : 0}
            use:focusable={{ enabled: tv, group: 'qp-picture', onSelect: () => act({ t: 'preset.apply', presetId: p.id }) }}
            onclick={() => act({ t: 'preset.apply', presetId: p.id })}>{p.name}</button
          >
        {/each}
      </div>
    {/if}
  </section>

  {#if error}
    <div class="error" role="status">{error}</div>
  {/if}

  <footer>
    {#if sleepOpen}
      <div class="sleep">
        {#each [15, 30, 45, 60, 90] as m (m)}
          <button
            class="ghost"
            tabindex={tv ? -1 : 0}
            use:focusable={{ enabled: tv, group: 'qp-sleep', onSelect: () => { act({ t: 'sleep.start', minutes: m }); sleepOpen = false; }, onBack: () => { sleepOpen = false; return true; } }}
            onclick={() => {
              act({ t: 'sleep.start', minutes: m });
              sleepOpen = false;
            }}>{m}</button
          >
        {/each}
        <button
          class="ghost"
          tabindex={tv ? -1 : 0}
          use:focusable={{ enabled: tv, group: 'qp-sleep', onSelect: () => (sleepOpen = false) }}
          onclick={() => (sleepOpen = false)}><Icon name="close" size="1em" /></button
        >
      </div>
    {:else}
      {#if s.sleep.active}
        <button
          class="ghost on"
          tabindex={tv ? -1 : 0}
          use:focusable={{ enabled: tv, group: 'qp-footer', onSelect: () => act({ t: 'sleep.cancel' }) }}
          onclick={() => act({ t: 'sleep.cancel' })}><Icon name="moon" size="1em" stroke={2} />Sleep in {sleepLeft} min · Cancel</button
        >
      {:else}
        <button
          class="ghost"
          aria-label="Sleep timer"
          tabindex={tv ? -1 : 0}
          use:focusable={{ enabled: tv, group: 'qp-footer', onSelect: () => (sleepOpen = true) }}
          onclick={() => (sleepOpen = true)}><Icon name="moon" size="1em" stroke={2} />Sleep</button
        >
      {/if}
      {#if onsettings}
        <button class="ghost" tabindex={tv ? -1 : 0} use:focusable={{ enabled: tv, group: 'qp-footer', onSelect: onsettings }} onclick={onsettings}>Settings</button>
      {/if}
      {#if onadvanced}
        <button class="ghost faint" tabindex={tv ? -1 : 0} use:focusable={{ enabled: tv, group: 'qp-footer', onSelect: onadvanced }} onclick={onadvanced}>Advanced</button>
      {/if}
      <button
        class="off"
        tabindex={tv ? -1 : 0}
        use:focusable={{ enabled: tv, group: 'qp-footer', onSelect: () => act({ t: 'power', on: s.panel.power === 'off' }) }}
        onclick={() => act({ t: 'power', on: s.panel.power === 'off' })}>{s.panel.power === 'off' ? 'Turn on TV' : 'Turn off TV'}</button
      >
    {/if}
  </footer>
</div>

<style>
  .qp {
    --title: 1.75rem;
    --item: 1.125rem;
    --head: 0.75rem;
    --ctrl: 3.25rem;
    --small: 0.875rem;
    --gap: 1.625rem;
    width: 100%;
    display: flex;
    flex-direction: column;
    gap: var(--gap);
    color: var(--text);
    font-family: var(--font);
  }
  .qp.tv {
    height: 100%;
    padding: 2.25rem 2.5rem 1.75rem;
    background: var(--surface);
    border: 1px solid var(--line);
    overflow: hidden;
  }
  .qp.phone {
    --title: 1.375rem;
    --item: 0.9375rem;
    --head: 0.6875rem;
    --ctrl: 2.875rem;
    --small: 0.75rem;
    padding: 0.25rem 1.25rem 1.5rem;
  }
  .head {
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    gap: 1rem;
  }
  h2 {
    margin: 0;
    font-size: var(--title);
    font-weight: 600;
    letter-spacing: -0.02em;
  }
  .small {
    font-size: var(--small);
    color: var(--text-3);
  }
  .warn {
    color: var(--night-2);
  }
  section {
    display: flex;
    flex-direction: column;
    gap: 0.625rem;
  }
  .label {
    font-size: var(--head);
    font-weight: 600;
    letter-spacing: 0.2em;
    text-transform: uppercase;
    color: rgba(236, 238, 242, 0.58);
  }
  .row {
    display: flex;
    align-items: center;
    gap: 1rem;
    transition: opacity var(--t-med) var(--ease);
  }
  .row.between {
    justify-content: space-between;
  }
  .row.dim {
    opacity: 0.4;
  }
  .val {
    min-width: 2.75rem;
    text-align: right;
    font-size: var(--item);
    font-weight: 600;
  }
  .val.small {
    font-size: var(--small);
    min-width: 4.4em;
  }
  .val.warm {
    color: var(--night-2);
  }
  .out {
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
    padding: 0.75rem 1rem;
    border-radius: var(--r-2);
    border: 1px solid rgba(236, 238, 242, 0.14);
    transition: border-color var(--t-med) var(--ease);
  }
  .phone .out {
    padding: 0.75rem 0.875rem;
  }
  .out.active {
    border-color: var(--accent);
  }
  .out-head {
    all: unset;
    cursor: pointer;
    display: flex;
    justify-content: space-between;
    align-items: center;
    font-size: var(--item);
    font-weight: 600;
    border-radius: var(--r-1);
  }
  .tag {
    font-size: var(--small);
    font-weight: 500;
    color: rgba(236, 238, 242, 0.55);
  }
  .out.active .tag {
    color: var(--accent);
  }
  .note {
    font-size: var(--small);
    color: var(--text-3);
    line-height: 1.4;
  }
  .note.accent {
    color: var(--accent);
  }
  .note.grow {
    margin-right: auto;
  }
  .item {
    font-size: var(--item);
    font-weight: 500;
  }
  .pip {
    margin-top: 0.25rem;
  }
  .grid2,
  .grid4 {
    display: grid;
    gap: 0.5rem;
  }
  .grid2 {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .grid4 {
    grid-template-columns: repeat(4, minmax(0, 1fr));
  }
  .choice {
    height: var(--ctrl);
    padding: 0 0.5rem;
    border-radius: var(--r-2);
    border: 1px solid rgba(236, 238, 242, 0.18);
    background: transparent;
    color: var(--text);
    font-size: var(--item);
    font-weight: 600;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    transition:
      background var(--t-fast) var(--ease),
      color var(--t-fast) var(--ease),
      border-color var(--t-fast) var(--ease);
  }
  .choice.sel {
    border-color: var(--accent);
    background: var(--accent);
    color: var(--accent-fg);
  }
  .phone .grid4 .choice {
    padding: 0 0.125rem;
    font-size: 0.875rem;
    letter-spacing: -0.01em;
  }
  .corners {
    gap: 0.5rem;
  }
  .corner {
    position: relative;
    width: 2.5rem;
    height: 1.875rem;
    padding: 0;
    border-radius: var(--r-1);
    border: 1px solid rgba(236, 238, 242, 0.3);
    background: transparent;
  }
  .mini {
    position: absolute;
    width: 0.875rem;
    height: 0.5625rem;
    background: rgba(236, 238, 242, 0.35);
  }
  .corner.sel .mini {
    background: var(--accent);
  }
  .mini.tl {
    top: 3px;
    left: 3px;
  }
  .mini.tr {
    top: 3px;
    right: 3px;
  }
  .mini.bl {
    bottom: 3px;
    left: 3px;
  }
  .mini.br {
    bottom: 3px;
    right: 3px;
  }
  .locked {
    display: flex;
    justify-content: space-between;
    align-items: center;
    height: var(--ctrl);
    padding: 0 1rem;
    border-radius: var(--r-2);
    background: var(--accent);
    color: var(--accent-fg);
    font-size: var(--item);
    font-weight: 600;
  }
  .locked .small {
    color: inherit;
    opacity: 0.8;
    font-weight: 500;
  }
  .error {
    font-size: var(--small);
    color: var(--danger);
  }
  footer {
    margin-top: auto;
    display: flex;
    gap: 0.25rem;
    align-items: center;
    border-top: 1px solid rgba(236, 238, 242, 0.1);
    padding-top: 0.875rem;
  }
  .phone footer {
    margin-top: 0.5rem;
  }
  .ghost {
    height: 2.5rem;
    padding: 0 0.625rem;
    border: 0;
    border-radius: var(--r-2);
    background: transparent;
    color: rgba(236, 238, 242, 0.55);
    font-size: var(--small);
    font-weight: 500;
    display: inline-flex;
    align-items: center;
    gap: 0.375rem;
  }
  .ghost.on {
    color: var(--night-2);
  }
  .ghost.faint {
    color: rgba(236, 238, 242, 0.32);
  }
  .ghost.faint:global(.focused) {
    color: var(--text-2);
  }
  .sleep {
    display: flex;
    gap: 0.25rem;
    align-items: center;
    flex-wrap: wrap;
  }
  .sleep .ghost {
    min-width: 2.75rem;
    justify-content: center;
    border: 1px solid rgba(236, 238, 242, 0.14);
    color: var(--text-2);
  }
  .off {
    margin-left: auto;
    height: 2.5rem;
    padding: 0 1.125rem;
    border-radius: var(--r-2);
    border: 1px solid rgba(236, 238, 242, 0.28);
    background: transparent;
    color: var(--white);
    font-size: var(--small);
    font-weight: 600;
  }
</style>
