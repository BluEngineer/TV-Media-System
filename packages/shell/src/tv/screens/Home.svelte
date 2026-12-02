<script lang="ts">
  // TV Home (§5.2): top bar, hero for the focused tile with faded art, app row,
  // Continue watching. Other tabs: Media, Gaming, Photos, Decor.
  import { fly } from 'svelte/transition';
  import { featureOn, livePosition, type AppTile, type ContinueItem, type TvState } from '@tvos/shared';
  import { focusable, type AgentClient } from '@tvos/ui';
  import TopBar from '../components/TopBar.svelte';
  import HeroBackdrop from '../components/HeroBackdrop.svelte';
  import AppTileView from '../components/AppTileView.svelte';
  import CwCard from '../components/CwCard.svelte';
  import MediaTab from './MediaTab.svelte';
  import PhotosTab from './PhotosTab.svelte';
  import DecorTab from './DecorTab.svelte';
  import GamingTab from './GamingTab.svelte';
  import { ADD_TILE, heroForApp, heroForCw, type TabBackdrop, type HeroAction } from '../lib/hero';
  import { openAdmin } from '../lib/bridge';
  import { onMount } from 'svelte';
  import { get } from 'svelte/store';
  import { focus } from '@tvos/ui';
  import { pushHandler } from '../lib/nav';
  import TileOptions from '../components/TileOptions.svelte';
  import Hints from '../components/Hints.svelte';

  interface Props {
    s: TvState;
    client: AgentClient;
    tab: string;
    onopen: (screen: Record<string, unknown> & { name: string }) => void;
    onquick: () => void;
    notify: (text: string) => void;
  }

  let { s, client, tab = $bindable(), onopen, onquick, notify }: Props = $props();

  // A tab whose feature was just switched off (Advanced Settings → Features): back to Home.
  const decorOn = $derived(featureOn(s.ui.features, 'decor'));
  const gamingOn = $derived(featureOn(s.ui.features, 'gaming'));
  $effect(() => {
    if ((tab === 'decor' && !decorOn) || (tab === 'gaming' && !gamingOn)) tab = 'home';
  });

  let heroSource = $state<{ kind: 'app' | 'cw'; id: string }>({ kind: 'app', id: '' });
  let gamingHero = $state<TabBackdrop>({ key: 'gaming', art: null, colors: [], tint: ['#2b3a67', '#141a2e'] });
  let mediaHero = $state<TabBackdrop>({ key: 'media', art: null, colors: [], tint: ['#2b3a67', '#141a2e'] });
  const use4k = window.innerHeight > 1400;
  const tiles = $derived<AppTile[]>([...s.apps, ADD_TILE]);

  const hero = $derived.by(() => {
    if (heroSource.kind === 'cw') {
      const item = s.continueWatching.find((c) => c.id === heroSource.id);
      if (item) return heroForCw(item);
    }
    const app = tiles.find((t) => t.id === heroSource.id) ?? tiles[0];
    return heroForApp(app, s, use4k);
  });

  /** Where the song is now, as seconds into its music video, for the hero's video. */
  function songAt(offsetMs: number): { t: number; playing: boolean } {
    const np = s.nowPlaying;
    const pos = livePosition(np.progressMs, np.sampledAt - client.serverOffset(), np.playing, np.durationMs, Date.now());
    // While the PC is idle past the screen-off time the hero video holds still, so the screens can turn off.
    return { t: (pos + offsetMs) / 1000, playing: np.playing && !s.system.screensIdle };
  }

  async function run(a: HeroAction): Promise<void> {
    try {
      switch (a.kind) {
        case 'launch':
          await client.request({ t: 'app.launch', appId: a.appId, action: a.action }, 25_000);
          break;
        case 'screen':
          if (a.screen === 'browse') onopen({ name: 'browse', kind: 'photos', root: 0, path: '', ...(a.params ?? {}) });
          else onopen({ name: a.screen, ...(a.params ?? {}) });
          break;
        case 'tab':
          tab = a.tab;
          break;
        case 'musicVideo':
          await client.request({ t: 'nowplaying.musicVideo', enabled: !s.nowPlaying.musicVideo.enabled });
          break;
        case 'input':
          await client.request({ t: 'input.set', source: a.source });
          break;
        case 'admin':
          openAdmin();
          break;
      }
    } catch (e) {
      notify((e as Error).message);
    }
  }

  function selectTile(app: AppTile): void {
    if (app.id === 'add') onopen({ name: 'add' });
    else if (app.id === 'photos') tab = 'photos';
    else if (app.id === 'studio') tab = 'decor';
    else if (app.id === 'stremio') void run({ kind: 'launch', appId: 'stremio', action: 'open' });
    else void run({ kind: 'launch', appId: app.id });
  }

  function resume(item: ContinueItem): void {
    void run({ kind: 'launch', appId: 'stremio', action: `resume:${item.id}` });
  }

  // Menu / Options on a tile opens its options sheet.
  let optionsApp = $state<AppTile | null>(null);
  onMount(() =>
    pushHandler((a) => {
      if (a !== 'menu' || optionsApp) return false;
      const id = get(focus.focusedId);
      const app = id?.startsWith('app:') ? tiles.find((t) => `app:${t.id}` === id && t.id !== 'add') : undefined;
      if (!app) return false;
      optionsApp = app;
      return true;
    }),
  );
</script>

<div class="home">
  {#if tab === 'home'}
    <HeroBackdrop key={hero.key} art={hero.art} video={hero.video ?? null} videoAt={songAt} colors={hero.colors} tint={hero.tint} />
  {:else if tab === 'gaming'}
    <HeroBackdrop key={gamingHero.key} art={gamingHero.art} colors={gamingHero.colors} tint={gamingHero.tint} />
  {:else if tab === 'media'}
    <HeroBackdrop key={mediaHero.key} art={mediaHero.art} colors={mediaHero.colors} tint={mediaHero.tint} />
  {/if}

  <div class="content">
    <TopBar {s} {tab} ontab={(t) => (tab = t)} {onquick} />

    {#if tab === 'home'}
      {#key hero.key}
        <section class="hero" in:fly={{ y: 10, duration: 280 }}>
          <div class="eyebrow">{hero.eyebrow}</div>
          <h1>{hero.title}</h1>
          <p>{hero.line}</p>
          <div class="buttons">
            {#if hero.primary}
              {@const p = hero.primary}
              <button class="tv-btn primary" use:focusable={{ group: 'hero', id: 'hero:primary', preferred: true, onSelect: () => run(p.action) }} onclick={() => run(p.action)}>{p.label}</button>
            {/if}
            {#if hero.secondary}
              {@const sec = hero.secondary}
              <button class="tv-btn" use:focusable={{ group: 'hero', id: 'hero:secondary', onSelect: () => run(sec.action) }} onclick={() => run(sec.action)}>{sec.label}</button>
            {/if}
          </div>
        </section>
      {/key}

      <section class="apps scroller" aria-label="Apps">
        {#each tiles as app, i (app.id)}
          <AppTileView {app} autofocus={i === 0} onfocus={(a) => (heroSource = { kind: 'app', id: a.id })} onselect={selectTile} />
        {/each}
      </section>

      {#if s.continueWatching.length && featureOn(s.ui.features, 'stremio')}
        <section class="cw" aria-label="Continue watching">
          <div class="cw-head">
            <h2 class="section-title">Continue watching</h2>
            <span>{s.integrations.stremio === 'mock' ? 'Stremio library · sample data' : 'Stremio library'}</span>
          </div>
          <div class="row scroller">
            {#each s.continueWatching as item (item.id)}
              <CwCard {item} onfocus={(it) => (heroSource = { kind: 'cw', id: it.id })} onselect={resume} />
            {/each}
          </div>
        </section>
      {/if}
    {:else if tab === 'media'}
      <MediaTab {s} {client} {onopen} onresume={resume} {notify} onhero={(h) => (mediaHero = h)} />
    {:else if tab === 'gaming'}
      <GamingTab {s} {client} {notify} onhero={(h) => (gamingHero = h)} />
    {:else if tab === 'photos'}
      <PhotosTab {client} {onopen} />
    {:else if tab === 'decor'}
      <DecorTab {s} {client} {notify} />
    {/if}
  </div>

  {#if s.ui.controllerHints && tab === 'home'}
    <Hints {s} />
  {/if}

  {#if optionsApp}
    {@const a = optionsApp}
    <TileOptions app={a} {client} {notify} onclose={() => (optionsApp = null)} onopen={() => selectTile(a)} />
  {/if}
</div>

<style>
  .home {
    position: absolute;
    inset: 0;
    overflow: hidden;
  }
  .content {
    position: relative;
    height: 100%;
    padding: 3rem 5rem 2.75rem;
    display: flex;
    flex-direction: column;
  }
  .hero {
    margin-top: 4.5rem;
    max-width: 53.75rem;
    display: flex;
    flex-direction: column;
    gap: 1.25rem;
  }
  h1 {
    margin: 0;
    font-size: 7rem;
    line-height: 0.95;
    font-weight: 600;
    letter-spacing: -0.045em;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  p {
    margin: 0;
    font-size: 1.5625rem;
    line-height: 1.45;
    color: var(--text-2);
    display: -webkit-box;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
    min-height: 1.45em;
  }
  .buttons {
    display: flex;
    gap: 0.875rem;
    margin-top: 0.75rem;
    min-height: 3.625rem;
  }
  .apps {
    display: flex;
    gap: 1.375rem;
    align-items: flex-end;
    overflow-x: auto;
    /* The scroll box clips, so pad it for the focus outline and coloured glow
       and pull the margins back so the layout doesn't move. */
    margin: auto -5rem -2.75rem -1rem;
    padding: 1rem 5rem 3rem 1rem;
  }
  .cw {
    margin-top: 2.25rem;
    display: flex;
    flex-direction: column;
    gap: 1.125rem;
  }
  .cw-head {
    display: flex;
    gap: 1.25rem;
    align-items: baseline;
    border-top: 1px solid rgba(236, 238, 242, 0.12);
    padding-top: 1.375rem;
  }
  .cw-head span {
    font-size: 0.9375rem;
    color: var(--text-3);
  }
  .row {
    display: flex;
    gap: 1.375rem;
    padding: 0.5rem 1rem 0.25rem;
    margin: -0.5rem -5rem 0 -1rem;
    padding-right: 5rem;
    overflow-x: auto;
  }
</style>
