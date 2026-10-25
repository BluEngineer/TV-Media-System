// What the Home hero says and does for the focused tile (§5.2).

import { DEFAULT_HERO, type AppTile, type ContinueItem, type TvState } from '@tvos/shared';

export type HeroAction =
  | { kind: 'launch'; appId: string; action?: string }
  | { kind: 'screen'; screen: string; params?: Record<string, unknown> }
  | { kind: 'tab'; tab: string }
  | { kind: 'musicVideo' }
  | { kind: 'input'; source: 'game' | 'media' }
  | { kind: 'admin' };

export interface HeroButton {
  label: string;
  action: HeroAction;
}

export interface HeroContent {
  key: string;
  eyebrow: string;
  title: string;
  line: string;
  primary: HeroButton | null;
  secondary: HeroButton | null;
  art: string | null;
  /** A muted video over the art (the music video of what Spotify plays), started at the song's moment. */
  video?: { url: string; offsetMs: number } | null;
  colors: string[];
  tint: [string, string];
}

export const ADD_TILE: AppTile = {
  id: 'add',
  name: 'Add',
  type: 'internal',
  icon: 'add',
  tint: ['#22252c', '#16181d'],
  available: true,
  running: false,
  art: { hero: null, hero4k: null, heroBlur: null, logo: null, grid: null, cover: null, colors: [] },
};

export function heroForCw(item: ContinueItem): HeroContent {
  return {
    key: `cw:${item.id}`,
    eyebrow: 'Continue watching',
    title: item.title,
    line: [item.meta, item.rating ? `IMDb ${item.rating}` : ''].filter(Boolean).join(' · '),
    primary: { label: 'Resume', action: { kind: 'launch', appId: 'stremio', action: `resume:${item.id}` } },
    secondary: { label: 'Open Stremio', action: { kind: 'launch', appId: 'stremio', action: 'open' } },
    art: item.backdrop,
    colors: [],
    tint: ['#5b3cc4', '#1f6fd1'],
  };
}

/** YouTube thumbnails come small (hqdefault, 480×360); ask for the 1280×720 one. HeroBackdrop falls back if it doesn't exist. */
export function youtubeHiRes(url: string): string {
  return /i\.ytimg\.com\/vi(_webp)?\/[\w-]{11}\//.test(url) ? url.replace(/\/[a-z0-9_]+\.(jpg|webp)(\?.*)?$/, '/maxresdefault.jpg') : url;
}

export function heroForApp(app: AppTile, s: TvState, use4k: boolean): HeroContent {
  const d = DEFAULT_HERO[app.id] ?? { eyebrow: app.type === 'web' ? 'Shortcut' : 'App', line: '', primary: 'Open' };
  const base: HeroContent = {
    key: `app:${app.id}`,
    eyebrow: d.eyebrow,
    title: app.name,
    line: d.line,
    primary: { label: d.primary, action: { kind: 'launch', appId: app.id } },
    secondary: d.secondary ? { label: d.secondary, action: { kind: 'launch', appId: app.id, action: 'secondary' } } : null,
    art: (use4k && app.art.hero4k) || app.art.hero,
    colors: app.art.colors,
    tint: app.tint,
  };

  switch (app.id) {
    case 'youtube': {
      // The video in the YouTube window (playing or paused) features in the hero, like Spotify.
      const p = s.player;
      if (p.active && p.source === 'youtube') {
        base.key = `app:youtube:${p.title}`;
        base.eyebrow = p.paused ? 'Paused' : 'Now playing';
        base.line = p.artist ? `${p.title} — ${p.artist}` : p.title;
        base.primary = { label: p.paused ? 'Resume' : 'Watch', action: { kind: 'launch', appId: 'youtube' } };
        if (p.artUrl) base.art = youtubeHiRes(p.artUrl);
      }
      break;
    }
    case 'stremio': {
      const cw = s.continueWatching[0];
      if (cw) {
        base.eyebrow = 'Resume';
        base.line = `${cw.title}${cw.meta ? ' · ' + cw.meta : ''}`;
        // What you last watched features in the hero (its 1920 px backdrop).
        if (cw.backdrop) {
          base.key = `app:stremio:${cw.id}`;
          base.art = cw.backdrop;
        }
        base.primary = { label: 'Resume', action: { kind: 'launch', appId: 'stremio', action: `resume:${cw.id}` } };
      } else base.primary = { label: 'Open Stremio', action: { kind: 'launch', appId: 'stremio', action: 'open' } };
      base.secondary = cw ? { label: 'Open Stremio', action: { kind: 'launch', appId: 'stremio', action: 'open' } } : null;
      break;
    }
    case 'twitch': {
      const live = s.integrations.twitchLive;
      base.primary = { label: live.length ? 'Watch' : 'Open', action: live.length ? { kind: 'screen', screen: 'twitch', params: { channel: live[0].userLogin } } : { kind: 'screen', screen: 'twitch' } };
      base.secondary = { label: 'All followed', action: { kind: 'screen', screen: 'twitch' } };
      if (live.length) {
        base.eyebrow = `Following · ${live.length} live`;
        base.line = `${live[0].userName} is live — ${live[0].title}`;
      } else if (s.integrations.twitch === 'unconfigured' || s.integrations.twitch === 'disconnected') {
        base.line = 'Connect Twitch in Advanced Settings to see who is live';
      } else base.line = 'Nobody you follow is live right now';
      break;
    }
    case 'spotify': {
      const np = s.nowPlaying;
      base.primary = { label: 'Now Playing', action: { kind: 'screen', screen: 'nowplaying' } };
      if (np.source === 'spotify' && np.title) {
        base.eyebrow = np.playing ? 'Now playing' : 'Paused';
        base.line = `${np.title} — ${np.artist}`;
        // The hero features what's playing: its cover, and its music video when one is on.
        base.key = `app:spotify:${np.id}`;
        if (np.artUrl) base.art = np.artUrl;
        if (np.palette.length) base.colors = np.palette;
        const mv = np.musicVideo;
        if (mv.enabled && mv.status === 'ready' && mv.streamUrl) base.video = { url: mv.streamUrl, offsetMs: mv.offsetMs };
        base.secondary = { label: `Music video · ${np.musicVideo.enabled ? 'On' : 'Off'}`, action: { kind: 'musicVideo' } };
      } else {
        base.secondary = { label: 'Open Spotify', action: { kind: 'launch', appId: 'spotify', action: 'open' } };
      }
      break;
    }
    case 'photos':
      base.primary = { label: 'Browse', action: { kind: 'tab', tab: 'photos' } };
      base.secondary = { label: 'Slideshow', action: { kind: 'screen', screen: 'browse', params: { kind: 'photos', slideshow: true } } };
      break;
    case 'browser':
      base.secondary = { label: 'Add shortcut', action: { kind: 'screen', screen: 'add' } };
      break;
    case 'moonlight':
      base.secondary = { label: s.panel.input === 'game' ? 'Back to Media PC' : 'Use HDMI 2', action: { kind: 'input', source: s.panel.input === 'game' ? 'media' : 'game' } };
      break;
    case 'studio':
      base.eyebrow = s.decor.suggested?.chosen ? 'Decor · your pick' : s.decor.suggested?.rule ? `Decor · ${s.decor.suggested.rule}` : 'Decor';
      base.line = s.decor.suggested ? `${s.decor.suggested.chosen ? 'Your pick' : 'Now it would play'}: “${s.decor.suggested.sceneName}”. Idle start ${s.decor.idle.enabled ? `after ${s.decor.idle.minutes} min` : 'is off'}.` : base.line;
      base.primary = { label: 'Start decor', action: { kind: 'launch', appId: 'studio' } };
      base.secondary = { label: 'Scenes', action: { kind: 'tab', tab: 'decor' } };
      break;
    case 'add':
      base.eyebrow = 'Customise';
      base.line = 'Add a web shortcut to Home, or manage apps and art in Advanced Settings';
      base.primary = { label: 'Add shortcut', action: { kind: 'screen', screen: 'add' } };
      base.secondary = { label: 'Advanced settings', action: { kind: 'admin' } };
      break;
  }
  if (app.type === 'web') {
    base.eyebrow = 'Shortcut';
    base.secondary = null;
  }
  if (!app.available) {
    base.eyebrow = 'Not installed';
    base.line = `${app.name} was not found on this PC. Set its path in Advanced Settings → Apps.`;
    base.secondary = { label: 'Advanced settings', action: { kind: 'admin' } };
  }
  return base;
}

/** A tab's backdrop (the focused game or card's art), drawn by Home behind the top bar. */
export interface TabBackdrop {
  key: string;
  art: string | null;
  colors: string[];
  tint: [string, string];
}
