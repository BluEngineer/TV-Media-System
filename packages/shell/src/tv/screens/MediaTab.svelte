<script lang="ts">
  // Media: what's on and what to watch or hear next. A hero for the focused card (its art
  // behind the page, drawn by Home), then rows in Bas's order: Continue watching, YouTube
  // recommendations, Twitch live, the Stremio library, trending films; then new episodes of your
  // series, trending series, Spotify picks, Moonlight games and video folders. Trending is our
  // own ranking (Wikipedia's most read + Netflix's Top 10), not Stremio's "top".
  // OK plays a card; Stremio titles open their page in Stremio.
  import { onMount } from 'svelte';
  import { fly } from 'svelte/transition';
  import { formatDuration, formatViews, relativeDay, type ContinueItem, type StremioEpisode, type TvState } from '@tvos/shared';
  import { focusable, Icon, type AgentClient } from '@tvos/ui';
  import CwCard from '../components/CwCard.svelte';
  import MediaCard from '../components/MediaCard.svelte';
  import { youtubeHiRes, type TabBackdrop } from '../lib/hero';
  import { openAdmin } from '../lib/bridge';

  interface Props {
    s: TvState;
    client: AgentClient;
    onopen: (screen: Record<string, unknown> & { name: string }) => void;
    onresume: (item: ContinueItem) => void;
    notify?: (t: string) => void;
    onhero: (h: TabBackdrop) => void;
  }

  let { s, client, onopen, onresume, notify, onhero }: Props = $props();

  interface Hero {
    key: string;
    eyebrow: string;
    title: string;
    line: string;
    art: string | null;
    colors?: string[];
  }

  let roots = $state<{ index: number; name: string }[]>([]);
  let focused = $state<Hero | null>(null);

  onMount(async () => {
    try {
      roots = (await client.api<{ roots: { index: number; name: string }[] }>('/api/media/videos/roots')).roots;
    } catch {
      roots = [];
    }
  });

  const yt = $derived(s.feeds.youtube);
  const lib = $derived(s.feeds.stremioLibrary);
  const sp = $derived(s.feeds.spotify);
  const eps = $derived(s.feeds.stremioEpisodes);
  const POPULAR = [
    { key: 'movies' as const, label: 'Trending films' },
    { key: 'series' as const, label: 'Trending series' },
  ];
  const games = $derived(s.games.length || s.integrations.moonlight !== 'unconfigured');

  const hero = $derived<Hero>(
    focused ?? {
      key: 'media',
      eyebrow: 'Media',
      title: s.player.active ? s.player.title || 'Playing' : 'What to watch',
      line: s.player.active ? 'Playing now' : 'Pick something below: your shows, YouTube, music and what’s live.',
      art: s.continueWatching[0]?.backdrop ?? lib[0]?.backdrop ?? null,
    },
  );

  // Hand the backdrop to Home (behind the top bar); only when the picture changes.
  const heroKey = $derived(hero.key);
  const heroArt = $derived(hero.art);
  const heroColors = $derived(hero.colors?.join(',') ?? '');
  $effect(() => {
    onhero({ key: heroKey, art: heroArt, colors: heroColors ? heroColors.split(',') : [], tint: ['#2b3a67', '#141a2e'] });
  });

  async function run(fn: () => Promise<unknown>): Promise<void> {
    try {
      await fn();
    } catch (e) {
      notify?.((e as Error).message);
    }
  }

  const playYouTube = (id: string) => run(() => client.request({ t: 'open.url', url: `https://www.youtube.com/watch?v=${id}` }));
  const openTitle = (type: string, id: string) => run(() => client.request({ t: 'app.launch', appId: 'stremio', action: `detail:${type}:${id}` }, 25_000));
  // An aired episode opens its streams; one still to air, the series page.
  const openEpisode = (e: StremioEpisode) =>
    e.upcoming ? openTitle('series', e.seriesId) : run(() => client.request({ t: 'app.launch', appId: 'stremio', action: `episode:${e.seriesId}:${e.season}:${e.episode}` }, 25_000));
  const when = (e: StremioEpisode) => (e.upcoming ? `Coming ${relativeDay(e.released)}` : relativeDay(e.released) === 'today' ? 'New today' : `Aired ${relativeDay(e.released)}`);
  const playSpotify = (uri: string) => run(() => client.request({ t: 'spotify.play', uri }, 20_000));
  const refresh = (source: 'youtube' | 'spotify') => run(() => client.request({ t: 'feeds.refresh', source }, 130_000));

  function viewers(n: number): string {
    return n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n);
  }

  const joined = (...parts: (string | null | undefined | false)[]) => parts.filter(Boolean).join(' · ');
  // IMDb ratings: "★ 8.4" under a card, "IMDb 8.4" in the hero.
  const star = (r?: string | null) => (r ? `★ ${r}` : null);
  const imdb = (r?: string | null) => (r ? `IMDb ${r}` : null);
</script>

<div class="tab">
  {#key hero.key}
    <section class="top" in:fly={{ y: 8, duration: 220 }}>
      <div class="eyebrow">{hero.eyebrow}</div>
      <h1>{hero.title}</h1>
      <p>{hero.line}</p>
    </section>
  {/key}

  <div class="rows scroller">
    {#if s.player.active}
      <section>
        <h2 class="section-title">Playing</h2>
        <div class="playing">
          <Icon name="film" size="1.5rem" />
          <span>{s.player.title || 'Video'}</span>
          <button class="tv-btn" use:focusable={{ group: 'm-player', onSelect: () => client.send({ t: 'player.command', command: 'toggle' }), onFocus: () => (focused = null) }}>
            {s.player.paused ? 'Resume' : 'Pause'}
          </button>
          <button class="tv-btn" use:focusable={{ group: 'm-player', onSelect: () => client.send({ t: 'player.command', command: 'stop' }) }}>Stop</button>
        </div>
      </section>
    {/if}

    {#if s.continueWatching.length}
      <section>
        <div class="head"><h2 class="section-title">Continue watching</h2><span>Stremio</span></div>
        <div class="row">
          {#each s.continueWatching as item (item.id)}
            <CwCard
              {item}
              group="m-cw"
              onfocus={(it) => (focused = { key: `cw:${it.id}`, eyebrow: 'Continue watching · Stremio', title: it.title, line: joined(it.meta, imdb(it.rating)), art: it.backdrop })}
              onselect={onresume}
            />
          {/each}
        </div>
      </section>
    {/if}

    <section>
      <div class="head"><h2 class="section-title">Recommended on YouTube</h2>{#if yt.status === 'ok' && yt.error}<span class="warn">{yt.error}</span>{/if}</div>
      {#if yt.items.length}
        <div class="row">
          {#each yt.items as v (v.id)}
            <MediaCard
              id={`yt:${v.id}`}
              group="m-yt"
              shape="wide"
              image={v.thumb}
              title={v.title}
              subtitle={joined(v.channel, formatViews(v.views))}
              badge={formatDuration(v.durationSec) || undefined}
              onfocus={() => (focused = { key: `yt:${v.id}`, eyebrow: 'Recommended on YouTube', title: v.title, line: joined(v.channel, formatViews(v.views), formatDuration(v.durationSec)), art: youtubeHiRes(v.thumb) })}
              onselect={() => playYouTube(v.id)}
            />
          {/each}
        </div>
      {:else}
        <div class="hint">
          <p>
            {#if yt.status === 'off'}
              Your YouTube home feed can show here. Choose the browser you're signed in to YouTube with in Advanced Settings → Integrations (Firefox works best).
            {:else if yt.status === 'loading'}
              Loading your recommendations…
            {:else}
              {yt.error ?? 'Could not load your recommendations.'}
            {/if}
          </p>
          {#if yt.status === 'off'}
            <button class="tv-btn" use:focusable={{ group: 'm-yt', onSelect: openAdmin, onFocus: () => (focused = null) }} onclick={openAdmin}>Advanced settings</button>
          {:else if yt.status === 'error'}
            <button class="tv-btn" use:focusable={{ group: 'm-yt', onSelect: () => refresh('youtube'), onFocus: () => (focused = null) }} onclick={() => refresh('youtube')}>Try again</button>
          {/if}
        </div>
      {/if}
    </section>

    <section>
      <h2 class="section-title">Live on Twitch</h2>
      {#if s.integrations.twitchLive.length}
        <div class="row">
          {#each s.integrations.twitchLive as ch (ch.userLogin)}
            <MediaCard
              id={`tw:${ch.userLogin}`}
              group="m-twitch"
              shape="wide"
              image={ch.thumbnail}
              title={ch.userName}
              subtitle={ch.title}
              badge="Live"
              badgeLive
              onfocus={() => (focused = { key: `tw:${ch.userLogin}`, eyebrow: `Live on Twitch · ${viewers(ch.viewers)} watching`, title: ch.userName, line: joined(ch.game, ch.title), art: ch.thumbnail })}
              onselect={() => onopen({ name: 'twitch', channel: ch.userLogin })}
            />
          {/each}
        </div>
      {:else}
        <p class="empty">{s.integrations.twitch === 'connected' ? 'Nobody you follow is live.' : 'Connect Twitch in Advanced Settings → Integrations.'}</p>
      {/if}
    </section>

    {#if lib.length}
      <section>
        <div class="head"><h2 class="section-title">Your library</h2><span>Stremio</span></div>
        <div class="row">
          {#each lib as m (m.id)}
            <MediaCard
              id={`lib:${m.id}`}
              group="m-lib"
              shape="poster"
              image={m.poster}
              title={m.title}
              subtitle={joined(m.type === 'series' ? 'Series' : 'Film', m.year, star(m.rating))}
              onfocus={() => (focused = { key: `lib:${m.id}`, eyebrow: 'Your library · Stremio', title: m.title, line: joined(m.type === 'series' ? 'Series' : 'Film', m.year, imdb(m.rating), 'OK opens it in Stremio'), art: m.backdrop })}
              onselect={() => openTitle(m.type, m.id)}
            />
          {/each}
        </div>
      </section>
    {/if}

    {#each POPULAR.filter((p) => p.key === 'movies') as p (p.key)}
      {@const list = s.feeds.stremioPopular[p.key]}
      {#if list.length}
        <section>
          <div class="head"><h2 class="section-title">{p.label}</h2><span>{s.feeds.stremioPopular.source === 'cinemeta' ? 'Stremio' : 'Most read on Wikipedia and watched on Netflix this week'}</span></div>
          <div class="row">
            {#each list as m (m.id)}
              <MediaCard
                id={`pop:${m.id}`}
                group={`m-pop-${p.key}`}
                shape="poster"
                image={m.poster}
                title={m.title}
                subtitle={joined(m.year, star(m.rating))}
                badge={m.inLibrary ? 'In library' : undefined}
                onfocus={() =>
                  (focused = {
                    key: `pop:${m.id}`,
                    eyebrow: `${p.label} · Stremio`,
                    title: m.title,
                    line: joined(m.year, m.genres?.join(', '), imdb(m.rating), m.why),
                    art: m.backdrop,
                  })}
                onselect={() => openTitle(m.type, m.id)}
              />
            {/each}
          </div>
        </section>
      {/if}
    {/each}

    {#if eps.length}
      <section>
        <div class="head"><h2 class="section-title">New episodes</h2><span>Your series · Stremio</span></div>
        <div class="row">
          {#each eps as e (e.seriesId)}
            <MediaCard
              id={`ep:${e.seriesId}`}
              group="m-eps"
              shape="wide"
              image={e.thumb ?? e.backdrop}
              title={e.series}
              subtitle={joined(`S${e.season} E${e.episode}`, star(e.rating), e.name)}
              badge={when(e)}
              onfocus={() =>
                (focused = {
                  key: `ep:${e.seriesId}`,
                  eyebrow: e.upcoming ? 'Coming soon · Stremio' : 'New episode · Stremio',
                  title: e.series,
                  line: joined(`S${e.season} E${e.episode}`, e.name, when(e).toLowerCase(), imdb(e.rating)),
                  art: e.backdrop ?? e.thumb,
                })}
              onselect={() => openEpisode(e)}
            />
          {/each}
        </div>
      </section>
    {/if}

    {#each POPULAR.filter((p) => p.key === 'series') as p (p.key)}
      {@const list = s.feeds.stremioPopular[p.key]}
      {#if list.length}
        <section>
          <div class="head"><h2 class="section-title">{p.label}</h2><span>{s.feeds.stremioPopular.source === 'cinemeta' ? 'Stremio' : 'Most read on Wikipedia and watched on Netflix this week'}</span></div>
          <div class="row">
            {#each list as m (m.id)}
              <MediaCard
                id={`pop:${m.id}`}
                group={`m-pop-${p.key}`}
                shape="poster"
                image={m.poster}
                title={m.title}
                subtitle={joined(m.year, star(m.rating))}
                badge={m.inLibrary ? 'In library' : undefined}
                onfocus={() =>
                  (focused = {
                    key: `pop:${m.id}`,
                    eyebrow: `${p.label} · Stremio`,
                    title: m.title,
                    line: joined(m.year, m.genres?.join(', '), imdb(m.rating), m.why),
                    art: m.backdrop,
                  })}
                onselect={() => openTitle(m.type, m.id)}
              />
            {/each}
          </div>
        </section>
      {/if}
    {/each}

    {#each sp.rows as row (row.id)}
      <section>
        <div class="head"><h2 class="section-title">{row.title}</h2><span>Spotify</span></div>
        <div class="row">
          {#each row.items as p (p.uri)}
            <MediaCard
              id={`sp:${row.id}:${p.uri}`}
              group={`m-sp-${row.id}`}
              shape="square"
              image={p.art}
              title={p.title}
              subtitle={p.subtitle}
              onfocus={() => (focused = { key: `sp:${p.uri}`, eyebrow: `${row.title} · Spotify`, title: p.title, line: joined(p.subtitle, p.kind === 'track' ? 'OK plays it on this TV' : `OK plays the ${p.kind}`), art: p.art })}
              onselect={() => playSpotify(p.uri)}
            />
          {/each}
        </div>
      </section>
    {/each}
    {#if sp.status === 'needs-login'}
      <div class="hint">
        <p>For your Spotify playlists, top tracks and recently played: sign in to Spotify again once in Advanced Settings → Integrations (TV OS asks for a few more permissions now).</p>
        <button class="tv-btn" use:focusable={{ group: 'm-sp-login', onSelect: openAdmin, onFocus: () => (focused = null) }} onclick={openAdmin}>Advanced settings</button>
      </div>
    {/if}

    {#if games}
      <section>
        <h2 class="section-title">Games · Moonlight</h2>
        {#if s.games.length}
          <div class="row">
            {#each s.games as g (g.name)}
              <MediaCard
                id={`ml:${g.name}`}
                group="m-games"
                shape="wide"
                image={g.art}
                title={g.name}
                onfocus={() => (focused = { key: `ml:${g.name}`, eyebrow: 'Stream from the gaming PC · Moonlight', title: g.name, line: 'OK starts the stream', art: g.art })}
                onselect={() => run(() => client.request({ t: 'game.launch', name: g.name }, 25_000))}
              />
            {/each}
          </div>
        {:else}
          <p class="empty">
            {s.integrations.moonlight === 'missing'
              ? 'Moonlight is not installed on this PC.'
              : 'Could not list games: pair this PC with the gaming PC in Moonlight first, then check the host in Advanced Settings.'}
          </p>
        {/if}
      </section>
    {/if}

    <section>
      <h2 class="section-title">Videos</h2>
      {#if roots.length}
        <div class="row">
          {#each roots as r (r.index)}
            <button
              class="folder"
              use:focusable={{ group: 'm-videos', onSelect: () => onopen({ name: 'browse', kind: 'videos', root: r.index, path: '' }), onFocus: () => (focused = { key: `dir:${r.index}`, eyebrow: 'Videos', title: r.name, line: 'Films and videos from your folders', art: null }) }}
            >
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
</div>

<style>
  .tab {
    flex: 1;
    min-height: 0;
    display: flex;
    flex-direction: column;
    gap: 1.5rem;
  }
  .top {
    margin-top: 3.25rem;
    max-width: 56rem;
    min-height: 11.5rem;
    display: flex;
    flex-direction: column;
    gap: 0.875rem;
  }
  h1 {
    margin: 0;
    font-size: 4.5rem;
    line-height: 0.98;
    font-weight: 600;
    letter-spacing: -0.04em;
    display: -webkit-box;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
  }
  .top p {
    margin: 0;
    font-size: 1.375rem;
    line-height: 1.45;
    color: var(--text-2);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .rows {
    flex: 1;
    min-height: 0;
    margin: 0 -5rem 0 -1rem;
    padding: 0.25rem 5rem 2rem 1rem;
    display: flex;
    flex-direction: column;
    gap: 2.25rem;
  }
  section {
    display: flex;
    flex-direction: column;
    gap: 1rem;
  }
  .head {
    display: flex;
    gap: 1.25rem;
    align-items: baseline;
  }
  .head span {
    font-size: 0.9375rem;
    color: var(--text-3);
  }
  .head .warn {
    color: var(--night-2);
  }
  .row {
    display: flex;
    gap: 1.375rem;
    overflow-x: auto;
    scrollbar-width: none;
    margin: 0 -5rem 0 -1rem;
    padding: 0.5rem 5rem 0.5rem 1rem;
  }
  .hint {
    display: flex;
    align-items: center;
    gap: 1.5rem;
  }
  .hint p {
    margin: 0;
    max-width: 60rem;
    font-size: 1.125rem;
    line-height: 1.45;
    color: var(--text-3);
  }
  .hint .tv-btn {
    flex-shrink: 0;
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
