// What the Media tab shows besides Continue watching: the Stremio library, YouTube
// recommendations and Spotify picks. The agent fills these in; the TV only shows them.

export interface StremioItem {
  /** IMDb id (tt…) or the add-on's own id. */
  id: string;
  type: string;
  title: string;
  /** Portrait poster, cached locally. */
  poster: string | null;
  /** 16:9 background (Cinemeta), for the Media hero; only for the first items. */
  backdrop: string | null;
  year: string | null;
  /** IMDb rating ("7.8"; IMDb's daily dataset, Cinemeta's until that is in). */
  rating?: string | null;
  /** Genres: for the trending rows. */
  genres?: string[];
  /** Why it is trending: "Wikipedia #3 · Netflix #1". */
  why?: string;
  /** A popular title that is in your library too. */
  inLibrary?: boolean;
}

/** An episode of a series in your library: aired lately and not watched yet, or airing soon. */
export interface StremioEpisode {
  seriesId: string;
  series: string;
  season: number;
  episode: number;
  name: string;
  /** ISO date it aired (or airs). */
  released: string;
  upcoming: boolean;
  /** Episode still (16:9), else the series backdrop. */
  thumb: string | null;
  backdrop: string | null;
  /** The series' IMDb rating. */
  rating?: string | null;
}

export interface YouTubeItem {
  id: string;
  title: string;
  channel: string;
  durationSec: number | null;
  views: number | null;
  /** 16:9 thumbnail (mqdefault). */
  thumb: string;
}

export interface YouTubeFeed {
  /** off: no browser chosen for the YouTube sign-in (Advanced Settings → Integrations). */
  status: 'off' | 'loading' | 'ok' | 'error';
  error: string | null;
  items: YouTubeItem[];
  updatedAt: number | null;
}

export interface SpotifyPick {
  uri: string;
  kind: 'track' | 'album' | 'playlist';
  title: string;
  subtitle: string;
  art: string | null;
}

export interface SpotifyPickRow {
  id: 'recent' | 'top' | 'playlists' | 'new';
  title: string;
  items: SpotifyPick[];
}

export interface SpotifyPicks {
  /** needs-login: signed in before these permissions existed; sign in again in Advanced Settings. */
  status: 'off' | 'ok' | 'needs-login' | 'error';
  rows: SpotifyPickRow[];
  updatedAt: number | null;
}

export interface FeedsState {
  stremioLibrary: StremioItem[];
  /** New and upcoming episodes of series in the library. */
  stremioEpisodes: StremioEpisode[];
  /** Trending films and series (our ranking: Wikipedia + Netflix), or Stremio's own "top" as a fallback. */
  stremioPopular: { movies: StremioItem[]; series: StremioItem[]; source?: 'trending' | 'cinemeta' };
  youtube: YouTubeFeed;
  spotify: SpotifyPicks;
}

export function emptyFeeds(): FeedsState {
  return {
    stremioLibrary: [],
    stremioEpisodes: [],
    stremioPopular: { movies: [], series: [] },
    youtube: { status: 'off', error: null, items: [], updatedAt: null },
    spotify: { status: 'off', rows: [], updatedAt: null },
  };
}

/** "12:05", "1:02:33". */
export function formatDuration(sec: number | null): string {
  if (!sec || sec < 0) return '';
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = Math.floor(sec % 60);
  const two = (n: number) => String(n).padStart(2, '0');
  return h ? `${h}:${two(m)}:${two(s)}` : `${m}:${two(s)}`;
}

const DAY = 86400_000;

/** "today", "yesterday", "tomorrow", "Tue" (within the week), else "24 Oct". */
export function relativeDay(iso: string, now = Date.now()): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const day = (t: number) => Math.floor((t - new Date(t).getTimezoneOffset() * 60_000) / DAY);
  const diff = day(d.getTime()) - day(now);
  if (diff === 0) return 'today';
  if (diff === -1) return 'yesterday';
  if (diff === 1) return 'tomorrow';
  if (Math.abs(diff) < 7) return d.toLocaleDateString('en-GB', { weekday: 'short' });
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
}

/** "1.2M views", "830K views". */
export function formatViews(n: number | null): string {
  if (n === null || n === undefined) return '';
  if (n >= 1e9) return `${(n / 1e9).toFixed(1).replace(/\.0$/, '')}B views`;
  if (n >= 1e6) return `${(n / 1e6).toFixed(1).replace(/\.0$/, '')}M views`;
  if (n >= 1e3) return `${Math.round(n / 1e3)}K views`;
  return `${n} views`;
}
