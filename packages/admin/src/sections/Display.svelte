<script lang="ts">
  // Display link (§5.7): MDC connection, input mapping, diagnostics.
  import type { TvState } from '@tvos/shared';
  import { admin } from '../lib/ctx';

  let { config = $bindable(), s }: { config: any; s: TvState } = $props();
  const { client, toast } = admin();

  const INPUTS = [
    { code: 0x21, name: 'HDMI 1' },
    { code: 0x23, name: 'HDMI 2' },
    { code: 0x31, name: 'HDMI 3' },
    { code: 0x33, name: 'HDMI 4' },
    { code: 0x25, name: 'DisplayPort 1' },
    { code: 0x26, name: 'DisplayPort 2' },
    { code: 0x18, name: 'DVI' },
    { code: 0x14, name: 'PC (VGA)' },
  ];

  let testResult = $state<{ ok: boolean; message: string } | null>(null);
  let rawCmd = $state('0x00');
  let rawData = $state('');
  let rawOut = $state('');

  async function test(): Promise<void> {
    testResult = await client.api('/api/mdc/test', { method: 'POST' });
  }

  async function raw(): Promise<void> {
    try {
      const cmd = Number(rawCmd);
      const data = rawData.trim() ? rawData.trim().split(/[\s,]+/).map((x) => Number(x)) : [];
      const r = await client.api<{ ok: boolean; values?: number[]; error?: string }>('/api/mdc/raw', { method: 'POST', json: { cmd, data } });
      rawOut = r.ok ? `ACK ${r.values?.map((v) => '0x' + v.toString(16).padStart(2, '0')).join(' ')}` : `Error: ${r.error}`;
    } catch (e) {
      toast((e as Error).message, 'err');
    }
  }
</script>

<div class="section">
  <h1>Display link</h1>

  <div class="panel">
    <div class="panel-head">
      <h2>Samsung MDC</h2>
      <span class="pill" class:ok={s.panel.online} class:warn={!s.panel.online}>{s.panel.online ? (s.panel.mock ? 'mock panel' : 'connected') : 'offline'}</span>
    </div>
    <div class="form">
      <label for="d-mode">Mode</label>
      <select id="d-mode" class="w-m" bind:value={config.mdc.mode}>
        <option value="panel">Real panel</option>
        <option value="mock">Built-in mock panel (development)</option>
      </select>
      <label for="d-host">Panel IP</label>
      <div class="row">
        <input id="d-host" class="w-m mono" bind:value={config.mdc.host} disabled={config.mdc.mode === 'mock'} />
        <span class="muted">port</span>
        <input type="number" class="w-s" bind:value={config.mdc.port} disabled={config.mdc.mode === 'mock'} aria-label="Port" />
        <span class="muted">display ID</span>
        <input type="number" min="0" max="254" class="w-s" bind:value={config.mdc.displayId} aria-label="Display ID" />
      </div>
      <p class="hint">Direct cable PC ↔ panel: PC NIC 10.0.0.1/24, panel 10.0.0.2/24, no gateway on that interface. MDC is TCP 1515.</p>
      <span class="k">Secured protocol</span>
      <div class="row">
        <label class="row"><input type="checkbox" bind:checked={config.mdc.tls} /> TLS + PIN (newer firmwares)</label>
        {#if config.mdc.tls}<input class="w-s mono" bind:value={config.mdc.pin} placeholder="PIN" aria-label="PIN" />{/if}
      </div>
      <label for="d-media">Media PC input</label>
      <select id="d-media" class="w-m" bind:value={config.mdc.inputs.media}>
        {#each INPUTS as i (i.code)}<option value={i.code}>{i.name}</option>{/each}
      </select>
      <p class="hint">The OptiPlex reaches the panel through an active DP→HDMI adapter, so the panel sees it on an HDMI input.</p>
      <label for="d-game">Gaming PC input</label>
      <select id="d-game" class="w-m" bind:value={config.mdc.inputs.game}>
        {#each INPUTS as i (i.code)}<option value={i.code}>{i.name}</option>{/each}
      </select>
      <span class="k">Auto source switching</span>
      <label class="row"><input type="checkbox" bind:checked={config.mdc.forceAutoSourceOff} /> Keep the panel's auto source switching off (the app controls the input)</label>
      <span class="k">Game mode trick</span>
      <label class="row"><input type="checkbox" bind:checked={config.mdc.gameEditName} /> Name the gaming input “Game” over MDC (enables game mode on some Samsung firmwares; verify)</label>
      <label for="d-poll">Status poll</label>
      <div class="row"><input id="d-poll" type="number" min="3" max="120" class="w-s" bind:value={config.mdc.pollSec} /> <span class="muted">seconds</span></div>
    </div>
    <div class="row">
      <button class="abtn" onclick={test}>Test connection</button>
      {#if testResult}<span class="pill" class:ok={testResult.ok} class:err={!testResult.ok}>{testResult.message}</span>{/if}
    </div>
  </div>

  <div class="panel">
    <h2>Panel</h2>
    <div class="form">
      <span class="k">Model</span><span>{s.panel.info.model ?? '—'}</span>
      <span class="k">Serial</span><span class="mono">{s.panel.info.serial ?? '—'}</span>
      <span class="k">Firmware</span><span class="mono">{s.panel.info.firmware ?? '—'}</span>
      <span class="k">Power</span><span>{s.panel.power}</span>
      <span class="k">Input</span><span>{s.panel.input === 'game' ? 'Gaming PC' : 'Media PC'} <span class="muted mono">(0x{(s.panel.inputRaw ?? 0).toString(16)})</span></span>
      <span class="k">Backlight</span><span>{s.panel.backlight}</span>
      <span class="k">Colour tone</span><span>{s.panel.colorTone}{s.panel.colorTemp ? ` · ${s.panel.colorTemp * 100} K` : ''}</span>
      <span class="k">Network Standby</span>
      <span>
        {#if s.panel.info.networkStandby === null}—{:else if s.panel.info.networkStandby}<span class="pill ok">on</span>{:else}<span class="pill err">off</span> MDC power-on won't work while it is off{/if}
      </span>
      <span class="k">Fallback</span><span>{s.panel.fallback ? 'Windows gamma ramp active' : 'not active'}</span>
    </div>
  </div>

  <div class="panel">
    <h2>Raw MDC command</h2>
    <p class="hint">For verifying commands on the PH55. Empty data = GET. Values in decimal or 0x hex, separated by spaces.</p>
    <div class="row">
      <input class="w-s mono" bind:value={rawCmd} aria-label="Command" />
      <input class="w-m mono" bind:value={rawData} placeholder="data bytes" aria-label="Data" />
      <button class="abtn" onclick={raw}>Send</button>
      <span class="mono">{rawOut}</span>
    </div>
  </div>
</div>
