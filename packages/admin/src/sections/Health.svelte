<script lang="ts">
  // Health & alerts (§5.17). Alerts never pop up on the TV; push delivery comes later.
  import type { TvState } from '@tvos/shared';
  import { admin, fmtTime } from '../lib/ctx';

  let { s, dataDir }: { s: TvState; dataDir: string } = $props();
  const { client, toast } = admin();

  let capture = $state<string | null>(null);
  let capturing = $state(false);

  async function captureTv(): Promise<void> {
    capturing = true;
    try {
      capture = (await client.api<{ url: string }>('/api/tv/capture', { method: 'POST' })).url;
    } catch (e) {
      toast((e as Error).message, 'err');
    } finally {
      capturing = false;
    }
  }

  async function reloadTv(): Promise<void> {
    try {
      await client.api('/api/tv/reload', { method: 'POST' });
      toast('TV screen reloading');
    } catch (e) {
      toast((e as Error).message, 'err');
    }
  }

  async function clearResolved(): Promise<void> {
    await client.api('/api/alerts/clear', { method: 'POST' });
  }

  async function restartPc(): Promise<void> {
    if (!confirm('Restart the PC in 15 seconds?')) return;
    await client.api('/api/system/restart', { method: 'POST' });
    toast('Restarting in 15 s (cancel below)');
  }
</script>

<div class="section">
  <h1>Health & alerts</h1>

  <div class="panel">
    <h2>Status</h2>
    <div class="form">
      <span class="k">Panel link</span>
      <span><span class="pill" class:ok={s.panel.online} class:err={!s.panel.online}>{s.panel.online ? 'online' : 'offline'}</span>{s.panel.mock ? ' mock panel' : ''}</span>
      <span class="k">TV shell</span>
      <span><span class="pill" class:ok={s.shell.connected} class:err={!s.shell.connected}>{s.shell.connected ? 'connected' : 'not connected'}</span> <span class="muted">last seen {fmtTime(s.shell.lastSeen)}</span></span>
      <span class="k">Controllers</span>
      <span>{s.controller.connected.length ? s.controller.connected.map((c) => c.kind).join(', ') : 'none detected'}</span>
      <span class="k">Audio helper</span>
      <span>{s.audio.available ? 'running' : 'not running'}</span>
      <span class="k">Foreground</span>
      <span>{s.foreground.launcher ? 'Launcher' : (s.foreground.appId ?? s.foreground.title ?? '—')}</span>
      <span class="k">Data folder</span>
      <span class="mono">{dataDir}</span>
    </div>
    <div class="row">
      <button class="abtn" disabled={capturing} onclick={captureTv}>{capturing ? 'Capturing…' : 'Capture TV screen'}</button>
      <button class="abtn" disabled={!s.shell.connected} onclick={reloadTv}>Reload TV screen</button>
      <button class="abtn" onclick={restartPc}>Restart PC…</button>
      <button class="abtn" onclick={() => client.api('/api/system/restart-cancel', { method: 'POST' })}>Cancel restart</button>
    </div>
  </div>

  {#if capture}
    <div class="panel">
      <div class="panel-head"><h2>TV screen</h2><span class="hint">The launcher window only (not apps in front of it)</span></div>
      <img class="cap" src={capture} alt="TV screen capture" />
    </div>
  {/if}

  <div class="panel">
    <div class="panel-head">
      <h2>Alerts</h2>
      <button class="abtn" onclick={clearResolved}>Clear resolved</button>
    </div>
    <table>
      <thead><tr><th>When</th><th>Level</th><th>Source</th><th>Message</th><th></th></tr></thead>
      <tbody>
        {#each s.alerts as a (a.id)}
          <tr class:resolved={a.resolved}>
            <td class="muted">{fmtTime(a.at)}</td>
            <td><span class="pill" class:warn={a.level === 'warn'} class:err={a.level === 'error'}>{a.level}</span></td>
            <td>{a.source}</td>
            <td>{a.message}</td>
            <td>{#if a.resolved}<span class="pill ok">resolved</span>{/if}</td>
          </tr>
        {:else}
          <tr><td colspan="5" class="muted">No alerts.</td></tr>
        {/each}
      </tbody>
    </table>
    <p class="hint">Push alerts to the phone (ntfy, Telegram or Pushover) are planned for a later version.</p>
  </div>
</div>

<style>
  tr.resolved td {
    opacity: 0.55;
  }
  .cap {
    width: 100%;
    border-radius: var(--r-2);
    border: 1px solid var(--line);
  }
</style>
