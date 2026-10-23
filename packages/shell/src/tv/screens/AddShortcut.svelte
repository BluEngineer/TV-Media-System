<script lang="ts">
  // Add a web shortcut tile (§5.4). Type with the phone's keyboard screen: text
  // goes into whichever field is focused here.
  import { focusable, type AgentClient } from '@tvos/ui';

  interface Props {
    client: AgentClient;
    ondone: () => void;
    notify: (t: string) => void;
  }

  let { client, ondone, notify }: Props = $props();
  let name = $state('');
  let url = $state('');
  let busy = $state(false);
  let nameEl: HTMLInputElement | undefined = $state();
  let urlEl: HTMLInputElement | undefined = $state();

  async function save(): Promise<void> {
    if (!url.trim()) {
      notify('Enter a web address first');
      return;
    }
    busy = true;
    try {
      await client.api('/api/apps/shortcut', { method: 'POST', json: { name, url } });
      notify('Shortcut added to Home');
      ondone();
    } catch (e) {
      notify((e as Error).message);
    } finally {
      busy = false;
    }
  }
</script>

<div class="add">
  <div class="eyebrow">Home</div>
  <h1>Add a shortcut</h1>
  <p class="lead">Use the phone app's keyboard to type into the selected field.</p>

  <label>
    <span class="label">Web address</span>
    <input
      bind:this={urlEl}
      bind:value={url}
      placeholder="example.com"
      spellcheck="false"
      autocomplete="off"
      use:focusable={{ group: 'add-url', autofocus: true, onFocus: () => urlEl?.focus(), onBlur: () => urlEl?.blur(), onSelect: () => urlEl?.focus() }}
    />
  </label>
  <label>
    <span class="label">Name (optional)</span>
    <input
      bind:this={nameEl}
      bind:value={name}
      placeholder="Shown under the tile"
      autocomplete="off"
      use:focusable={{ group: 'add-name', onFocus: () => nameEl?.focus(), onBlur: () => nameEl?.blur(), onSelect: () => nameEl?.focus() }}
    />
  </label>

  <div class="buttons">
    <button class="tv-btn primary" disabled={busy} use:focusable={{ group: 'add-btn', onSelect: save }} onclick={save}>{busy ? 'Adding…' : 'Add to Home'}</button>
    <button class="tv-btn" use:focusable={{ group: 'add-btn', onSelect: ondone }} onclick={ondone}>Cancel</button>
  </div>
</div>

<style>
  .add {
    position: absolute;
    inset: 0;
    padding: 3.5rem 5rem;
    display: flex;
    flex-direction: column;
    gap: 1.5rem;
    max-width: 70rem;
  }
  h1 {
    margin: 0;
    font-size: 4.5rem;
    font-weight: 600;
    letter-spacing: -0.04em;
  }
  .lead {
    margin: 0 0 1rem;
    font-size: 1.375rem;
    color: var(--text-3);
  }
  label {
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
  }
  input {
    height: 4rem;
    padding: 0 1.25rem;
    border-radius: var(--r-2);
    border: 1px solid var(--line-strong);
    background: var(--surface);
    font-size: 1.5rem;
    outline: 2px solid transparent;
    outline-offset: 4px;
  }
  input:global(.focused) {
    outline-color: var(--accent);
    border-color: transparent;
  }
  .buttons {
    display: flex;
    gap: 0.875rem;
    margin-top: 1rem;
  }
</style>
