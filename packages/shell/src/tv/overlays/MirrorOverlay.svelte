<script lang="ts">
  // Phone mirror on the TV: the pairing QR (scanned in the phone's Wireless debugging), "looking
  // for your phone", or what went wrong and what to do. The agent drives it (s.phoneMirror).
  import { fade } from 'svelte/transition';
  import type { PhoneMirrorState } from '@tvos/shared';
  import { focusable, focusLayer, type AgentClient } from '@tvos/ui';

  interface Props {
    m: PhoneMirrorState;
    client: AgentClient;
    notify?: (t: string) => void;
  }

  let { m, client, notify }: Props = $props();

  async function run(fn: () => Promise<unknown>): Promise<void> {
    try {
      await fn();
    } catch (e) {
      notify?.((e as Error).message);
    }
  }

  const retry = () => run(() => client.request({ t: 'app.launch', appId: 'mirror' }, 30_000));
  const pair = () => run(() => client.request({ t: 'mirror.pair' }));
  const close = () => client.send({ t: 'mirror.cancel' });
</script>

<!-- No transition here: the focus layer must go the moment the agent closes this. -->
<div class="overlay" use:focusLayer>
  <div class="card" class:wide={m.status === 'pairing'} in:fade={{ duration: 200 }}>
    {#if m.status === 'pairing' && m.qr}
      <div class="qr">{@html m.qr}</div>
    {/if}
    <div class="text">
      <div class="eyebrow">Phone mirror</div>
      {#if m.status === 'pairing'}
        <h2>Pair your phone</h2>
        <ol>
          <li>On your Android phone, open <strong>Developer options → Wireless debugging</strong> and turn it on.</li>
          <li>Tap <strong>Pair device with QR code</strong> and scan this code.</li>
          <li>Keep the phone on the same Wi-Fi as the TV.</li>
        </ol>
        <p class="small">No Developer options? Settings → About phone → tap <strong>Build number</strong> seven times.</p>
        {#if m.message}<p class="status">{m.message}</p>{/if}
      {:else if m.status === 'connecting'}
        <h2 class="busy">{m.message ?? 'Looking for your phone…'}</h2>
      {:else}
        <h2>Can’t mirror right now</h2>
        <p>{m.message}</p>
        {#if m.paired}
          <p class="status">The TV keeps looking, and starts the mirror as soon as your phone shows up.</p>
          <p class="small">Tip: add the <strong>Wireless debugging</strong> tile to your phone’s quick settings (Developer options → Quick settings developer tiles), so switching it is one tap.</p>
        {/if}
      {/if}
      {#key m.status}
        <div class="buttons">
          {#if m.status === 'error'}
            <button class="tv-btn primary" use:focusable={{ group: 'mirror', autofocus: true, onSelect: retry }} onclick={retry}>Try again</button>
            <button class="tv-btn" use:focusable={{ group: 'mirror', onSelect: pair }} onclick={pair}>Pair a phone</button>
          {/if}
          <button class="tv-btn" use:focusable={{ group: 'mirror', autofocus: m.status !== 'error', onSelect: close }} onclick={close}>
            {m.status === 'error' ? 'Close' : 'Cancel'}
          </button>
        </div>
      {/key}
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
    max-width: 56rem;
  }
  .card.wide {
    max-width: 90rem;
  }
  .qr {
    width: 24rem;
    height: 24rem;
    flex-shrink: 0;
    border-radius: var(--r-3);
    overflow: hidden;
    background: #fff;
  }
  .qr :global(svg) {
    display: block;
    width: 100%;
    height: 100%;
  }
  .text {
    display: flex;
    flex-direction: column;
    gap: 1.25rem;
    max-width: 46rem;
  }
  h2 {
    margin: 0;
    font-size: 2.5rem;
    font-weight: 600;
    letter-spacing: -0.03em;
  }
  .busy::after {
    content: '';
    display: inline-block;
    width: 0.5em;
    height: 0.5em;
    margin-left: 0.6em;
    border-radius: 50%;
    background: var(--accent);
    vertical-align: middle;
    animation: pulse 1.1s ease-in-out infinite;
  }
  @keyframes pulse {
    50% {
      opacity: 0.2;
    }
  }
  ol {
    margin: 0;
    padding-left: 1.6rem;
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
    font-size: 1.375rem;
    line-height: 1.45;
  }
  p {
    margin: 0;
    font-size: 1.25rem;
    line-height: 1.5;
    color: var(--text-3);
  }
  p.small {
    font-size: 1.0625rem;
  }
  p.status {
    color: var(--accent);
    font-weight: 600;
  }
  strong {
    color: var(--text);
    font-weight: 600;
  }
  .buttons {
    display: flex;
    gap: 1rem;
    margin-top: 0.5rem;
  }
</style>
