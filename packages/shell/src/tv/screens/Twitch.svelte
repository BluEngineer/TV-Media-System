<script lang="ts">
  // Twitch (§5.10): followed live channels; playback via the official embed
  // player (its `parent` must match the host serving this page).
  import { onMount } from 'svelte';
  import { fade } from 'svelte/transition';
  import type { TvState } from '@tvos/shared';
  import { focusable } from '@tvos/ui';
  import { pushHandler } from '../lib/nav';

  interface Props {
    s: TvState;
    channel?: string;
    notify: (t: string) => void;
  }

  let { s, channel, notify }: Props = $props();
  let playing = $state<string | null>(null);
  let showName = $state(true);
  let nameTimer: ReturnType<typeof setTimeout> | undefined;

  const live = $derived(s.integrations.twitchLive);
  const current = $derived(live.find((l) => l.userLogin === playing));

  function play(login: string): void {
    playing = login;
    showName = true;
    clearTimeout(nameTimer);
    nameTimer = setTimeout(() => (showName = false), 4000);
  }

  function embed(login: string): string {
    const parent = location.hostname || 'localhost';
    return `https://player.twitch.tv/?channel=${encodeURIComponent(login)}&parent=${encodeURIComponent(parent)}&autoplay=true&muted=false`;
  }

  function viewers(n: number): string {
    return n >= 1000 ? `${(n / 1000).toFixed(1)}k watching` : `${n} watching`;
  }

  onMount(() => {
    if (channel) play(channel);
    if (location.protocol !== 'https:' && location.hostname !== 'localhost') notify('Twitch embeds need the page on localhost or HTTPS');
    return pushHandler((a) => {
      if (!playing) return false;
      if (a === 'back') {
        playing = null;
        return true;
      }
      if (a === 'left' || a === 'right') {
        const i = live.findIndex((l) => l.userLogin === playing);
        const next = live[(i + (a === 'right' ? 1 : live.length - 1)) % live.length];
        if (next) play(next.userLogin);
        return true;
      }
      showName = true;
      clearTimeout(nameTimer);
      nameTimer = setTimeout(() => (showName = false), 3000);
      return true;
    });
  });
</script>

{#if playing}
  <div class="player">
    <iframe title="Twitch player" src={embed(playing)} allow="autoplay; fullscreen; encrypted-media" allowfullscreen tabindex="-1"></iframe>
    {#if showName}
      <div class="overlay" transition:fade={{ duration: 300 }}>
        <span class="live">Live</span>
        <span class="name">{current?.userName ?? playing}</span>
        <span class="title">{current?.title ?? ''}</span>
        <span class="hint">Left / right: other channels · Back: list</span>
      </div>
    {/if}
  </div>
{:else}
  <div class="page">
    <div class="eyebrow">Twitch</div>
    <h1>Following</h1>
    {#if live.length}
      <div class="grid">
        {#each live as ch, i (ch.userLogin)}
          <button class="card" use:focusable={{ group: 'twitch', autofocus: i === 0, onSelect: () => play(ch.userLogin) }} onclick={() => play(ch.userLogin)}>
            <div class="thumb">
              {#if ch.thumbnail}<img src={ch.thumbnail} alt="" loading="lazy" />{/if}
              <span class="live">Live</span>
              <span class="viewers num">{viewers(ch.viewers)}</span>
            </div>
            <div class="name">{ch.userName}</div>
            <div class="title">{ch.title}</div>
            <div class="game">{ch.game}</div>
          </button>
        {/each}
      </div>
    {:else}
      <p class="empty">
        {s.integrations.twitch === 'connected' || s.integrations.twitch === 'mock'
          ? 'Nobody you follow is live right now.'
          : 'Connect your Twitch account in Advanced Settings → Integrations to see followed channels.'}
      </p>
    {/if}
  </div>
{/if}

<style>
  .player {
    position: absolute;
    inset: 0;
    background: #000;
  }
  iframe {
    width: 100%;
    height: 100%;
    border: 0;
  }
  .overlay {
    position: absolute;
    left: 0;
    right: 0;
    top: 0;
    padding: 2.5rem 4rem 4rem;
    display: flex;
    align-items: baseline;
    gap: 1rem;
    background: linear-gradient(180deg, rgba(0, 0, 0, 0.75), transparent);
    pointer-events: none;
  }
  .overlay .name {
    font-size: 1.75rem;
    font-weight: 600;
  }
  .overlay .title {
    font-size: 1.25rem;
    color: var(--text-2);
    flex: 1;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .hint {
    font-size: 0.9375rem;
    color: var(--text-3);
  }
  .page {
    position: absolute;
    inset: 0;
    padding: 3.5rem 5rem;
    display: flex;
    flex-direction: column;
    gap: 1rem;
    overflow: auto;
  }
  h1 {
    margin: 0 0 1.5rem;
    font-size: 4.5rem;
    font-weight: 600;
    letter-spacing: -0.04em;
  }
  .grid {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 2rem 1.5rem;
  }
  .card {
    all: unset;
    cursor: pointer;
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
    min-width: 0;
  }
  .thumb {
    position: relative;
    aspect-ratio: 16 / 9;
    border-radius: var(--r-3);
    overflow: hidden;
    background: #1b1530;
    outline: 2px solid transparent;
    outline-offset: 4px;
    transition: outline-color var(--t-fast) var(--ease);
  }
  .card:global(.focused) .thumb {
    outline-color: var(--accent);
  }
  .thumb img {
    width: 100%;
    height: 100%;
    object-fit: cover;
    display: block;
  }
  .live {
    padding: 0.125rem 0.5rem;
    border-radius: var(--r-1);
    background: #e5484d;
    color: #fff;
    font-size: 0.8125rem;
    font-weight: 600;
    letter-spacing: 0.08em;
    text-transform: uppercase;
  }
  .thumb .live {
    position: absolute;
    left: 0.75rem;
    top: 0.75rem;
  }
  .viewers {
    position: absolute;
    right: 0.75rem;
    bottom: 0.625rem;
    font-size: 0.875rem;
    text-shadow: 0 1px 6px rgba(0, 0, 0, 0.8);
  }
  .card .name {
    font-size: 1.25rem;
    font-weight: 600;
    margin-top: 0.375rem;
  }
  .card .title {
    font-size: 1rem;
    color: var(--text-2);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .game {
    font-size: 0.875rem;
    color: var(--text-3);
  }
  .empty {
    font-size: 1.375rem;
    color: var(--text-3);
    max-width: 50rem;
  }
</style>
