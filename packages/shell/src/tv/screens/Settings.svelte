<script lang="ts">
  // TV settings: the few things worth doing with a controller. Everything dense
  // lives in Advanced Settings (mouse + keyboard).
  import { onMount } from 'svelte';
  import type { PipSize, TvState } from '@tvos/shared';
  import { AccentPicker, focusable, type AgentClient } from '@tvos/ui';
  import { bridge, openAdmin } from '../lib/bridge';

  interface Props {
    s: TvState;
    client: AgentClient;
    onpair: (kind: 'owner' | 'guest') => void;
    notify: (t: string) => void;
  }

  let { s, client, onpair, notify }: Props = $props();
  let testing = $state(false);
  let accentTimer: ReturnType<typeof setTimeout> | undefined;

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
      notify((e as Error).message);
    }
  }

  async function test(): Promise<void> {
    testing = true;
    try {
      const r = await client.api<{ ok: boolean; message: string }>('/api/mdc/test', { method: 'POST' });
      notify(r.message);
    } catch (e) {
      notify((e as Error).message);
    } finally {
      testing = false;
    }
  }

  const pipSizes: PipSize[] = ['small', 'medium', 'large'];

  /** 0 = off. The saved minutes show as an extra choice when they aren't one of these. */
  const IDLE_OPTIONS = $derived([...new Set([0, 5, 10, 15, 30, 60, s.decor.idle.minutes])].sort((a, b) => a - b));

  async function setIdle(minutes: number): Promise<void> {
    try {
      await client.request(minutes === 0 ? { t: 'decor.idle', enabled: false } : { t: 'decor.idle', enabled: true, minutes });
    } catch (e) {
      notify((e as Error).message);
    }
  }

  onMount(() => () => clearTimeout(accentTimer));
</script>

<div class="settings scroller">
  <div class="eyebrow">Settings</div>
  <h1>{s.system.name}</h1>

  <div class="rows">
    <div class="row">
      <div class="k">Phone remote</div>
      <div class="v">
        <button class="tv-btn primary" use:focusable={{ group: 'set-pair', autofocus: true, onSelect: () => onpair('owner') }}>Pair a phone</button>
        <button class="tv-btn" use:focusable={{ group: 'set-pair', onSelect: () => onpair('guest') }}>Guest remote</button>
      </div>
    </div>

    <div class="row tall">
      <div class="k">Accent colour</div>
      <div class="v picker"><AccentPicker tv value={s.ui.accent} onpick={pickAccent} /></div>
    </div>

    <div class="row">
      <div class="k">Decor when idle</div>
      <div class="v col">
        <div class="seg">
          {#each IDLE_OPTIONS as o (o)}
            {@const on = o === 0 ? !s.decor.idle.enabled : s.decor.idle.enabled && s.decor.idle.minutes === o}
            <button class="tv-btn" class:primary={on} use:focusable={{ group: 'set-idle', onSelect: () => setIdle(o) }} onclick={() => setIdle(o)}>{o === 0 ? 'Off' : `${o} min`}</button>
          {/each}
        </div>
        <p class="note">
          {s.decor.idle.enabled
            ? `On the Home tab, decor fades in after ${s.decor.idle.minutes} minutes without input. Not on other tabs, Now Playing or in apps.`
            : 'Decor only starts when you start it.'}
        </p>
      </div>
    </div>

    <div class="row">
      <div class="k">PC when TV is off</div>
      <div class="v col">
        <div class="seg">
          {#each [{ id: 'always', name: 'Always on' }, { id: 'sleep', name: 'Sleep' }] as o (o.id)}
            <button
              class="tv-btn"
              class:primary={s.system.pcWhenTvOff === o.id}
              use:focusable={{ group: 'set-power', onSelect: () => setPcPower(o.id as 'always' | 'sleep') }}>{o.name}</button
            >
          {/each}
        </div>
        <p class="note">
          {#if s.system.pcWhenTvOff === 'sleep'}
            The phone remote is served by this PC: while it sleeps, “TV on” from the phone needs Wake-on-LAN. The panel's own remote always works.
          {:else}
            Instant TV-on. The panel switches its screen off; the PC stays awake.
          {/if}
          {#if s.system.measuredWakeSec}Measured wake time: {s.system.measuredWakeSec} s.{/if}
        </p>
      </div>
    </div>

    <div class="row">
      <div class="k">Picture-in-picture size</div>
      <div class="v">
        {#each pipSizes as size (size)}
          <button
            class="tv-btn"
            class:primary={s.panel.pip.size === size}
            use:focusable={{ group: 'set-pip', onSelect: () => client.request({ t: 'pip.set', size }).catch((e) => notify(e.message)) }}>{size[0].toUpperCase() + size.slice(1)}</button
          >
        {/each}
      </div>
    </div>

    <div class="row">
      <div class="k">Display link</div>
      <div class="v col">
        <p class="status">
          {#if s.panel.online}
            <span class="ok">Connected</span> · {s.panel.mock ? 'Mock panel (no hardware)' : (s.panel.info.model ?? 'Samsung panel')}{s.panel.info.firmware ? ` · ${s.panel.info.firmware}` : ''}
          {:else}
            <span class="bad">Panel offline</span>{s.panel.fallback ? ' · software brightness active' : ''}
          {/if}
          {#if s.panel.info.networkStandby === false}<br /><span class="bad">Network Standby is off: turning the TV on remotely won't work.</span>{/if}
        </p>
        <div><button class="tv-btn" disabled={testing} use:focusable={{ group: 'set-mdc', onSelect: test }}>{testing ? 'Testing…' : 'Test connection'}</button></div>
      </div>
    </div>

    <div class="row">
      <div class="k">More</div>
      <div class="v">
        <button class="tv-btn" use:focusable={{ group: 'set-more', onSelect: openAdmin }}>Advanced settings</button>
        <button class="tv-btn" use:focusable={{ group: 'set-more', onSelect: () => (bridge ? bridge.reload() : location.reload()) }}>Reload TV</button>
      </div>
    </div>

    <div class="row">
      <div class="k">About</div>
      <div class="v col">
        <p class="note">
          TV OS {s.system.version}{s.system.dev ? ' · development mode' : ''}<br />
          Phone: {s.system.urls.lan ?? 'no LAN address'}{s.system.urls.tailscale ? ` · ${s.system.urls.tailscale}` : ''}
        </p>
      </div>
    </div>
  </div>
</div>

<style>
  .settings {
    position: absolute;
    inset: 0;
    padding: 3.5rem 5rem 4rem;
  }
  h1 {
    margin: 0.75rem 0 2.5rem;
    font-size: 4.5rem;
    font-weight: 600;
    letter-spacing: -0.04em;
  }
  .rows {
    border-top: 1px solid var(--line);
    max-width: 90rem;
  }
  .row {
    display: grid;
    grid-template-columns: 22rem 1fr;
    gap: 2rem;
    padding: 1.5rem 0;
    border-bottom: 1px solid var(--line);
    align-items: center;
  }
  .row.tall {
    align-items: start;
  }
  .k {
    font-size: 0.875rem;
    font-weight: 600;
    letter-spacing: 0.2em;
    text-transform: uppercase;
    color: var(--text-3);
  }
  .v {
    display: flex;
    gap: 0.875rem;
    align-items: center;
    flex-wrap: wrap;
  }
  .v.col {
    flex-direction: column;
    align-items: flex-start;
  }
  .picker {
    max-width: 44rem;
    display: block;
  }
  .seg {
    display: flex;
    gap: 0.875rem;
  }
  .note,
  .status {
    margin: 0;
    font-size: 1.125rem;
    line-height: 1.5;
    color: var(--text-3);
    max-width: 56rem;
  }
  .status {
    color: var(--text-2);
  }
  .ok {
    color: var(--ok);
  }
  .bad {
    color: var(--night-2);
  }
</style>
