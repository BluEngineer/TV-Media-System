<script lang="ts">
  // Options for a Home tile (Menu / Options button, §5.3): open, close, move, hide.
  import { fade, fly } from 'svelte/transition';
  import type { AppTile } from '@tvos/shared';
  import { focusable, focusLayer, releaseLayer, type AgentClient } from '@tvos/ui';
  import { openAdmin } from '../lib/bridge';

  interface Props {
    app: AppTile;
    client: AgentClient;
    onclose: () => void;
    onopen: () => void;
    notify: (t: string) => void;
  }

  let { app, client, onclose, onopen, notify }: Props = $props();
  let sheet: HTMLElement | undefined = $state();

  /** Releases focus right away (the sheet animates out). */
  function close(): void {
    releaseLayer(sheet);
    onclose();
  }

  async function run(fn: () => Promise<unknown>, done?: string): Promise<void> {
    close();
    try {
      await fn();
      if (done) notify(done);
    } catch (e) {
      notify((e as Error).message);
    }
  }

  const items = $derived(
    [
      { id: 'open', label: 'Open', act: () => (close(), onopen()) },
      app.running && app.type !== 'internal' ? { id: 'close', label: `Close ${app.name}`, act: () => run(() => client.request({ t: 'app.close', appId: app.id }), `${app.name} closed`) } : null,
      { id: 'left', label: 'Move left', act: () => run(() => client.request({ t: 'app.edit', appId: app.id, move: -1 })) },
      { id: 'right', label: 'Move right', act: () => run(() => client.request({ t: 'app.edit', appId: app.id, move: 1 })) },
      { id: 'hide', label: 'Hide from Home', act: () => run(() => client.request({ t: 'app.edit', appId: app.id, hidden: true }), `${app.name} hidden · show it again in Advanced Settings`) },
      { id: 'art', label: 'Change art…', act: () => (close(), openAdmin()) },
      { id: 'cancel', label: 'Cancel', act: close },
    ].filter((x): x is { id: string; label: string; act: () => void } => !!x),
  );
</script>

<div class="scrim" transition:fade={{ duration: 160 }}></div>
<div class="sheet" bind:this={sheet} use:focusLayer transition:fly={{ y: 24, duration: 220 }}>
  <div class="label">{app.name}</div>
  {#each items as it, i (it.id)}
    <button class="row" use:focusable={{ group: 'tile-options', autofocus: i === 0, onSelect: it.act, onBack: () => (close(), true) }} onclick={it.act}>{it.label}</button>
  {/each}
</div>

<style>
  .scrim {
    position: absolute;
    inset: 0;
    background: rgba(5, 6, 8, 0.55);
  }
  .sheet {
    position: absolute;
    left: 50%;
    bottom: 6rem;
    transform: translateX(-50%);
    width: 30rem;
    padding: 1.25rem;
    background: var(--surface);
    border: 1px solid var(--line);
    box-shadow: 0 2rem 6rem rgba(0, 0, 0, 0.6);
    display: flex;
    flex-direction: column;
    gap: 0.375rem;
  }
  .label {
    padding: 0.25rem 0.5rem 0.75rem;
  }
  .row {
    height: 3.25rem;
    padding: 0 1rem;
    border: 1px solid transparent;
    border-radius: var(--r-2);
    background: transparent;
    color: var(--text);
    text-align: left;
    font-size: 1.1875rem;
    font-weight: 500;
  }
  .row:global(.focused) {
    outline: none;
    border-color: var(--accent);
    background: var(--accent-soft);
  }
</style>
