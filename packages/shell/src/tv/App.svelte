<script lang="ts">
  import { onMount } from 'svelte';
  import { fade, fly } from 'svelte/transition';
  import type { ShellCommand } from '@tvos/shared';
  import { applyAccent, createClient, focus, focusLayer, Icon, QuickPanel, releaseLayer } from '@tvos/ui';
  import { bridge, openAdmin, openWindow } from './lib/bridge';
  import { installInput, screenHandlers, type Action } from './lib/nav';
  import Home from './screens/Home.svelte';
  import NowPlaying from './screens/NowPlaying.svelte';
  import Twitch from './screens/Twitch.svelte';
  import Browse from './screens/Browse.svelte';
  import Settings from './screens/Settings.svelte';
  import AddShortcut from './screens/AddShortcut.svelte';
  import PhotoView from './screens/PhotoView.svelte';
  import Ambient from './screens/Ambient.svelte';
  import PairOverlay from './overlays/PairOverlay.svelte';
  import MirrorOverlay from './overlays/MirrorOverlay.svelte';
  import VirtualPanel from './overlays/VirtualPanel.svelte';
  import Splash from './overlays/Splash.svelte';
  import UpdateOverlay from './overlays/UpdateOverlay.svelte';

  type Screen =
    | { name: 'home' }
    | { name: 'nowplaying' }
    | { name: 'twitch'; channel?: string }
    | { name: 'browse'; kind: 'photos' | 'videos'; root: number; path: string; slideshow?: boolean }
    | { name: 'settings' }
    | { name: 'add' }
    | { name: 'photo'; url: string; title?: string };

  const client = createClient({
    as: bridge ? undefined : 'shell',
    tokenProvider: bridge ? async () => (await bridge!.info()).token : undefined,
  });
  const st = client.state;
  const status = client.status;

  let stack = $state<Screen[]>([{ name: 'home' }]);
  let tab = $state('home');
  let quickOpen = $state(false);
  let quickReturn = false;
  let quickEl: HTMLElement | undefined = $state();
  let pairEl: HTMLElement | undefined = $state();
  let pair = $state<'owner' | 'guest' | null>(null);
  let idle = $state(false);
  let toast = $state<string | null>(null);
  let toastTimer: ReturnType<typeof setTimeout> | undefined;
  let lastActivity = $state(Date.now());
  // The mouse moved recently: show the on-screen Back button (hidden with the cursor).
  let pointerActive = $state(false);
  let shellInfo: { hwnd: number | null; pid: number | null; version: string } = { hwnd: null, pid: null, version: 'dev' };

  const current = $derived(stack[stack.length - 1]);

  function notify(text: string): void {
    toast = text;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => (toast = null), 3500);
  }

  function go(screen: Screen): void {
    quickOpen = false;
    if (screen.name === 'home') {
      stack = [{ name: 'home' }];
      return;
    }
    stack = [...stack.filter((s) => s.name !== screen.name), screen];
  }

  function closePair(): void {
    releaseLayer(pairEl);
    pair = null;
  }

  // Phone mirror: the agent shows the pairing QR, "looking for your phone" or a problem.
  const mirrorOpen = $derived(['pairing', 'connecting', 'error'].includes($st?.phoneMirror?.status ?? 'idle'));

  function back(): void {
    if (mirrorOpen) {
      client.send({ t: 'mirror.cancel' });
      return;
    }
    if (pair) {
      closePair();
      return;
    }
    if (quickOpen) {
      closeQuick();
      return;
    }
    if (stack.length > 1) stack = stack.slice(0, -1);
    else if (tab !== 'home') tab = 'home';
  }

  function openQuick(fromAgent = false): void {
    quickReturn = fromAgent;
    quickOpen = true;
  }

  function closeQuick(): void {
    releaseLayer(quickEl);
    quickOpen = false;
    if (quickReturn) {
      quickReturn = false;
      client.send({ t: 'shell.screen', screen: 'quick-closed' });
    }
  }

  function goHome(): void {
    pair = null;
    quickOpen = false;
    quickReturn = false;
    stack = [{ name: 'home' }];
    tab = 'home';
    bridge?.closeWindows(['youtube']);
    queueMicrotask(() => focus.focusById('app:' + ($st?.apps[0]?.id ?? 'stremio')));
  }

  let lastActivityReport = 0;

  /** Tells the agent someone is using the TV (resets the ambient idle timer); throttled. */
  function reportActivity(): void {
    lastActivity = Date.now();
    if (lastActivity - lastActivityReport > 5000) {
      lastActivityReport = lastActivity;
      client.send({ t: 'shell.activity' });
    }
  }

  function dispatch(a: Action): void {
    reportActivity();
    if (idle) {
      if (a === 'ok' || a === 'home') client.send({ t: 'power', on: true });
      return;
    }
    if ($st?.decor.active) {
      // Ambient mode: left/right skip, anything else returns (handled by the Ambient screen).
      if (a === 'home') client.send({ t: 'home' });
      else screenHandlers(a);
      return;
    }
    if (a === 'home') {
      client.send({ t: 'home' });
      return;
    }
    if (a === 'playpause') {
      client.send({ t: 'media.control', action: 'playpause' });
      return;
    }
    if (a === 'quick') {
      if (quickOpen) closeQuick();
      else openQuick();
      return;
    }
    if (!quickOpen && !pair && screenHandlers(a)) return;
    switch (a) {
      case 'up':
      case 'down':
      case 'left':
      case 'right':
        focus.move(a);
        break;
      case 'ok':
        focus.select();
        break;
      case 'back':
        if (!focus.back()) back();
        break;
      case 'menu':
        if (current.name === 'home') openQuick();
        break;
    }
  }

  function onShell(cmd: ShellCommand): void {
    switch (cmd.cmd) {
      case 'nav':
        dispatch(cmd.action);
        break;
      case 'home':
        goHome();
        break;
      case 'quick':
        if (cmd.open === true) openQuick(true);
        else if (quickOpen) closeQuick();
        else openQuick();
        break;
      case 'screen':
        if (cmd.screen === 'nowplaying') go({ name: 'nowplaying' });
        else if (cmd.screen === 'twitch') go({ name: 'twitch', channel: cmd.params?.channel as string | undefined });
        else if (cmd.screen === 'photos') {
          if (cmd.params?.slideshow) go({ name: 'browse', kind: 'photos', root: 0, path: '', slideshow: true });
          else {
            go({ name: 'home' });
            tab = 'photos';
          }
        } else if (cmd.screen === 'decor' || cmd.screen === 'gaming') {
          go({ name: 'home' });
          tab = cmd.screen;
        } else if (cmd.screen === 'settings') go({ name: 'settings' });
        else go({ name: 'home' });
        break;
      case 'openWindow':
        openWindow({ kind: cmd.kind, url: cmd.url, appId: cmd.appId, userAgent: cmd.userAgent, toolbar: cmd.toolbar });
        break;
      case 'closeWindows':
        bridge?.closeWindows(cmd.keep);
        break;
      case 'showPhoto':
        go({ name: 'photo', url: cmd.url, title: cmd.title });
        break;
      case 'idle':
        idle = cmd.on;
        if (cmd.on) quickOpen = false;
        break;
      case 'notice':
        notify(cmd.text);
        break;
      case 'ambient':
        if (cmd.on) {
          if (quickOpen) closeQuick();
          pair = null;
          stack = [{ name: 'home' }];
        }
        break;
      case 'youtube':
        bridge?.youtube(cmd.action, cmd.value);
        break;
      case 'capture':
        void bridge?.capture();
        break;
      case 'reload':
        location.reload();
        break;
    }
  }

  // Tell the agent which screen is up (it uses this for Spotify auto-open and polling rates).
  $effect(() => {
    const screen = $st?.decor.active ? 'ambient' : quickOpen ? 'quick' : current.name === 'home' ? (tab === 'home' ? 'home' : `home:${tab}`) : current.name;
    if ($status === 'open') client.send({ t: 'shell.screen', screen });
  });

  $effect(() => {
    if ($st?.ui.accent) applyAccent($st.ui.accent);
  });

  $effect(() => {
    if ($status === 'open') client.send({ t: 'shell.hello', ...shellInfo });
  });

  onMount(() => {
    let alive = true;
    let cursorTimer: ReturnType<typeof setTimeout> | undefined;
    const stopInput = installInput({
      dispatch,
      agentHandlesHome: () => !!$st?.controller.globalHome,
      onActivity: reportActivity,
    });
    const offShell = client.onShell(onShell);
    const onMouse = (e?: MouseEvent) => {
      document.body.classList.remove('hide-cursor');
      if (e && (e.movementX || e.movementY)) pointerActive = true;
      clearTimeout(cursorTimer);
      cursorTimer = setTimeout(() => {
        document.body.classList.add('hide-cursor');
        pointerActive = false;
      }, 4000);
    };
    window.addEventListener('mousemove', onMouse);
    onMouse();

    void (async () => {
      if (bridge) {
        const info = await bridge.info();
        shellInfo = { hwnd: info.hwnd, pid: info.pid, version: info.version };
        if (info.token) client.setToken(info.token);
        bridge.onChild((id) => client.send({ t: 'shell.screen', screen: current.name, childWindow: id }));
        bridge.onMedia((m) => client.send({ t: 'shell.media', media: m ? { source: 'youtube', ...m } : null }));
        bridge.onNav((a) => dispatch(a));
      }
      if (alive) await client.start();
    })();

    const hb = setInterval(() => client.send({ t: 'shell.heartbeat' }), 10_000);
    return () => {
      alive = false;
      stopInput();
      offShell();
      clearInterval(hb);
      window.removeEventListener('mousemove', onMouse);
    };
  });
</script>

<div class="tv">
  {#if !$st}
    <Splash status={$status} />
  {:else}
    {@const s = $st}
    <div class="stage" class:behind={quickOpen}>
      {#if current.name === 'home'}
        <Home
          {s}
          {client}
          bind:tab
          onopen={(scr) => go(scr as Screen)}
          onquick={() => openQuick()}
          {notify}
        />
      {:else if current.name === 'nowplaying'}
        <NowPlaying {s} {client} {lastActivity} {notify} />
      {:else if current.name === 'twitch'}
        <Twitch {s} channel={current.channel} {notify} />
      {:else if current.name === 'browse'}
        <Browse {client} kind={current.kind} root={current.root} path={current.path} slideshow={current.slideshow} {notify} />
      {:else if current.name === 'settings'}
        <Settings {s} {client} onpair={(k) => (pair = k)} {notify} />
      {:else if current.name === 'add'}
        <AddShortcut {client} ondone={back} {notify} />
      {:else if current.name === 'photo'}
        <PhotoView url={current.url} title={current.title} />
      {/if}
    </div>

    {#if pointerActive && stack.length > 1 && !quickOpen && !pair && !s.decor.active}
      <button class="backbtn" aria-label="Back" transition:fade={{ duration: 160 }} onclick={back}><Icon name="left" size="1.5rem" stroke={2} />Back</button>
    {/if}

    {#if quickOpen}
      <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
      <div class="scrim" transition:fade={{ duration: 200 }} onclick={closeQuick}></div>
      <aside class="quick" bind:this={quickEl} use:focusLayer transition:fly={{ x: 40, duration: 260 }}>
        <QuickPanel
          {s}
          {client}
          size="tv"
          onsettings={() => {
            closeQuick();
            go({ name: 'settings' });
          }}
          onadvanced={() => {
            closeQuick();
            openAdmin();
          }}
        />
      </aside>
    {/if}

    {#if s.decor.active}
      <Ambient {s} {client} />
    {/if}

    {#if mirrorOpen}
      <MirrorOverlay m={s.phoneMirror} {client} {notify} />
    {/if}

    {#if pair}
      <div bind:this={pairEl}>
        <PairOverlay {client} kind={pair} onclose={closePair} />
      </div>
    {/if}

    {#if s.update.prompt || s.update.phase === 'installing' || s.update.justUpdated || s.update.failed}
      <UpdateOverlay u={s.update} {client} />
    {/if}

    {#if s.panel.mock}
      <VirtualPanel {s} />
    {/if}

    {#if idle && !s.panel.mock}
      <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
      <div class="idle" transition:fade={{ duration: 600 }} onclick={() => dispatch('ok')}></div>
    {/if}

    {#if toast}
      <div class="toast" role="status" transition:fly={{ y: 16, duration: 220 }}>{toast}</div>
    {/if}

    {#if $status !== 'open'}
      <div class="offline">Reconnecting to the agent…</div>
    {/if}
  {/if}
</div>

<style>
  .tv {
    position: absolute;
    inset: 0;
    background: var(--bg);
    overflow: hidden;
  }
  .stage {
    position: absolute;
    inset: 0;
  }
  .scrim {
    position: absolute;
    inset: 0;
    background: rgba(5, 6, 8, 0.6);
  }
  .backbtn {
    position: absolute;
    top: 1.25rem;
    left: 1.25rem;
    z-index: 5;
    display: flex;
    align-items: center;
    gap: 0.375rem;
    height: 3rem;
    padding: 0 1.25rem 0 0.875rem;
    border-radius: 999px;
    border: 1px solid var(--line-strong);
    background: rgba(8, 9, 11, 0.72);
    color: var(--text);
    font-size: 1.0625rem;
    font-weight: 600;
    cursor: pointer;
  }
  .backbtn:hover {
    background: var(--surface);
    border-color: var(--accent);
  }
  .quick {
    position: absolute;
    top: 1.5rem;
    right: 1.5rem;
    bottom: 1.5rem;
    width: 38.75rem;
    box-shadow: 0 2.5rem 7.5rem rgba(0, 0, 0, 0.6);
  }
  .idle {
    position: absolute;
    inset: 0;
    background: #000;
  }
  .toast {
    position: absolute;
    left: 5rem;
    bottom: 2.5rem;
    max-width: 50rem;
    padding: 0.875rem 1.25rem;
    border-radius: var(--r-2);
    background: var(--surface);
    border: 1px solid var(--line-strong);
    font-size: 1.125rem;
    color: var(--text);
  }
  .offline {
    position: absolute;
    right: 1.5rem;
    bottom: 1.25rem;
    font-size: 0.875rem;
    color: var(--night-2);
    letter-spacing: 0.02em;
  }
</style>
