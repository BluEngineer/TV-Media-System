<script lang="ts">
  // Decor settings on the phone: idle start, default scene, rules on/off.
  // Wallpapers, playlists and rule details live in Advanced Settings → Decor Studio.
  import { onMount } from 'svelte';
  import type { DecorConfig } from '@tvos/shared';
  import type { AgentClient } from '@tvos/ui';

  let { client, onmessage }: { client: AgentClient; onmessage: (t: string) => void } = $props();
  let cfg = $state<DecorConfig | null>(null);
  let saving = $state(false);

  onMount(async () => {
    try {
      cfg = (await client.api<{ config: DecorConfig }>('/api/decor')).config;
    } catch (e) {
      onmessage((e as Error).message);
    }
  });

  async function save(): Promise<void> {
    if (!cfg) return;
    saving = true;
    try {
      await client.api('/api/decor', { method: 'PUT', json: $state.snapshot(cfg) });
      onmessage('Decor settings saved');
    } catch (e) {
      onmessage((e as Error).message);
    } finally {
      saving = false;
    }
  }
</script>

{#if cfg}
  <div class="ds">
    <label class="row">
      <input type="checkbox" bind:checked={cfg.idle.enabled} />
      <span>Start after</span>
      <input class="field num" type="number" min="1" max="240" bind:value={cfg.idle.minutes} />
      <span>min idle</span>
    </label>
    <label class="col">
      <span class="h-label">Default scene</span>
      <select class="field" bind:value={cfg.defaultSceneId}>
        {#each cfg.scenes as sc (sc.id)}<option value={sc.id}>{sc.name}</option>{/each}
      </select>
    </label>
    {#if cfg.rules.length}
      <div class="col">
        <span class="h-label">Rules</span>
        {#each cfg.rules as r (r.id)}
          <label class="row rule">
            <input type="checkbox" bind:checked={r.enabled} />
            <span>{r.name}</span>
            <span class="muted">→ {cfg.scenes.find((x) => x.id === r.sceneId)?.name ?? '?'}</span>
          </label>
        {/each}
      </div>
    {/if}
    <button class="pbtn" disabled={saving} onclick={save}>{saving ? 'Saving…' : 'Save decor settings'}</button>
  </div>
{/if}

<style>
  .ds {
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
  }
  .row {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    font-size: 0.875rem;
  }
  .row .field {
    width: 4.5rem;
    height: 2.5rem;
  }
  .col {
    display: flex;
    flex-direction: column;
    gap: 0.375rem;
  }
  select.field {
    color: var(--text);
  }
  .rule {
    min-height: 2.25rem;
  }
  input[type='checkbox'] {
    width: 1.125rem;
    height: 1.125rem;
    accent-color: var(--accent);
  }
</style>
