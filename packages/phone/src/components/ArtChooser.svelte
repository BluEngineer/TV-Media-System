<script lang="ts">
  // Choose a game's art from SteamGridDB on the phone: box art first, backdrop and logo
  // too, with "Wrong game?" chips for another match (remembered). Tap an image to use it.
  import { onMount } from 'svelte';
  import { fly } from 'svelte/transition';
  import type { ArtOption, GameArtKind, GameArtOptions, GameTile } from '@tvos/shared';
  import { Icon, type AgentClient } from '@tvos/ui';
  import { buzz } from '../lib/press';

  interface Props {
    game: GameTile;
    client: AgentClient;
    onclose: (message?: string) => void;
  }

  let { game, client, onclose }: Props = $props();

  const KINDS: { id: GameArtKind; name: string }[] = [
    { id: 'cover', name: 'Box art' },
    { id: 'hero', name: 'Backdrop' },
    { id: 'logo', name: 'Logo' },
  ];

  let kind = $state<GameArtKind>('cover');
  let sgdbId = $state<number | null>(null);
  let data = $state<GameArtOptions | null>(null);
  let options = $state<ArtOption[]>([]);
  let page = $state(0);
  let loading = $state(true);
  let error = $state<string | null>(null);
  let busy = $state<number | null>(null);
  let seq = 0;

  async function load(more = false): Promise<void> {
    const my = ++seq;
    loading = true;
    error = null;
    const p = more ? page + 1 : 0;
    try {
      const q = `kind=${kind}&page=${p}${sgdbId ? `&sgdb=${sgdbId}` : ''}`;
      const r = await client.api<GameArtOptions>(`/api/gaming/games/${encodeURIComponent(game.id)}/art-options?${q}`);
      if (my !== seq) return;
      data = r;
      sgdbId = r.sgdbId;
      options = more ? [...options, ...r.options] : r.options;
      page = p;
    } catch (e) {
      if (my === seq) error = (e as Error).message;
    } finally {
      if (my === seq) loading = false;
    }
  }

  function setKind(k: GameArtKind): void {
    if (k === kind) return;
    kind = k;
    options = [];
    void load();
  }

  function setMatch(id: number): void {
    if (id === sgdbId) return;
    sgdbId = id;
    options = [];
    void load();
  }

  async function use(o: ArtOption): Promise<void> {
    if (busy) return;
    buzz();
    busy = o.id;
    try {
      await client.api(`/api/gaming/games/${encodeURIComponent(game.id)}/art-pick`, { method: 'POST', json: { kind, url: o.url, sgdbId } });
      onclose(`${KINDS.find((k) => k.id === kind)?.name} changed`);
    } catch (e) {
      error = (e as Error).message;
    } finally {
      busy = null;
    }
  }

  onMount(() => void load());
</script>

<div class="chooser" role="dialog" aria-label="Choose art" transition:fly={{ y: 40, duration: 200 }}>
  <header>
    <button class="x" aria-label="Close" onclick={() => onclose()}><Icon name="close" size="1.25rem" /></button>
    <div>
      <div class="h-label">Choose art · SteamGridDB</div>
      <div class="name">{game.name}</div>
    </div>
  </header>
  <div class="tabs">
    {#each KINDS as k (k.id)}
      <button class="tab" class:active={kind === k.id} onclick={() => setKind(k.id)}>{k.name}</button>
    {/each}
  </div>
  {#if data && data.matches.length > 1}
    <div class="matches">
      <span class="muted">Wrong game?</span>
      {#each data.matches.slice(0, 6) as m (m.id)}
        <button class="chip" class:active={m.id === sgdbId} onclick={() => setMatch(m.id)}>{m.name}{m.year ? ` (${m.year})` : ''}</button>
      {/each}
    </div>
  {/if}

  <div class="grid {kind}">
    {#each options as o (o.id)}
      <button class="opt" class:inuse={data?.current === o.url} class:busy={busy === o.id} onclick={() => use(o)} aria-label="Use this image">
        <img src={o.thumb} alt="" loading="lazy" />
        {#if data?.current === o.url}<i class="tag">In use</i>{/if}
      </button>
    {/each}
  </div>
  {#if error}<p class="err">{error}</p>{/if}
  {#if loading}<p class="muted">Looking on SteamGridDB…</p>{/if}
  {#if !loading && !error && !options.length}<p class="muted">Nothing of this kind for this game.</p>{/if}
  {#if data?.more && !loading}<button class="pbtn" onclick={() => load(true)}>More</button>{/if}
</div>

<style>
  .chooser {
    position: fixed;
    inset: 0;
    z-index: 30;
    overflow-y: auto;
    background: var(--bg);
    padding: calc(0.75rem + env(safe-area-inset-top)) 1rem calc(1.5rem + env(safe-area-inset-bottom));
    display: flex;
    flex-direction: column;
    gap: 0.875rem;
  }
  header {
    display: flex;
    align-items: center;
    gap: 0.75rem;
  }
  .x {
    width: 2.5rem;
    height: 2.5rem;
    border-radius: 50%;
    border: 1px solid var(--line-strong);
    background: transparent;
    color: var(--text);
    display: grid;
    place-items: center;
    flex-shrink: 0;
  }
  .name {
    font-size: 1.125rem;
    font-weight: 600;
  }
  .tabs,
  .matches {
    display: flex;
    gap: 0.375rem;
    flex-wrap: wrap;
    align-items: center;
  }
  .tab,
  .chip {
    height: 2.25rem;
    padding: 0 0.875rem;
    border-radius: 999px;
    border: 1px solid var(--line-strong);
    background: transparent;
    color: var(--text-2);
    font-size: 0.875rem;
    font-weight: 600;
  }
  .chip {
    height: 2rem;
    font-size: 0.8125rem;
    font-weight: 500;
  }
  .tab.active,
  .chip.active {
    border-color: var(--accent);
    color: var(--text);
  }
  .muted {
    margin: 0;
    font-size: 0.8125rem;
    color: var(--text-3);
  }
  .grid {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 0.5rem;
  }
  .grid.hero {
    grid-template-columns: minmax(0, 1fr);
  }
  .grid.logo {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .opt {
    position: relative;
    aspect-ratio: 2 / 3;
    padding: 0;
    border: 2px solid transparent;
    border-radius: var(--r-2);
    overflow: hidden;
    background: var(--surface);
  }
  .grid.hero .opt {
    aspect-ratio: 96 / 31;
  }
  .grid.logo .opt {
    aspect-ratio: 16 / 9;
    background: repeating-conic-gradient(#1a1b20 0 25%, #121317 0 50%) 0 0 / 1rem 1rem;
  }
  .opt.inuse {
    border-color: var(--accent);
  }
  .opt.busy {
    opacity: 0.5;
  }
  .opt img {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    object-fit: cover;
  }
  .grid.logo .opt img {
    object-fit: contain;
    padding: 0.5rem;
    box-sizing: border-box;
  }
  .tag {
    position: absolute;
    left: 0.375rem;
    top: 0.375rem;
    padding: 0.0625rem 0.375rem;
    border-radius: var(--r-1);
    background: var(--accent);
    color: #08090b;
    font-style: normal;
    font-size: 0.625rem;
    font-weight: 700;
    letter-spacing: 0.08em;
    text-transform: uppercase;
  }
  .err {
    margin: 0;
    font-size: 0.875rem;
    color: #ffb4aa;
  }
</style>
