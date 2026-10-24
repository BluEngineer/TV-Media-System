<script lang="ts">
  // Decor (§5.14, §5.15): the scene that plays now (your pick, or what the rules
  // choose), start ambient mode, or pick a scene yourself (OK on a card; "Automatic"
  // goes back to the rules). Scenes, playlists, wallpapers and rules are edited in
  // Advanced Settings → Decor and from the phone.
  import type { TvState } from '@tvos/shared';
  import { focusable, type AgentClient } from '@tvos/ui';
  import { openAdmin } from '../lib/bridge';

  interface Props {
    s: TvState;
    client: AgentClient;
    notify: (t: string) => void;
  }

  let { s, client, notify }: Props = $props();

  async function start(sceneId?: string): Promise<void> {
    try {
      await client.request({ t: 'decor.start', sceneId });
    } catch (e) {
      notify((e as Error).message);
    }
  }

  async function choose(sceneId: string | null): Promise<void> {
    try {
      await client.request({ t: 'decor.choose', sceneId });
    } catch (e) {
      notify((e as Error).message);
    }
  }

  const chosen = $derived(s.decor.suggested?.chosen ?? false);

  const ctxLine = $derived.by(() => {
    const c = s.decor.context;
    if (!c) return '';
    const parts = [c.season, c.sun === 'golden' ? 'golden hour' : c.sun, c.weather ?? null, ...c.holidays].filter(Boolean);
    return parts.join(' · ');
  });

  /** Built-in-only scenes have no thumbnail: give them a quiet gradient. */
  function fallback(id: string): string {
    let h = 0;
    for (const ch of id) h = (h * 31 + ch.charCodeAt(0)) % 360;
    return `linear-gradient(135deg, hsl(${h} 45% 22%), hsl(${(h + 60) % 360} 50% 12%))`;
  }
</script>

<div class="tab scroller">
  <section class="top">
    <div class="eyebrow">Decor{ctxLine ? ` · ${ctxLine}` : ''}</div>
    <h1>{s.decor.suggested?.sceneName ?? 'Decor'}</h1>
    <p>
      {#if chosen}Your pick; it stays until you choose another scene or Automatic.{:else if s.decor.suggested?.rule}Picked by the rule “{s.decor.suggested.rule}”.{:else}The default scene; no rule matches right now.{/if}
      {s.decor.idle.enabled ? `Starts by itself after ${s.decor.idle.minutes} minutes without input.` : 'Idle start is off.'}
    </p>
    <div class="buttons">
      <button class="tv-btn primary" use:focusable={{ group: 'decor-top', autofocus: true, onSelect: () => start() }} onclick={() => start()}>Start decor</button>
      {#if chosen}<button class="tv-btn" use:focusable={{ group: 'decor-top', onSelect: () => choose(null) }} onclick={() => choose(null)}>Back to automatic</button>{/if}
      <button class="tv-btn" use:focusable={{ group: 'decor-top', onSelect: openAdmin }} onclick={openAdmin}>Edit in Decor Studio</button>
    </div>
  </section>

  <section>
    <h2 class="section-title">Choose a scene</h2>
    <div class="grid">
      <button class="scene" class:picked={!chosen} use:focusable={{ group: 'decor-scenes', onSelect: () => choose(null) }} onclick={() => choose(null)}>
        <span class="art auto"><span>Automatic</span><small>by time, weather &amp; season</small></span>
        <span class="name">Automatic{#if !chosen}<i>selected</i>{/if}</span>
      </button>
      {#each s.decor.scenes as sc (sc.id)}
        {@const picked = chosen && sc.id === s.decor.suggested?.sceneId}
        <button class="scene" class:picked use:focusable={{ group: 'decor-scenes', onSelect: () => choose(sc.id) }} onclick={() => choose(sc.id)}>
          <span class="art" style:background={sc.thumb ? `center / cover no-repeat url("${sc.thumb}")` : fallback(sc.id)}></span>
          <span class="name">{sc.name}{#if picked}<i>selected</i>{:else if !chosen && sc.id === s.decor.suggested?.sceneId}<i class="dim">now</i>{/if}</span>
        </button>
      {/each}
    </div>
  </section>
</div>

<style>
  .tab {
    flex: 1;
    min-height: 0;
    margin: 0 -5rem 0 -1rem;
    padding: 0 5rem 2rem 1rem;
    display: flex;
    flex-direction: column;
    gap: 2.5rem;
  }
  .top {
    margin-top: 4rem;
    max-width: 60rem;
    display: flex;
    flex-direction: column;
    gap: 1.125rem;
  }
  h1 {
    margin: 0;
    font-size: 5.5rem;
    line-height: 0.95;
    font-weight: 600;
    letter-spacing: -0.045em;
  }
  p {
    margin: 0;
    font-size: 1.375rem;
    line-height: 1.5;
    color: var(--text-2);
  }
  .buttons {
    display: flex;
    gap: 0.875rem;
    margin-top: 0.5rem;
  }
  section {
    display: flex;
    flex-direction: column;
    gap: 1.125rem;
  }
  .grid {
    display: grid;
    grid-template-columns: repeat(5, minmax(0, 1fr));
    gap: 1.5rem;
  }
  .scene {
    all: unset;
    cursor: pointer;
    display: flex;
    flex-direction: column;
    gap: 0.625rem;
  }
  .art {
    aspect-ratio: 16 / 9;
    border-radius: var(--r-4);
    outline: 2px solid transparent;
    outline-offset: 4px;
    transition: outline-color var(--t-fast) var(--ease);
  }
  .scene.picked .art {
    outline-color: rgba(236, 238, 242, 0.45);
  }
  .scene:global(.focused) .art {
    outline-color: var(--accent);
  }
  .art.auto {
    display: flex;
    flex-direction: column;
    justify-content: flex-end;
    gap: 0.25rem;
    padding: 1.125rem 1.25rem;
    box-sizing: border-box;
    background: linear-gradient(135deg, #1b2a3f, #2a1d38 55%, #3a2a1c);
  }
  .art.auto span {
    font-size: 1.375rem;
    font-weight: 600;
  }
  .art.auto small {
    font-size: 0.9375rem;
    color: var(--text-2);
  }
  .name {
    display: flex;
    gap: 0.625rem;
    align-items: baseline;
    font-size: 1.1875rem;
    font-weight: 600;
  }
  i {
    font-style: normal;
    font-size: 0.75rem;
    letter-spacing: 0.16em;
    text-transform: uppercase;
    color: var(--accent);
  }
  i.dim {
    color: var(--text-3);
  }
</style>
