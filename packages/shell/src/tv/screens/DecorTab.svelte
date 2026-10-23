<script lang="ts">
  // Decor (§5.14, §5.15): what the rules would play now, start ambient mode,
  // or pick a scene. Scenes, playlists, wallpapers and rules are edited in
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
      {#if s.decor.suggested?.rule}Picked by the rule “{s.decor.suggested.rule}”.{:else}The default scene; no rule matches right now.{/if}
      {s.decor.idle.enabled ? `Starts by itself after ${s.decor.idle.minutes} minutes without input.` : 'Idle start is off.'}
    </p>
    <div class="buttons">
      <button class="tv-btn primary" use:focusable={{ group: 'decor-top', autofocus: true, onSelect: () => start() }} onclick={() => start()}>Start decor</button>
      <button class="tv-btn" use:focusable={{ group: 'decor-top', onSelect: openAdmin }} onclick={openAdmin}>Edit in Decor Studio</button>
    </div>
  </section>

  <section>
    <h2 class="section-title">Scenes</h2>
    <div class="grid">
      {#each s.decor.scenes as sc (sc.id)}
        <button class="scene" use:focusable={{ group: 'decor-scenes', onSelect: () => start(sc.id) }} onclick={() => start(sc.id)}>
          <span class="art" style:background={sc.thumb ? `center / cover no-repeat url("${sc.thumb}")` : fallback(sc.id)}></span>
          <span class="name">{sc.name}{#if sc.id === s.decor.suggested?.sceneId}<i>now</i>{/if}</span>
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
  .scene:global(.focused) .art {
    outline-color: var(--accent);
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
</style>
