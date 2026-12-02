<script lang="ts">
  // Apps: launch tiles directly (owner), the gaming PC's games (owner). Drop to TV: send a photo, video or link
  // (owner and guests). Shared from other apps via the Web Share Target too.
  import { featureOn, type TvState } from '@tvos/shared';
  import { Icon, type AgentClient } from '@tvos/ui';
  import { buzz } from '../lib/press';
  import GamingLibrary from '../components/GamingLibrary.svelte';

  interface Props {
    s: TvState;
    client: AgentClient;
    guest: boolean;
  }

  let { s, client, guest }: Props = $props();
  let link = $state('');
  let status = $state<string | null>(null);
  let busy = $state(false);
  let fileInput: HTMLInputElement | undefined = $state();

  async function launch(id: string): Promise<void> {
    buzz();
    try {
      await client.request({ t: 'app.launch', appId: id }, 25_000);
    } catch (e) {
      status = (e as Error).message;
    }
  }

  async function sendFiles(e: Event): Promise<void> {
    const files = (e.target as HTMLInputElement).files;
    if (!files?.length) return;
    busy = true;
    status = `Uploading ${files.length > 1 ? `${files.length} files` : files[0].name}…`;
    try {
      const form = new FormData();
      for (const f of files) form.append('media', f, f.name);
      await client.api('/api/drop', { method: 'POST', body: form });
      status = 'On the TV now';
    } catch (err) {
      status = (err as Error).message;
    } finally {
      busy = false;
      if (fileInput) fileInput.value = '';
    }
  }

  async function sendLink(e: Event): Promise<void> {
    e.preventDefault();
    if (!link.trim()) return;
    busy = true;
    try {
      await client.request({ t: 'open.url', url: link.trim() });
      status = /youtu\.?be/i.test(link) ? 'Playing on YouTube on the TV' : 'Opened in the TV browser';
      link = '';
    } catch (err) {
      status = (err as Error).message;
    } finally {
      busy = false;
    }
  }
</script>

<div class="screen">
  {#if !guest}
    <div class="grid">
      {#each s.apps as app (app.id)}
        <button class="app" class:off={!app.available} onclick={() => launch(app.id)}>
          <span class="ico" style:background={`linear-gradient(150deg, ${app.tint[0]}, ${app.tint[1]})`}><Icon name={app.icon} size="1.375rem" stroke={1.7} /></span>
          <span class="nm">{app.name}</span>
          {#if app.running}<i class="dot"></i>{/if}
        </button>
      {/each}
    </div>
  {/if}

  {#if !guest && featureOn(s.ui.features, 'gaming')}
    <GamingLibrary {s} {client} />
  {/if}

  {#if !guest && s.games.length}
    <section class="drop">
      <div class="h-label">Games · Moonlight</div>
      <div class="grid">
        {#each s.games as g (g.name)}
          <button class="app" onclick={() => { buzz(); client.request({ t: 'game.launch', name: g.name }, 25_000).catch((e) => (status = (e as Error).message)); }}>
            {#if g.art}<img class="gart" src={g.art} alt="" />{:else}<span class="ico" style:background="linear-gradient(150deg, #3d55e0, #121c62)"><Icon name="moonlight" size="1.375rem" /></span>{/if}
            <span class="nm">{g.name}</span>
          </button>
        {/each}
      </div>
    </section>
  {/if}

  <section class="drop">
    <div class="h-label">Drop to TV</div>
    <input bind:this={fileInput} type="file" accept="image/*,video/*" multiple hidden onchange={sendFiles} />
    <button class="pbtn primary" disabled={busy} onclick={() => fileInput?.click()}><Icon name="upload" size="1.125rem" stroke={2} />Photo or video</button>
    <form onsubmit={sendLink}>
      <input class="field" bind:value={link} inputmode="url" placeholder="Paste a link (YouTube plays on the TV)" autocomplete="off" />
      <button class="pbtn" disabled={busy || !link.trim()}><Icon name="link" size="1.125rem" />Send</button>
    </form>
    <p class="muted small">Tip: in any app, use Share → “TV Remote”.</p>
    {#if status}<p class="status">{status}</p>{/if}
  </section>
</div>

<style>
  .grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 0.5rem;
  }
  .app {
    position: relative;
    height: 3.75rem;
    display: flex;
    align-items: center;
    gap: 0.75rem;
    padding: 0 0.625rem;
    border: 1px solid var(--line);
    border-radius: var(--r-3);
    background: var(--surface);
    color: var(--text);
    text-align: left;
  }
  .app.off {
    opacity: 0.45;
  }
  .ico {
    width: 2.5rem;
    height: 2.5rem;
    border-radius: var(--r-3);
    display: flex;
    align-items: center;
    justify-content: center;
    color: #fff;
    flex-shrink: 0;
  }
  .gart {
    width: 4.25rem;
    height: 2.5rem;
    object-fit: cover;
    border-radius: var(--r-2);
    flex-shrink: 0;
  }
  .nm {
    font-size: 0.9375rem;
    font-weight: 600;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .dot {
    position: absolute;
    right: 0.625rem;
    top: 0.625rem;
    width: 0.3125rem;
    height: 0.3125rem;
    border-radius: 50%;
    background: var(--accent);
  }
  .drop {
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
  }
  .drop .pbtn.primary {
    height: 3.25rem;
  }
  form {
    display: flex;
    gap: 0.5rem;
  }
  .small {
    margin: 0;
    font-size: 0.8125rem;
  }
  .status {
    margin: 0;
    font-size: 0.875rem;
    color: var(--accent);
  }
</style>
