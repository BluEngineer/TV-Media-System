<script lang="ts">
  import { onMount } from 'svelte';
  import type { ContinueItem, TvState } from '@tvos/shared';
  import { focusable, Icon, type AgentClient } from '@tvos/ui';
  import CwCard from '../components/CwCard.svelte';

  interface Props {
    s: TvState;
    client: AgentClient;
    onopen: (screen: Record<string, unknown> & { name: string }) => void;
    onresume: (item: ContinueItem) => void;
  }

  let { s, client, onopen, onresume }: Props = $props();
  let roots = $state<{ index: number; name: string }[]>([]);

  onMount(async () => {
    try {
      roots = (await client.api<{ roots: { index: number; name: string }[] }>('/api/media/videos/roots')).roots;
    } catch {
      roots = [];
    }
  });

  function viewers(n: number): string {
    return n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n);
  }
</script>

<div class="tab scroller">
  {#if s.player.active}
    <section>
      <h2 class="section-title">Playing</h2>
      <div class="playing">
        <Icon name="film" size="1.5rem" />
        <span>{s.player.title || 'Video'}</span>
        <button class="tv-btn" use:focusable={{ group: 'm-player', autofocus: true, onSelect: () => client.send({ t: 'player.command', command: 'toggle' }) }}>
          {s.player.paused ? 'Resume' : 'Pause'}
        </button>
        <button class="tv-btn" use:focusable={{ group: 'm-player', onSelect: () => client.send({ t: 'player.command', command: 'stop' }) }}>Stop</button>
      </div>
    </section>
  {/if}

  {#if s.continueWatching.length}
    <section>
      <h2 class="section-title">Continue watching</h2>
      <div class="row">
        {#each s.continueWatching as item (item.id)}
          <CwCard {item} group="m-cw" onselect={onresume} />
        {/each}
      </div>
    </section>
  {/if}

  <section>
    <h2 class="section-title">Live on Twitch</h2>
    {#if s.integrations.twitchLive.length}
      <div class="row">
        {#each s.integrations.twitchLive as ch (ch.userLogin)}
          <article class="stream">
            <button class="thumb" aria-label={ch.userName} use:focusable={{ group: 'm-twitch', onSelect: () => onopen({ name: 'twitch', channel: ch.userLogin }) }}>
              {#if ch.thumbnail}<img src={ch.thumbnail} alt="" loading="lazy" />{/if}
              <span class="live">Live</span>
              <span class="viewers num">{viewers(ch.viewers)}</span>
            </button>
            <div class="title">{ch.userName}</div>
            <div class="meta">{ch.title}</div>
          </article>
        {/each}
      </div>
    {:else}
      <p class="empty">{s.integrations.twitch === 'connected' ? 'Nobody you follow is live.' : 'Connect Twitch in Advanced Settings → Integrations.'}</p>
    {/if}
  </section>

  <section>
    <h2 class="section-title">Videos</h2>
    {#if roots.length}
      <div class="row">
        {#each roots as r (r.index)}
          <button class="folder" use:focusable={{ group: 'm-videos', onSelect: () => onopen({ name: 'browse', kind: 'videos', root: r.index, path: '' }) }}>
            <Icon name="folder" size="2.25rem" stroke={1.5} />
            <span>{r.name}</span>
          </button>
        {/each}
      </div>
    {:else}
      <p class="empty">Add a video folder from your NAS in Advanced Settings → Media.</p>
    {/if}
  </section>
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
  .row {
    display: flex;
    gap: 1.375rem;
    flex-wrap: nowrap;
  }
  .stream {
    width: 21rem;
    flex-shrink: 0;
    display: flex;
    flex-direction: column;
    gap: 0.625rem;
  }
  .thumb {
    position: relative;
    height: 11.8125rem;
    padding: 0;
    border: 0;
    border-radius: var(--r-3);
    overflow: hidden;
    background: #1b1530;
    outline: 2px solid transparent;
    outline-offset: 4px;
    transition: outline-color var(--t-fast) var(--ease);
  }
  .thumb:global(.focused) {
    outline-color: var(--accent);
  }
  .thumb img {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    object-fit: cover;
  }
  .live {
    position: absolute;
    left: 0.75rem;
    top: 0.75rem;
    padding: 0.125rem 0.5rem;
    border-radius: var(--r-1);
    background: #e5484d;
    color: #fff;
    font-size: 0.8125rem;
    font-weight: 600;
    letter-spacing: 0.08em;
    text-transform: uppercase;
  }
  .viewers {
    position: absolute;
    right: 0.75rem;
    bottom: 0.625rem;
    font-size: 0.875rem;
    color: #fff;
    text-shadow: 0 1px 6px rgba(0, 0, 0, 0.8);
  }
  .title {
    font-size: 1.1875rem;
    font-weight: 600;
  }
  .meta {
    margin-top: -0.25rem;
    font-size: 0.9375rem;
    color: var(--text-3);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .folder {
    width: 15rem;
    height: 9rem;
    flex-shrink: 0;
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    justify-content: space-between;
    padding: 1.25rem;
    border-radius: var(--r-4);
    border: 1px solid var(--line-strong);
    background: var(--surface);
    color: var(--text);
    font-size: 1.125rem;
    font-weight: 600;
    outline: 2px solid transparent;
    outline-offset: 4px;
  }
  .folder:global(.focused) {
    outline-color: var(--accent);
  }
  .playing {
    display: flex;
    align-items: center;
    gap: 1.25rem;
    font-size: 1.25rem;
  }
  .empty {
    margin: 0;
    font-size: 1.125rem;
    color: var(--text-3);
  }
</style>
