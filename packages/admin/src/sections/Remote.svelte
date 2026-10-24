<script lang="ts">
  // Remote & guests (§5.19–5.21): paired devices, guest expiry, network URLs.
  import { onMount } from 'svelte';
  import type { TvState } from '@tvos/shared';
  import { admin, fmtTime } from '../lib/ctx';

  let { config = $bindable(), s }: { config: any; s: TvState } = $props();
  const { client, toast } = admin();

  let devices = $state<any[]>([]);
  let connected = $state<{ role: string; name: string; deviceId: string }[]>([]);
  let code = $state<{ code: string; url: string; svg: string } | null>(null);

  async function load(): Promise<void> {
    const r = await client.api<{ devices: any[]; connected: typeof connected }>('/api/devices');
    devices = r.devices;
    connected = r.connected;
  }

  async function revoke(id: string): Promise<void> {
    await client.api(`/api/devices/${id}`, { method: 'DELETE' });
    toast('Device removed');
    await load();
  }

  async function revokeGuests(): Promise<void> {
    const r = await client.api<{ revoked: number }>('/api/devices/revoke-guests', { method: 'POST' });
    toast(`Removed ${r.revoked} guests`);
    await load();
  }

  async function newCode(kind: 'owner' | 'guest'): Promise<void> {
    code = await client.api(`/api/pair/code?kind=${kind}`);
  }

  onMount(load);
</script>

<div class="section">
  <h1>Remote & guests</h1>

  <div class="panel">
    <div class="panel-head">
      <h2>Paired devices</h2>
      <div class="row">
        <button class="abtn" onclick={() => newCode('owner')}>New pairing code</button>
        <button class="abtn" onclick={() => newCode('guest')}>Guest QR</button>
        <button class="abtn danger" onclick={revokeGuests}>Revoke all guests</button>
      </div>
    </div>
    {#if code}
      <div class="code">
        <div class="qr">{@html code.svg}</div>
        <div>
          <strong class="mono big">{code.code.length === 6 ? code.code : 'Guest link'}</strong>
          <p class="mono muted">{code.url}</p>
        </div>
      </div>
    {/if}
    <table>
      <thead><tr><th>Name</th><th>Role</th><th>Paired</th><th>Last seen</th><th>Expires</th><th></th></tr></thead>
      <tbody>
        {#each devices as d (d.id)}
          <tr>
            <td>{d.name}{#if connected.some((c) => c.deviceId === d.id)} <span class="pill ok">online</span>{/if}</td>
            <td><span class="pill">{d.role}</span></td>
            <td class="muted">{fmtTime(d.createdAt)}</td>
            <td class="muted">{fmtTime(d.lastSeen)}</td>
            <td class="muted">{d.expiresAt ? fmtTime(d.expiresAt) : 'never'}</td>
            <td><button class="abtn danger" onclick={() => revoke(d.id)}>Revoke</button></td>
          </tr>
        {:else}
          <tr><td colspan="6" class="muted">No phones paired yet. Pair from the TV: Settings → Pair a phone.</td></tr>
        {/each}
      </tbody>
    </table>
  </div>

  <div class="panel">
    <h2>Guests</h2>
    <div class="form">
      <label for="r-gh">Guest access lasts</label>
      <div class="row"><input id="r-gh" type="number" min="1" max="72" class="w-s" bind:value={config.guests.hours} /> <span class="muted">hours</span></div>
      <p class="hint">Guests get remote, trackpad, keyboard, Drop to TV, playback and YouTube links. No power, settings, presets or Quick panel.</p>
    </div>
  </div>

  <div class="panel">
    <h2>Network</h2>
    <div class="form">
      <span class="k">Phone URLs now</span>
      <span class="mono">{s.system.urls.lan ?? '—'}{s.system.urls.tailscale ? ` · ${s.system.urls.tailscale}` : ''}</span>
      <label for="r-port">Port</label>
      <input id="r-port" type="number" class="w-s" bind:value={config.network.port} />
      <label for="r-bind">Listen on</label>
      <input id="r-bind" class="w-m mono" bind:value={config.network.bind} />
      <p class="hint">0.0.0.0 = LAN + Tailscale. Never forward this port on the router; use Tailscale for access away from home.</p>
      <label for="r-pub">LAN URL override</label>
      <input id="r-pub" class="w-l mono" bind:value={config.network.publicUrl} placeholder="auto (Wi-Fi address)" />
      <label for="r-ts">Tailscale URL</label>
      <input id="r-ts" class="w-l mono" bind:value={config.network.tailscaleUrl} placeholder="https://tv.your-tailnet.ts.net (auto-detected when Tailscale runs)" />
      <p class="hint">Publish with <span class="mono">tailscale serve --bg 8420</span>. HTTPS is needed for installing the phone app and for Share to TV.</p>
    </div>
  </div>
</div>

<style>
  .code {
    display: flex;
    gap: 1.25rem;
    align-items: center;
    padding: 0.75rem;
    border: 1px solid var(--line);
    border-radius: var(--r-2);
  }
  .qr {
    width: 9rem;
    height: 9rem;
    flex-shrink: 0;
  }
  .qr :global(svg) {
    width: 100%;
    height: 100%;
  }
  .big {
    font-size: 2rem;
    letter-spacing: 0.12em;
    color: var(--accent);
  }

  @media (max-width: 760px) {
    .code {
      flex-wrap: wrap;
    }
  }
</style>
