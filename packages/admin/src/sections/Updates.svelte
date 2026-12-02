<script lang="ts">
  // Updates from GitHub: the version this TV runs, the check, installing, and what happened.
  // Every push to main becomes a release; the TV asks before it installs one.
  import type { TvState, UpdateResult } from '@tvos/shared';
  import { admin, fmtTime } from '../lib/ctx';

  let { s, config = $bindable() }: { s: TvState; config: any } = $props();
  const { client, toast } = admin();

  const u = $derived(s.update);
  const status = $derived.by(() => {
    switch (u.phase) {
      case 'off':
        return 'Off: this is a development copy (updates only run on an installed TV)';
      case 'checking':
        return 'Checking GitHub…';
      case 'downloading':
        return `Downloading version ${u.available?.version}${u.progress !== null ? ` (${Math.round(u.progress * 100)} %)` : ''}`;
      case 'preparing':
        return `Preparing version ${u.available?.version} (unpacking and test-starting it)`;
      case 'ready':
        return `Version ${u.available?.version} is ready${u.prompt ? '; the TV is asking now' : '; the TV asks when nothing is playing'}`;
      case 'installing':
        return `Installing version ${u.available?.version}…`;
      case 'error':
        return `Last check failed: ${u.lastError}`;
      default:
        return 'Up to date';
    }
  });
  const lastFailed = $derived<UpdateResult | null>([...u.history].reverse().find((h) => !h.ok) ?? null);
  const history = $derived([...u.history].reverse());

  async function run(t: 'update.check' | 'update.install' | 'update.retry', done: string): Promise<void> {
    try {
      await client.request({ t });
      toast(done);
    } catch (e) {
      toast((e as Error).message, 'err');
    }
  }
</script>

<div class="section">
  <h1>Updates</h1>

  <div class="panel">
    <h2>This TV</h2>
    <div class="form">
      <span class="k">Version</span>
      <span>{u.installed.version ?? 'development copy'}{#if u.installed.date}<span class="muted"> · built {fmtTime(Date.parse(u.installed.date))}</span>{/if}</span>
      <span class="k">Commit</span>
      <span class="mono">{u.installed.commit?.slice(0, 10) ?? '—'}</span>
      <span class="k">Status</span>
      <span>{status}</span>
      <span class="k">Last check</span>
      <span>{fmtTime(u.lastCheck)}{#if u.lastError && u.phase !== 'error'} <span class="muted">· {u.lastError}</span>{/if}</span>
    </div>
    <div class="row">
      <button class="abtn" disabled={u.phase === 'checking' || u.phase === 'installing' || u.phase === 'downloading'} onclick={() => run('update.check', 'Checking GitHub')}>Check now</button>
      {#if u.phase === 'ready'}
        <button class="abtn primary" onclick={() => confirm(`Install version ${u.available?.version} now? The TV restarts once, about a minute.`) && run('update.install', 'Installing')}>Install version {u.available?.version}</button>
      {/if}
      {#if lastFailed && u.phase !== 'ready'}
        <button class="abtn" onclick={() => run('update.retry', `Trying version ${lastFailed?.to} again`)}>Try version {lastFailed.to} again</button>
      {/if}
    </div>
    <label class="check">
      <input type="checkbox" bind:checked={config.updates.autoInstall} />
      Install by itself after 3 days of "Later" (at night, while the TV is off)
    </label>
    <p class="hint">Updates come from GitHub ({config.updates.repo}) and are checked every hour. A new version is downloaded and test-started before the TV offers it. If it doesn't start after the switch, the TV goes back to this version by itself.</p>
  </div>

  {#if u.available && u.phase !== 'idle'}
    <div class="panel">
      <h2>What's new in version {u.available.version}</h2>
      <ul class="news">
        {#each u.available.commits as c (c.sha)}
          <li><strong>{c.subject}</strong>{#if c.body}<br /><span class="muted">{c.body}</span>{/if}</li>
        {:else}
          <li class="muted">No notes.</li>
        {/each}
      </ul>
    </div>
  {/if}

  <div class="panel">
    <h2>History</h2>
    <table>
      <thead><tr><th>When</th><th>From</th><th>To</th><th>Result</th></tr></thead>
      <tbody>
        {#each history as h (h.at)}
          <tr>
            <td class="muted">{fmtTime(h.at)}</td>
            <td>{h.from ?? '—'}</td>
            <td>{h.to}</td>
            <td>{#if h.ok}<span class="pill ok">installed</span>{:else}<span class="pill err">went back</span> <span class="muted">{h.error}</span>{/if}</td>
          </tr>
        {:else}
          <tr><td colspan="4" class="muted">No updates yet.</td></tr>
        {/each}
      </tbody>
    </table>
    <p class="hint">The full log of each switch is in the data folder: logs\apply-update.log.</p>
  </div>
</div>

<style>
  .check {
    display: flex;
    gap: 0.5rem;
    align-items: center;
    margin-top: 0.75rem;
  }
  .news {
    margin: 0;
    padding-left: 1.25rem;
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
  }
  .news span {
    white-space: pre-line;
  }
</style>
