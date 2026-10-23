<script lang="ts">
  // NAS browser (§5.13): folders and files, a full-screen photo viewer with
  // crossfading slideshow, and video playback through mpv.
  import { onMount } from 'svelte';
  import { fade } from 'svelte/transition';
  import { focusable, Icon, type AgentClient } from '@tvos/ui';
  import { pushHandler } from '../lib/nav';

  interface Props {
    client: AgentClient;
    kind: 'photos' | 'videos';
    root: number;
    path: string;
    slideshow?: boolean;
    notify: (t: string) => void;
  }

  interface Entry {
    name: string;
    path: string;
    kind: 'folder' | 'image' | 'video';
    cover?: string | null;
  }

  let { client, kind, root, path: startPath, slideshow = false, notify }: Props = $props();

  let path = $state('');
  let entries = $state<Entry[]>([]);
  let loading = $state(true);
  let viewer = $state<number | null>(null);
  let playingShow = $state(false);
  let infoVisible = $state(true);
  let showTimer: ReturnType<typeof setInterval> | undefined;
  let infoTimer: ReturnType<typeof setTimeout> | undefined;
  const SLIDE_MS = 8000;

  const images = $derived(entries.filter((e) => e.kind === 'image'));
  const crumbs = $derived(path ? path.split('/').filter(Boolean) : []);
  const screenW = Math.min(3840, Math.round(window.innerWidth * (window.devicePixelRatio || 1)));

  const thumb = (p: string, w: number) => `/media/${kind}/thumb?root=${root}&path=${encodeURIComponent(p)}&w=${w}`;

  async function load(p: string, autoShow = false): Promise<void> {
    loading = true;
    try {
      const res = await client.api<{ entries: Entry[] }>(`/api/media/${kind}/list?root=${root}&path=${encodeURIComponent(p)}`);
      path = p;
      entries = res.entries;
      if (autoShow) {
        if (res.entries.some((e) => e.kind === 'image')) open(0, true);
        else {
          const firstFolder = res.entries.find((e) => e.kind === 'folder');
          if (firstFolder) await load(firstFolder.path, true);
        }
      }
    } catch (e) {
      notify((e as Error).message);
    } finally {
      loading = false;
    }
  }

  function pokeInfo(): void {
    infoVisible = true;
    clearTimeout(infoTimer);
    infoTimer = setTimeout(() => (infoVisible = false), 3500);
  }

  function open(i: number, show = false): void {
    viewer = i;
    pokeInfo();
    setShow(show);
  }

  function setShow(on: boolean): void {
    playingShow = on;
    clearInterval(showTimer);
    if (on) showTimer = setInterval(() => step(1), SLIDE_MS);
  }

  function step(d: number): void {
    if (viewer === null || !images.length) return;
    viewer = (viewer + d + images.length) % images.length;
    // Preload the next one.
    const next = images[(viewer + d + images.length) % images.length];
    if (next) new Image().src = thumb(next.path, screenW);
  }

  async function select(e: Entry): Promise<void> {
    if (e.kind === 'folder') return load(e.path);
    if (e.kind === 'image') return open(images.indexOf(e));
    try {
      await client.api(`/api/media/${kind}/play`, { method: 'POST', json: { root, path: e.path } });
    } catch (err) {
      notify((err as Error).message);
    }
  }

  onMount(() => {
    void load(startPath, slideshow);
    const off = pushHandler((a) => {
      if (viewer !== null) {
        if (a === 'back') {
          viewer = null;
          setShow(false);
        } else if (a === 'left' || a === 'right') {
          step(a === 'right' ? 1 : -1);
          if (playingShow) setShow(true);
          pokeInfo();
        } else if (a === 'ok' || a === 'playpause') {
          setShow(!playingShow);
          pokeInfo();
        } else pokeInfo();
        return true;
      }
      if (a === 'back' && path && path !== startPath) {
        void load(path.split('/').slice(0, -1).join('/'));
        return true;
      }
      return false;
    });
    return () => {
      off();
      clearInterval(showTimer);
    };
  });
</script>

<div class="browse">
  <header>
    <div class="eyebrow">{kind === 'photos' ? 'Photos' : 'Videos'}</div>
    <div class="crumbs">
      <span class:last={!crumbs.length}>Library</span>
      {#each crumbs as c, i (i)}<span class="sep">/</span><span class:last={i === crumbs.length - 1}>{c}</span>{/each}
    </div>
  </header>

  {#if loading && !entries.length}
    <p class="empty">Loading…</p>
  {:else if !entries.length}
    <p class="empty">This folder is empty.</p>
  {:else}
    <div class="grid scroller">
      {#each entries as e, i (e.path)}
        <button class="item" class:folder={e.kind === 'folder'} use:focusable={{ group: 'browse', autofocus: i === 0, onSelect: () => select(e) }} onclick={() => select(e)}>
          {#if e.kind === 'folder'}
            {#if e.cover}<img src={thumb(e.cover, 480)} alt="" loading="lazy" />{/if}
            <span class="name"><Icon name="folder" size="1.125rem" stroke={1.8} />{e.name}</span>
          {:else}
            <img src={thumb(e.path, 480)} alt="" loading="lazy" />
            {#if e.kind === 'video'}<span class="badge"><Icon name="play" size="1.25rem" stroke={2} /></span>{/if}
            <span class="name file">{e.name}</span>
          {/if}
        </button>
      {/each}
    </div>
  {/if}

  {#if viewer !== null && images[viewer]}
    <div class="viewer" transition:fade={{ duration: 250 }}>
      {#key images[viewer].path}
        <img class="photo" src={thumb(images[viewer].path, screenW)} alt={images[viewer].name} transition:fade={{ duration: 600 }} />
      {/key}
      {#if infoVisible}
        <div class="info" transition:fade={{ duration: 300 }}>
          <span class="nm">{images[viewer].name}</span>
          <span class="num">{viewer + 1} / {images.length}</span>
          <span class="hint">{playingShow ? 'Slideshow · OK to pause' : 'OK: slideshow · ←/→: browse'}</span>
        </div>
      {/if}
    </div>
  {/if}
</div>

<style>
  .browse {
    position: absolute;
    inset: 0;
    padding: 3.5rem 5rem 0;
    display: flex;
    flex-direction: column;
    gap: 2rem;
  }
  header {
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
  }
  .crumbs {
    font-size: 2.75rem;
    font-weight: 600;
    letter-spacing: -0.03em;
    color: var(--text-3);
    display: flex;
    gap: 0.75rem;
    flex-wrap: wrap;
  }
  .crumbs .last {
    color: var(--text);
  }
  .sep {
    color: var(--text-4);
  }
  .grid {
    flex: 1;
    min-height: 0;
    display: grid;
    grid-template-columns: repeat(5, minmax(0, 1fr));
    grid-auto-rows: max-content;
    gap: 1.5rem;
    margin: 0 -1rem;
    padding: 0.75rem 1rem 3rem;
  }
  .item {
    position: relative;
    aspect-ratio: 16 / 10;
    padding: 0;
    border: 0;
    border-radius: var(--r-4);
    overflow: hidden;
    background: var(--surface);
    color: var(--text);
    display: flex;
    align-items: flex-end;
    outline: 2px solid transparent;
    outline-offset: 4px;
    transition: outline-color var(--t-fast) var(--ease);
  }
  .item:global(.focused) {
    outline-color: var(--accent);
  }
  .item img {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    object-fit: cover;
  }
  .name {
    position: relative;
    width: 100%;
    display: flex;
    gap: 0.5rem;
    align-items: center;
    padding: 2rem 1rem 0.875rem;
    font-size: 1.0625rem;
    font-weight: 600;
    background: linear-gradient(180deg, transparent, rgba(0, 0, 0, 0.7));
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .name.file {
    opacity: 0;
    transition: opacity var(--t-fast) var(--ease);
  }
  .item:global(.focused) .name.file {
    opacity: 1;
  }
  .badge {
    position: absolute;
    left: 50%;
    top: 50%;
    transform: translate(-50%, -50%);
    width: 3rem;
    height: 3rem;
    border-radius: 50%;
    background: rgba(0, 0, 0, 0.55);
    display: flex;
    align-items: center;
    justify-content: center;
  }
  .empty {
    font-size: 1.375rem;
    color: var(--text-3);
  }
  .viewer {
    position: absolute;
    inset: 0;
    background: #000;
  }
  .photo {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    object-fit: contain;
  }
  .info {
    position: absolute;
    left: 0;
    right: 0;
    bottom: 0;
    padding: 4rem 5rem 2.5rem;
    display: flex;
    gap: 1.5rem;
    align-items: baseline;
    background: linear-gradient(180deg, transparent, rgba(0, 0, 0, 0.7));
  }
  .nm {
    font-size: 1.375rem;
    font-weight: 600;
  }
  .info .num {
    color: var(--text-2);
  }
  .hint {
    margin-left: auto;
    font-size: 1rem;
    color: var(--text-3);
  }
</style>
