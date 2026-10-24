<script lang="ts">
  // Phone remote PWA (§5.19): Remote, Touch (trackpad + keyboard), Quick, Apps, More.
  import { onMount, untrack } from 'svelte';
  import { applyAccent, createClient, Icon, Pairing, QuickPanel } from '@tvos/ui';
  import Remote from './screens/Remote.svelte';
  import Touch from './screens/Touch.svelte';
  import Apps from './screens/Apps.svelte';
  import More from './screens/More.svelte';
  import { initAppMode } from './lib/appmode';
  import { gyro, syncGyro } from './lib/gyro';

  type Route = 'remote' | 'touch' | 'quick' | 'apps' | 'more';

  const params = new URLSearchParams(location.search);
  const pairCode = params.get('pair') ?? params.get('guest') ?? '';
  const pairGuest = params.has('guest');
  const stored = localStorage.getItem('tvos.token');

  const client = createClient({ token: stored });
  const st = client.state;
  const status = client.status;
  const me = client.me;

  let needsPair = $state(false);
  let route = $state<Route>(routeFromHash());
  let dropMessage = $state<string | null>(null);

  function routeFromHash(): Route {
    const h = location.hash.replace(/^#\/?/, '');
    return (['remote', 'touch', 'quick', 'apps', 'more'] as Route[]).includes(h as Route) ? (h as Route) : h === 'drop' ? 'apps' : 'remote';
  }

  function nav(r: Route): void {
    route = r;
    history.replaceState(null, '', `#/${r}`);
  }

  function paired(token: string): void {
    localStorage.setItem('tvos.token', token);
    location.replace('/#/remote');
  }

  /** Uploads a share that the service worker parked (Web Share Target). */
  async function flushShare(): Promise<void> {
    if (!('caches' in window)) return;
    const cache = await caches.open('tvos-share');
    const metaRes = await cache.match('/share/meta');
    if (!metaRes) return;
    const meta = (await metaRes.json()) as { title: string; text: string; url: string; files: string[] };
    const form = new FormData();
    for (const key of meta.files) {
      const r = await cache.match(key);
      if (!r) continue;
      const blob = await r.blob();
      form.append('media', blob, decodeURIComponent(r.headers.get('X-Name') ?? 'shared'));
    }
    form.append('text', `${meta.title} ${meta.text} ${meta.url}`.trim());
    for (const k of [...meta.files, '/share/meta']) await cache.delete(k);
    try {
      await client.api('/api/drop', { method: 'POST', body: form });
      dropMessage = 'Sent to the TV';
    } catch (e) {
      dropMessage = (e as Error).message;
    }
  }

  $effect(() => {
    if ($st?.ui.accent) applyAccent($st.ui.accent);
  });

  // ── PC asleep / unreachable: remember the wake relay, offer it when the PC is gone.
  let wakeUrl = $state(localStorage.getItem('tvos.wakeUrl') ?? '');
  let waking = $state(false);
  let wakeNote = $state<string | null>(null);
  let lostAt = $state<number | null>(null);
  let tick = $state(Date.now());
  const unreachableFor = $derived(lostAt ? tick - lostAt : 0);

  $effect(() => {
    const url = $st?.system.wake.url;
    if (url !== undefined) {
      wakeUrl = url;
      if (url) localStorage.setItem('tvos.wakeUrl', url);
      else localStorage.removeItem('tvos.wakeUrl');
    }
  });

  $effect(() => {
    if ($status === 'open') lostAt = null;
    else if (!lostAt) lostAt = Date.now();
  });

  $effect(() => {
    const t = setInterval(() => (tick = Date.now()), 1000);
    return () => clearInterval(t);
  });

  async function wake(): Promise<void> {
    waking = true;
    wakeNote = null;
    try {
      // The relay (e.g. on the NAS) sends the Wake-on-LAN packet; no-cors because it's another host.
      await fetch(wakeUrl, { mode: 'no-cors', cache: 'no-store' });
      wakeNote = `Wake request sent at ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}. Waiting for the PC…`;
    } catch {
      wakeNote = 'Could not reach the wake relay.';
    } finally {
      setTimeout(() => (waking = false), 8000);
    }
  }

  $effect(() => {
    if ($status === 'unpaired') {
      localStorage.removeItem('tvos.token');
      needsPair = true;
    }
  });

  onMount(() => {
    initAppMode();
    if (pairCode && !stored) {
      needsPair = true;
      return;
    }
    if (pairCode) history.replaceState(null, '', '/#/remote');
    void client.start().then(() => {
      if (location.hash === '#/drop') void flushShare();
    });
    const onHash = () => (route = routeFromHash());
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  });

  const guest = $derived($me?.role === 'guest');

  // Tilt to move (owner): while ambient mode shows a Wallpaper Engine scene, with the app in
  // front and not on the trackpad (Touch), which moves the same cursor.
  let visible = $state(document.visibilityState === 'visible');
  document.addEventListener('visibilitychange', () => (visible = document.visibilityState === 'visible'));
  const gyroWanted = $derived(
    !guest && $status === 'open' && visible && route !== 'touch' && !!$st?.decor.active && !!$st.decor.scene?.items.some((i) => i.wallpaper.kind === 'engine'),
  );
  $effect(() => {
    const wanted = gyroWanted;
    void $gyro.enabled;
    untrack(() => syncGyro(client, wanted));
  });

  const tabs = $derived(
    [
      { id: 'remote' as Route, name: 'Remote', icon: 'remote' },
      { id: 'touch' as Route, name: 'Touch', icon: 'touch' },
      { id: 'quick' as Route, name: 'Quick', icon: 'quick', owner: true },
      { id: 'apps' as Route, name: guest ? 'Drop' : 'Apps', icon: guest ? 'upload' : 'apps' },
      { id: 'more' as Route, name: 'More', icon: 'more' },
    ].filter((t) => !(t.owner && guest)),
  );
</script>

{#if needsPair}
  <Pairing initialCode={pairCode} guest={pairGuest} onpaired={paired} />
{:else if !$st || ($status !== 'open' && unreachableFor > 4000)}
  <div class="loading">
    <div class="bar"></div>
    {#if unreachableFor > 4000}
      <h1>Can’t reach the TV PC</h1>
      <p>
        {wakeUrl
          ? 'It may be asleep (“PC when TV is off: Sleep”). Wake it, then this page reconnects by itself. The panel’s own remote always works.'
          : 'Is the PC on and on the same Wi-Fi (or Tailscale)? Retrying…'}
      </p>
      <div class="acts">
        {#if wakeUrl}<button class="pbtn primary" disabled={waking} onclick={wake}>{waking ? 'Waking…' : 'Wake the PC'}</button>{/if}
        <button class="pbtn" onclick={() => location.reload()}>Retry</button>
      </div>
      {#if wakeNote}<p class="small">{wakeNote}</p>{/if}
    {:else}
      <p>Connecting…</p>
    {/if}
  </div>
{:else}
  {@const s = $st!}
  <div class="app">
    <header>
      <div class="who">
        <span class="dot" class:on={$status === 'open'}></span>
        <span class="name">{s.system.name}</span>
        {#if guest}<span class="badge">Guest</span>{/if}
      </div>
      <span class="sub">{s.panel.power === 'off' ? 'TV off' : s.panel.power === 'unknown' ? 'TV not answering' : s.foreground.launcher ? 'Home' : (s.apps.find((a) => a.id === s.foreground.appId)?.name ?? s.foreground.title ?? '')}</span>
    </header>

    {#if s.system.notice}<div class="notice">{s.system.notice}</div>{/if}
    {#if dropMessage}<button class="notice" onclick={() => (dropMessage = null)}>{dropMessage}</button>{/if}

    <main>
      {#if route === 'remote'}
        <Remote {s} {client} {guest} />
      {:else if route === 'touch'}
        <Touch {client} />
      {:else if route === 'quick' && !guest}
        <QuickPanel {s} {client} size="phone" onsettings={() => nav('more')} onadvanced={() => window.open('/admin/', '_blank', 'noopener')} />
      {:else if route === 'apps'}
        <Apps {s} {client} {guest} />
      {:else}
        <More {s} {client} {guest} />
      {/if}
    </main>

    <nav class="tabs">
      {#each tabs as t (t.id)}
        <button class="tab" class:active={route === t.id} onclick={() => nav(t.id)} aria-current={route === t.id ? 'page' : undefined}>
          <Icon name={t.icon} size="1.375rem" stroke={1.7} />
          <span>{t.name}</span>
        </button>
      {/each}
    </nav>
  </div>
{/if}

<style>
  .app {
    min-height: 100dvh;
    display: flex;
    flex-direction: column;
    padding-top: env(safe-area-inset-top);
  }
  header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 1rem;
    padding: 1rem 1.25rem 0.75rem;
  }
  .who {
    display: flex;
    align-items: center;
    gap: 0.625rem;
    min-width: 0;
  }
  .dot {
    width: 0.5rem;
    height: 0.5rem;
    border-radius: 50%;
    background: var(--night);
    flex-shrink: 0;
  }
  .dot.on {
    background: var(--accent);
  }
  .name {
    font-size: 1.125rem;
    font-weight: 600;
    letter-spacing: -0.01em;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .badge {
    font-size: 0.6875rem;
    font-weight: 600;
    letter-spacing: 0.16em;
    text-transform: uppercase;
    padding: 0.125rem 0.375rem;
    border: 1px solid var(--line-strong);
    border-radius: var(--r-1);
    color: var(--text-2);
  }
  .sub {
    font-size: 0.8125rem;
    color: var(--text-3);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    max-width: 45%;
  }
  .notice {
    margin: 0 1.25rem 0.75rem;
    padding: 0.75rem 0.875rem;
    border: 1px solid var(--line-strong);
    border-left-width: 1px;
    border-radius: var(--r-2);
    background: var(--surface);
    font-size: 0.875rem;
    color: var(--text-2);
    text-align: left;
  }
  main {
    flex: 1;
    min-height: 0;
    padding-bottom: calc(4.5rem + env(safe-area-inset-bottom));
  }
  .tabs {
    position: fixed;
    left: 0;
    right: 0;
    bottom: 0;
    display: flex;
    justify-content: space-around;
    padding: 0.375rem 0.5rem calc(0.375rem + env(safe-area-inset-bottom));
    background: rgba(8, 9, 11, 0.92);
    border-top: 1px solid var(--line);
    backdrop-filter: blur(10px);
  }
  .tab {
    flex: 1;
    height: 3.5rem;
    border: 0;
    background: transparent;
    color: var(--text-4);
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 0.25rem;
    font-size: 0.6875rem;
    font-weight: 600;
    letter-spacing: 0.06em;
  }
  .tab.active {
    color: var(--text);
  }
  .tab.active :global(svg) {
    color: var(--accent);
  }
  .loading {
    min-height: 100dvh;
    display: flex;
    flex-direction: column;
    justify-content: center;
    padding: 0 1.5rem;
    gap: 1rem;
  }
  .loading .bar {
    width: 2.5rem;
    height: 0.25rem;
    background: var(--accent);
  }
  .loading p {
    margin: 0;
    color: var(--text-3);
    line-height: 1.5;
  }
  .loading h1 {
    margin: 0;
    font-size: 1.5rem;
    font-weight: 600;
    letter-spacing: -0.02em;
  }
  .loading .acts {
    display: flex;
    gap: 0.5rem;
  }
  .loading .small {
    font-size: 0.8125rem;
  }
</style>
