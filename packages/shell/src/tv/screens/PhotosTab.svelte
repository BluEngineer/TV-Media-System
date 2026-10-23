<script lang="ts">
  import { onMount } from 'svelte';
  import { focusable, Icon, type AgentClient } from '@tvos/ui';

  interface Props {
    client: AgentClient;
    onopen: (screen: Record<string, unknown> & { name: string }) => void;
  }

  interface Entry {
    name: string;
    path: string;
    kind: 'folder' | 'image' | 'video';
    cover?: string | null;
  }

  let { client, onopen }: Props = $props();
  let roots = $state<{ index: number; name: string; entries: Entry[] }[]>([]);
  let loading = $state(true);
  let error = $state<string | null>(null);

  onMount(async () => {
    try {
      const r = await client.api<{ roots: { index: number; name: string }[] }>('/api/media/photos/roots');
      const out = [];
      for (const root of r.roots) {
        const list = await client.api<{ entries: Entry[] }>(`/api/media/photos/list?root=${root.index}&path=`).catch(() => ({ entries: [] }));
        out.push({ ...root, entries: list.entries.filter((e) => e.kind === 'folder') });
      }
      roots = out;
    } catch (e) {
      error = (e as Error).message;
    } finally {
      loading = false;
    }
  });

  const thumb = (root: number, path: string) => `/media/photos/thumb?root=${root}&path=${encodeURIComponent(path)}&w=640`;
</script>

<div class="tab scroller">
  {#if loading}
    <p class="empty">Loading albums…</p>
  {:else if error}
    <p class="empty">{error}</p>
  {:else if !roots.length}
    <p class="empty">No photo folders yet. Add your NAS photo share in Advanced Settings → Media.</p>
  {:else}
    {#each roots as root (root.index)}
      <section>
        <div class="head">
          <h2 class="section-title">{root.name}</h2>
          <button class="tv-btn small" use:focusable={{ group: 'p-root-' + root.index, onSelect: () => onopen({ name: 'browse', kind: 'photos', root: root.index, path: '', slideshow: true }) }}>Slideshow</button>
        </div>
        <div class="grid">
          <button class="album all" use:focusable={{ group: 'p-albums-' + root.index, autofocus: root.index === 0, onSelect: () => onopen({ name: 'browse', kind: 'photos', root: root.index, path: '' }) }}>
            <Icon name="photos" size="2.25rem" stroke={1.5} />
            <span class="name">All of {root.name}</span>
          </button>
          {#each root.entries as e (e.path)}
            <button class="album" use:focusable={{ group: 'p-albums-' + root.index, onSelect: () => onopen({ name: 'browse', kind: 'photos', root: root.index, path: e.path }) }}>
              {#if e.cover}<img src={thumb(root.index, e.cover)} alt="" loading="lazy" />{/if}
              <span class="name">{e.name}</span>
            </button>
          {/each}
        </div>
      </section>
    {/each}
  {/if}
</div>

<style>
  .tab {
    flex: 1;
    min-height: 0;
    margin: 2.5rem -5rem 0 -1rem;
    padding: 0.5rem 5rem 2rem 1rem;
    display: flex;
    flex-direction: column;
    gap: 2.5rem;
  }
  section {
    display: flex;
    flex-direction: column;
    gap: 1.125rem;
  }
  .head {
    display: flex;
    align-items: center;
    gap: 1.5rem;
  }
  .small {
    height: 2.5rem;
    padding: 0 1.25rem;
    font-size: 1rem;
  }
  .grid {
    display: grid;
    grid-template-columns: repeat(5, minmax(0, 1fr));
    gap: 1.5rem;
  }
  .album {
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
  .album:global(.focused) {
    outline-color: var(--accent);
  }
  .album.all {
    flex-direction: column;
    align-items: flex-start;
    justify-content: space-between;
    padding: 1.25rem;
    border: 1px solid var(--line-strong);
  }
  img {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    object-fit: cover;
  }
  .name {
    position: relative;
    width: 100%;
    padding: 2rem 1rem 0.875rem;
    text-align: left;
    font-size: 1.125rem;
    font-weight: 600;
    background: linear-gradient(180deg, transparent, rgba(0, 0, 0, 0.65));
  }
  .all .name {
    padding: 0;
    background: none;
  }
  .empty {
    margin: 0;
    font-size: 1.25rem;
    color: var(--text-3);
  }
</style>
