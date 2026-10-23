<script lang="ts">
  import type { TvState } from '@tvos/shared';
  import { focusable, type AgentClient } from '@tvos/ui';

  interface Props {
    s: TvState;
    client: AgentClient;
    notify: (t: string) => void;
  }

  let { s, client, notify }: Props = $props();

  async function applyDecor(): Promise<void> {
    try {
      await client.request({ t: 'preset.apply', presetId: 'decor' });
      notify('Decor picture preset applied');
    } catch (e) {
      notify((e as Error).message);
    }
  }
</script>

<div class="tab">
  <div class="eyebrow">Coming in a later version</div>
  <h1>Decor</h1>
  <p>
    Scenes for the wall when nobody is watching: photo and video playlists, clocks and web pages, animated wallpapers, picked by time of day, weather,
    season and holidays, each with its own picture preset.
  </p>
  <div class="buttons">
    <button class="tv-btn primary" use:focusable={{ group: 'decor', autofocus: true, onSelect: applyDecor }} onclick={applyDecor} disabled={s.panel.input === 'game'}>
      Use Decor picture
    </button>
  </div>
  <ul>
    <li><span>Playlists</span>Photos, videos and web wallpapers in rotation</li>
    <li><span>Rules</span>Weather, season, time of day, sunrise and sunset</li>
    <li><span>Idle mode</span>Starts after the TV has been idle for a while</li>
  </ul>
</div>

<style>
  .tab {
    margin-top: 4.5rem;
    max-width: 56rem;
    display: flex;
    flex-direction: column;
    gap: 1.25rem;
  }
  h1 {
    margin: 0;
    font-size: 6rem;
    line-height: 0.95;
    font-weight: 600;
    letter-spacing: -0.045em;
  }
  p {
    margin: 0;
    font-size: 1.5rem;
    line-height: 1.5;
    color: var(--text-2);
  }
  .buttons {
    margin-top: 0.75rem;
  }
  ul {
    margin: 2.5rem 0 0;
    padding: 0;
    list-style: none;
    border-top: 1px solid var(--line);
  }
  li {
    display: grid;
    grid-template-columns: 12rem 1fr;
    padding: 1.125rem 0;
    border-bottom: 1px solid var(--line);
    font-size: 1.1875rem;
    color: var(--text-2);
  }
  li span {
    font-size: 0.875rem;
    font-weight: 600;
    letter-spacing: 0.2em;
    text-transform: uppercase;
    color: var(--text-3);
    align-self: center;
  }
</style>
