<script lang="ts">
  // Advanced Settings (§5.8): dense desktop window, used occasionally (often over
  // TeamViewer or from a laptop via Tailscale). Owner only. On a phone (opened from the
  // remote's More tab) the sidebar becomes a top bar with a scrolling row of sections.
  import { onMount } from 'svelte';
  import { fly } from 'svelte/transition';
  import { applyAccent, createClient, Pairing } from '@tvos/ui';
  import { provide } from './lib/ctx';
  import General from './sections/General.svelte';
  import Apps from './sections/Apps.svelte';
  import Gaming from './sections/Gaming.svelte';
  import Presets from './sections/Presets.svelte';
  import Display from './sections/Display.svelte';
  import Audio from './sections/Audio.svelte';
  import Night from './sections/Night.svelte';
  import Decor from './sections/Decor.svelte';
  import Schedules from './sections/Schedules.svelte';
  import Integrations from './sections/Integrations.svelte';
  import Media from './sections/Media.svelte';
  import Remote from './sections/Remote.svelte';
  import Health from './sections/Health.svelte';
  import Updates from './sections/Updates.svelte';
  import Features from './sections/Features.svelte';
  import Backups from './sections/Backups.svelte';
  import Logs from './sections/Logs.svelte';

  // Token: from the TV's admin window (?token=), or this browser's pairing.
  const url = new URL(location.href);
  const fromUrl = url.searchParams.get('token');
  if (fromUrl) {
    sessionStorage.setItem('tvos.admin.token', fromUrl);
    url.searchParams.delete('token');
    history.replaceState(null, '', url.pathname + url.hash);
  }
  const token = sessionStorage.getItem('tvos.admin.token') ?? localStorage.getItem('tvos.admin.token') ?? localStorage.getItem('tvos.token');

  const client = createClient({ token });
  const st = client.state;
  const status = client.status;
  const me = client.me;

  const SECTIONS = [
    { id: 'general', name: 'General' },
    { id: 'features', name: 'Features' },
    { id: 'apps', name: 'Apps & art' },
    { id: 'gaming', name: 'Gaming' },
    { id: 'presets', name: 'Picture presets' },
    { id: 'display', name: 'Display link' },
    { id: 'audio', name: 'Audio' },
    { id: 'night', name: 'Blue light' },
    { id: 'decor', name: 'Decor Studio' },
    { id: 'schedules', name: 'Schedules' },
    { id: 'integrations', name: 'Integrations' },
    { id: 'media', name: 'Media (NAS)' },
    { id: 'remote', name: 'Remote & guests' },
    { id: 'health', name: 'Health & alerts' },
    { id: 'updates', name: 'Updates' },
    { id: 'backups', name: 'Backups' },
    { id: 'logs', name: 'Logs' },
  ];

  let section = $state(location.hash.replace('#', '') || 'general');
  let config = $state<any>(null);
  let saved = $state('');
  let secrets = $state<any>(null);
  let dataDir = $state('');
  let saving = $state(false);
  let toasts = $state<{ id: number; text: string; kind: 'ok' | 'err' }[]>([]);
  let toastId = 0;
  let unpaired = $state(false);

  const dirty = $derived(config !== null && JSON.stringify(config) !== saved);

  function toast(text: string, kind: 'ok' | 'err' = 'ok'): void {
    const id = ++toastId;
    toasts = [...toasts, { id, text, kind }];
    setTimeout(() => (toasts = toasts.filter((t) => t.id !== id)), 4000);
  }

  provide({ client, toast, save });

  async function loadConfig(): Promise<void> {
    const res = await client.api<{ config: any; secrets: any; dataDir: string }>('/api/config');
    config = res.config;
    saved = JSON.stringify(res.config);
    secrets = res.secrets;
    dataDir = res.dataDir;
  }

  async function save(): Promise<void> {
    saving = true;
    try {
      await client.api('/api/config', { method: 'PUT', json: config });
      saved = JSON.stringify(config);
      toast('Saved · backup created');
    } catch (e) {
      toast((e as Error).message, 'err');
    } finally {
      saving = false;
    }
  }

  let nav = $state<HTMLElement>();

  function go(id: string): void {
    section = id;
    history.replaceState(null, '', `#${id}`);
    window.scrollTo(0, 0);
  }

  // Narrow screens: keep the chosen section's chip in view in the scrolling row.
  $effect(() => {
    void section;
    nav?.querySelector('.active')?.scrollIntoView({ block: 'nearest', inline: 'center' });
  });

  $effect(() => {
    if ($st?.ui.accent) applyAccent($st.ui.accent);
  });

  $effect(() => {
    if ($status === 'unpaired') unpaired = true;
  });

  onMount(async () => {
    await client.start();
    if ($status === 'unpaired') return;
    try {
      await loadConfig();
    } catch (e) {
      if (/Owner only/.test((e as Error).message)) toast('This device is paired as a guest; Advanced Settings needs the owner.', 'err');
      else toast((e as Error).message, 'err');
    }
  });

  window.addEventListener('beforeunload', (e) => {
    if (dirty) e.preventDefault();
  });
</script>

{#if unpaired}
  <Pairing
    title="Pair Advanced Settings"
    onpaired={(t) => {
      localStorage.setItem('tvos.admin.token', t);
      location.reload();
    }}
  />
{:else}
  <div class="layout">
    <aside>
      <div class="brand">
        <span class="mark"></span>
        <div>
          <strong>{$st?.system.name ?? 'TV OS'}</strong>
          <span>Advanced Settings</span>
        </div>
      </div>
      <nav bind:this={nav}>
        {#each SECTIONS as s (s.id)}
          <button class:active={section === s.id} onclick={() => go(s.id)}>
            {s.name}
            {#if s.id === 'health' && $st && $st.alerts.some((a) => !a.resolved)}<i class="badge">{$st.alerts.filter((a) => !a.resolved).length}</i>{/if}
          </button>
        {/each}
      </nav>
      <div class="foot">
        <span class="dot" class:on={$status === 'open'}></span>
        {$status === 'open' ? 'Connected' : 'Connecting…'}
        {#if $me}<span class="muted">· {$me.deviceName}</span>{/if}
      </div>
    </aside>

    <main>
      {#if !$st || !config}
        <p class="muted">Loading…</p>
      {:else}
        {@const s = $st}
        <div class="content">
          {#if section === 'general'}
            <General bind:config {s} />
          {:else if section === 'features'}
            <Features bind:config />
          {:else if section === 'apps'}
            <Apps {s} />
          {:else if section === 'gaming'}
            <Gaming bind:config {s} />
          {:else if section === 'presets'}
            <Presets {s} />
          {:else if section === 'display'}
            <Display bind:config {s} />
          {:else if section === 'audio'}
            <Audio bind:config {s} />
          {:else if section === 'night'}
            <Night {s} />
          {:else if section === 'decor'}
            <Decor {s} />
          {:else if section === 'schedules'}
            <Schedules bind:config />
          {:else if section === 'integrations'}
            <Integrations bind:config {s} {secrets} reloadSecrets={loadConfig} />
          {:else if section === 'media'}
            <Media bind:config />
          {:else if section === 'remote'}
            <Remote bind:config {s} />
          {:else if section === 'health'}
            <Health {s} {dataDir} />
          {:else if section === 'updates'}
            <Updates bind:config {s} />
          {:else if section === 'backups'}
            <Backups onrestored={loadConfig} />
          {:else if section === 'logs'}
            <Logs />
          {/if}
        </div>
      {/if}
    </main>

    {#if dirty}
      <div class="savebar" transition:fly={{ y: 20, duration: 200 }}>
        <span>Unsaved changes</span>
        <button class="abtn" onclick={() => (config = JSON.parse(saved))}>Discard</button>
        <button class="abtn primary" disabled={saving} onclick={save}>{saving ? 'Saving…' : 'Save'}</button>
      </div>
    {/if}

    <div class="toasts">
      {#each toasts as t (t.id)}
        <div class="toast {t.kind}" transition:fly={{ y: 10, duration: 180 }}>{t.text}</div>
      {/each}
    </div>
  </div>
{/if}

<style>
  .layout {
    display: grid;
    grid-template-columns: 15rem minmax(0, 1fr);
    min-height: 100vh;
  }
  aside {
    position: sticky;
    top: 0;
    height: 100vh;
    display: flex;
    flex-direction: column;
    border-right: 1px solid var(--line);
    background: #0d0e11;
  }
  .brand {
    display: flex;
    gap: 0.75rem;
    align-items: center;
    padding: 1.25rem 1.25rem 1rem;
  }
  .brand div {
    display: flex;
    flex-direction: column;
  }
  .brand strong {
    font-size: 1rem;
  }
  .brand span {
    font-size: 0.75rem;
    color: var(--text-3);
    letter-spacing: 0.04em;
  }
  .mark {
    width: 0.25rem;
    height: 2rem;
    background: var(--accent);
  }
  nav {
    flex: 1;
    overflow: auto;
    padding: 0.5rem;
    display: flex;
    flex-direction: column;
    gap: 1px;
  }
  nav button {
    display: flex;
    justify-content: space-between;
    align-items: center;
    height: 2.125rem;
    padding: 0 0.75rem;
    border: 0;
    border-radius: var(--r-2);
    background: transparent;
    color: var(--text-2);
    text-align: left;
    font-weight: 500;
  }
  nav button:hover {
    background: rgba(236, 238, 242, 0.04);
  }
  nav button.active {
    background: var(--surface-2);
    color: var(--white);
  }
  .badge {
    font-style: normal;
    font-size: 0.6875rem;
    min-width: 1.25rem;
    text-align: center;
    padding: 0 0.3rem;
    border-radius: var(--r-1);
    background: var(--night);
    color: #08090b;
    font-weight: 700;
  }
  .foot {
    padding: 0.875rem 1.25rem;
    border-top: 1px solid var(--line);
    font-size: 0.8125rem;
    display: flex;
    align-items: center;
    gap: 0.5rem;
    color: var(--text-2);
  }
  .dot {
    width: 0.4375rem;
    height: 0.4375rem;
    border-radius: 50%;
    background: var(--night);
  }
  .dot.on {
    background: var(--accent);
  }
  main {
    min-width: 0;
    padding: 1.75rem 2.25rem 6rem;
  }
  .content {
    max-width: 68rem;
  }
  .savebar {
    position: fixed;
    right: 1.5rem;
    bottom: 1.5rem;
    display: flex;
    gap: 0.625rem;
    align-items: center;
    padding: 0.625rem 0.75rem 0.625rem 1.125rem;
    background: var(--surface-2);
    border: 1px solid var(--line-strong);
    border-radius: var(--r-3);
    box-shadow: 0 1rem 3rem rgba(0, 0, 0, 0.5);
  }
  .toasts {
    position: fixed;
    left: 16.5rem;
    bottom: 1.5rem;
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
  }
  .toast {
    padding: 0.625rem 0.875rem;
    border-radius: var(--r-2);
    background: var(--surface-2);
    border: 1px solid var(--line-strong);
    font-size: 0.875rem;
  }
  .toast.err {
    border-color: rgba(255, 107, 90, 0.6);
    color: #ffb4aa;
  }

  @media (max-width: 760px) {
    .layout {
      grid-template-columns: minmax(0, 1fr);
      grid-template-rows: auto 1fr;
    }
    aside {
      z-index: 10;
      height: auto;
      border-right: 0;
      border-bottom: 1px solid var(--line);
    }
    .brand {
      padding: 0.75rem 1rem 0.5rem;
    }
    nav {
      flex-direction: row;
      overflow-x: auto;
      scrollbar-width: none;
      gap: 0.375rem;
      padding: 0 1rem 0.75rem;
    }
    nav button {
      flex: none;
      gap: 0.375rem;
      height: 2.25rem;
      border: 1px solid var(--line);
      white-space: nowrap;
    }
    nav button.active {
      border-color: var(--accent);
    }
    .foot {
      display: none;
    }
    main {
      padding: 1rem 1rem 7rem;
    }
    .savebar {
      left: 0.75rem;
      right: 0.75rem;
      bottom: 0.75rem;
    }
    .savebar span {
      flex: 1;
    }
    .toasts {
      left: 0.75rem;
      right: 0.75rem;
      bottom: 5rem;
    }
  }
</style>
