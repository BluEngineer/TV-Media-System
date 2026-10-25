<script lang="ts">
  // Choose a game's art on the TV from SteamGridDB: box art first (the library's portrait
  // tiles), backdrop and logo too. "Wrong game?" chips switch to another SteamGridDB match;
  // the one picked from is remembered. OK uses an image, Back closes.
  import { onMount, tick } from 'svelte';
  import { fade } from 'svelte/transition';
  import type { ArtOption, GameArtKind, GameArtOptions, GameTile } from '@tvos/shared';
  import { focus, focusable, focusLayer, releaseLayer, type AgentClient } from '@tvos/ui';

  interface Props {
    game: GameTile;
    client: AgentClient;
    onclose: () => void;
    notify: (t: string) => void;
  }

  let { game, client, onclose, notify }: Props = $props();

  const KINDS: { id: GameArtKind; name: string }[] = [
    { id: 'cover', name: 'Box art' },
    { id: 'hero', name: 'Backdrop' },
    { id: 'logo', name: 'Logo' },
  ];

  let root: HTMLElement | undefined = $state();
  let kind = $state<GameArtKind>('cover');
  let sgdbId = $state<number | null>(null);
  let data = $state<GameArtOptions | null>(null);
  let options = $state<ArtOption[]>([]);
  let page = $state(0);
  let loading = $state(true);
  let error = $state<string | null>(null);
  let busy = $state(false);
  let seq = 0;

  function close(): void {
    releaseLayer(root);
    onclose();
  }

  const back = () => (close(), true);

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
      if (!more) {
        // Land on the image in use (or the first), not on the tabs.
        await tick();
        const at = r.options.find((o) => o.url === r.current) ?? r.options[0];
        if (at) focus.focusById(`art:${at.id}`);
      }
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
    busy = true;
    try {
      await client.api(`/api/gaming/games/${encodeURIComponent(game.id)}/art-pick`, { method: 'POST', json: { kind, url: o.url, sgdbId } });
      notify(`${KINDS.find((k) => k.id === kind)?.name} changed for ${game.name}`);
      close();
    } catch (e) {
      notify((e as Error).message);
    } finally {
      busy = false;
    }
  }

  const STYLE: Record<string, string> = { alternate: '', blurred: 'Blurred', white_logo: 'White logo', material: 'Material', no_logo: 'No logo' };

  onMount(() => void load());
</script>

<div class="picker" bind:this={root} use:focusLayer transition:fade={{ duration: 160 }}>
  <header>
    <div class="title">
      <span class="eyebrow">Choose art · SteamGridDB</span>
      <h2>{game.name}</h2>
    </div>
    <nav>
      {#each KINDS as k (k.id)}
        <button class="tab" class:active={kind === k.id} use:focusable={{ group: 'art-kinds', onSelect: () => setKind(k.id), onBack: back }} onclick={() => setKind(k.id)}>{k.name}</button>
      {/each}
    </nav>
  </header>

  {#if data && data.matches.length > 1}
    <div class="matches">
      <span class="muted">Wrong game?</span>
      {#each data.matches.slice(0, 6) as m (m.id)}
        <button class="chip" class:active={m.id === sgdbId} use:focusable={{ group: 'art-matches', onSelect: () => setMatch(m.id), onBack: back }} onclick={() => setMatch(m.id)}>
          {m.name}{m.year ? ` (${m.year})` : ''}
        </button>
      {/each}
    </div>
  {/if}

  <div class="grid scroller {kind}">
    {#each options as o, i (o.id)}
      {@const inUse = data?.current === o.url}
      <button
        class="opt"
        class:inuse={inUse}
        aria-label={`Image ${i + 1}`}
        use:focusable={{ group: 'art-grid', id: `art:${o.id}`, onSelect: () => use(o), onBack: back }}
        onclick={() => use(o)}
      >
        <img src={o.thumb} alt="" loading="lazy" />
        {#if inUse}<i class="tag">In use</i>{:else if o.style && STYLE[o.style]}<i class="tag dim">{STYLE[o.style]}</i>{/if}
      </button>
    {/each}
    {#if data?.more && !loading}
      <button class="opt more" use:focusable={{ group: 'art-grid', onSelect: () => load(true), onBack: back }} onclick={() => load(true)}>More</button>
    {/if}
  </div>

  <footer>
    {#if error}
      <span class="err">{error}</span>
      <button class="tv-btn" use:focusable={{ group: 'art-foot', autofocus: true, onSelect: close, onBack: back }} onclick={close}>Close</button>
    {:else if loading}
      <span class="muted">Looking on SteamGridDB…</span>
    {:else if !options.length}
      <span class="muted">No {KINDS.find((k) => k.id === kind)?.name.toLowerCase()} for this game{data && data.matches.length > 1 ? ': try another match above' : ''}.</span>
      <button class="tv-btn" use:focusable={{ group: 'art-foot', autofocus: true, onSelect: close, onBack: back }} onclick={close}>Close</button>
    {:else}
      <span class="muted">{busy ? 'Saving…' : 'OK uses the image · Back closes'}</span>
    {/if}
  </footer>
</div>

<style>
  .picker {
    position: fixed;
    inset: 0;
    z-index: 20;
    display: flex;
    flex-direction: column;
    gap: 1.25rem;
    padding: 3rem 5rem 2rem;
    background: rgba(6, 7, 9, 0.94);
  }
  header {
    display: flex;
    align-items: flex-end;
    justify-content: space-between;
    gap: 2rem;
  }
  h2 {
    margin: 0.375rem 0 0;
    font-size: 2.75rem;
    font-weight: 600;
    letter-spacing: -0.03em;
  }
  nav {
    display: flex;
    gap: 0.75rem;
  }
  .tab,
  .chip {
    height: 3rem;
    padding: 0 1.25rem;
    border-radius: 999px;
    border: 1px solid var(--line-strong);
    background: transparent;
    color: var(--text-2);
    font-size: 1.125rem;
    font-weight: 600;
  }
  .chip {
    height: 2.5rem;
    font-size: 1rem;
    font-weight: 500;
  }
  .tab.active,
  .chip.active {
    color: var(--white);
    border-color: var(--text-2);
    background: rgba(236, 238, 242, 0.08);
  }
  .tab:global(.focused),
  .chip:global(.focused) {
    border-color: var(--accent);
    color: var(--white);
  }
  .matches {
    display: flex;
    align-items: center;
    gap: 0.75rem;
    flex-wrap: wrap;
  }
  .grid {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    display: grid;
    grid-template-columns: repeat(7, minmax(0, 1fr));
    align-content: start;
    gap: 1.5rem 1.25rem;
    margin: 0 -1rem;
    padding: 0.75rem 1rem 1.5rem;
  }
  .grid.hero {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }
  .grid.logo {
    grid-template-columns: repeat(4, minmax(0, 1fr));
  }
  .opt {
    position: relative;
    aspect-ratio: 2 / 3;
    padding: 0;
    border: 0;
    border-radius: var(--r-3);
    overflow: hidden;
    background: #14161c;
    outline: 2px solid transparent;
    outline-offset: 4px;
    transition:
      outline-color var(--t-fast) var(--ease),
      transform var(--t-fast) var(--ease);
  }
  .grid.hero .opt {
    aspect-ratio: 96 / 31;
  }
  .grid.logo .opt {
    aspect-ratio: 16 / 9;
    background: repeating-conic-gradient(#1a1b20 0 25%, #121317 0 50%) 0 0 / 1.5rem 1.5rem;
  }
  .opt:global(.focused) {
    outline-color: var(--accent);
    transform: scale(1.04);
  }
  .opt.inuse {
    outline-color: rgba(236, 238, 242, 0.45);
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
    padding: 1rem;
    box-sizing: border-box;
  }
  .more {
    color: var(--text);
    font-size: 1.25rem;
    font-weight: 600;
    border: 1px dashed var(--line-strong);
  }
  .tag {
    position: absolute;
    left: 0.5rem;
    top: 0.5rem;
    padding: 0.125rem 0.5rem;
    border-radius: var(--r-1);
    background: var(--accent);
    color: #08090b;
    font-style: normal;
    font-size: 0.75rem;
    font-weight: 700;
    letter-spacing: 0.08em;
    text-transform: uppercase;
  }
  .tag.dim {
    background: rgba(8, 9, 11, 0.75);
    color: var(--text-2);
  }
  footer {
    display: flex;
    align-items: center;
    gap: 1.5rem;
    min-height: 3.625rem;
    font-size: 1.125rem;
  }
  .muted {
    color: var(--text-3);
  }
  .err {
    color: #ffb4aa;
  }
</style>
