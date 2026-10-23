<script lang="ts">
  // QR + code for pairing the owner's phone, or a guest remote (§5.20).
  import { onMount } from 'svelte';
  import { fade } from 'svelte/transition';
  import { focusable, focusLayer, type AgentClient } from '@tvos/ui';

  interface Props {
    client: AgentClient;
    kind: 'owner' | 'guest';
    onclose: () => void;
  }

  let { client, kind, onclose }: Props = $props();
  let data = $state<{ code: string; url: string; svg: string; expiresAt: number } | null>(null);
  let error = $state<string | null>(null);
  let now = $state(Date.now());

  async function load(): Promise<void> {
    try {
      data = await client.api(`/api/pair/code?kind=${kind}`);
      error = null;
    } catch (e) {
      error = (e as Error).message;
    }
  }

  onMount(() => {
    void load();
    const t = setInterval(() => {
      now = Date.now();
      if (data && now > data.expiresAt) void load();
    }, 1000);
    return () => clearInterval(t);
  });

  const left = $derived(data ? Math.max(0, Math.round((data.expiresAt - now) / 1000)) : 0);
</script>

<div class="overlay" transition:fade={{ duration: 200 }} use:focusLayer>
  <div class="card">
    <div class="qr">
      {#if data}{@html data.svg}{/if}
    </div>
    <div class="text">
      <div class="eyebrow">{kind === 'owner' ? 'Pair a phone' : 'Guest remote'}</div>
      {#if kind === 'owner'}
        <h2>Scan, or enter this code</h2>
        <div class="code num">{data?.code.replace(/(\d{3})(\d{3})/, '$1 $2') ?? '······'}</div>
        <p>Open <strong>{data?.url.split('/?')[0] ?? '…'}</strong> on your phone. The code works once and expires in {Math.ceil(left / 60)} min.</p>
      {:else}
        <h2>Friends on the Wi-Fi scan this</h2>
        <p>They get a remote, trackpad, keyboard and Drop to TV. No power, settings or presets. It stops working after a few hours; revoke it any time in Advanced Settings.</p>
      {/if}
      {#if error}<p class="err">{error}</p>{/if}
      <div>
        <button class="tv-btn" use:focusable={{ group: 'pair', autofocus: true, onSelect: onclose }} onclick={onclose}>Done</button>
      </div>
    </div>
  </div>
</div>

<style>
  .overlay {
    position: absolute;
    inset: 0;
    background: rgba(5, 6, 8, 0.86);
    display: flex;
    align-items: center;
    justify-content: center;
  }
  .card {
    display: flex;
    gap: 4rem;
    align-items: center;
    padding: 3.5rem;
    background: var(--surface);
    border: 1px solid var(--line);
    max-width: 82rem;
  }
  .qr {
    width: 22rem;
    height: 22rem;
    flex-shrink: 0;
  }
  .qr :global(svg) {
    width: 100%;
    height: 100%;
  }
  .text {
    display: flex;
    flex-direction: column;
    gap: 1.25rem;
    max-width: 40rem;
  }
  h2 {
    margin: 0;
    font-size: 2.5rem;
    font-weight: 600;
    letter-spacing: -0.03em;
  }
  .code {
    font-size: 5rem;
    font-weight: 600;
    letter-spacing: 0.08em;
    color: var(--accent);
  }
  p {
    margin: 0;
    font-size: 1.25rem;
    line-height: 1.5;
    color: var(--text-3);
  }
  strong {
    color: var(--text);
    font-weight: 600;
  }
  .err {
    color: var(--danger);
  }
</style>
