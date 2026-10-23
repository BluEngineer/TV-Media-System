// Which player a media button (play/pause, next, seek…) goes to, when several exist at once:
// Spotify on this PC, the YouTube window behind the launcher, and mpv for local videos.

import type { TvState } from '@tvos/shared';

export type MediaAction = 'playpause' | 'next' | 'prev' | 'seek' | 'stop';

/**
 * The one asked for; else the screen in front (YouTube window, Now Playing); else whatever is
 * playing; else whatever is paused. A paused YouTube in the background no longer grabs Spotify's
 * play button.
 */
export function mediaTarget(s: TvState, mpvActive: boolean, action: MediaAction, target?: 'spotify' | 'player'): 'youtube' | 'mpv' | 'spotify' | null {
  const p = s.player;
  const np = s.nowPlaying;
  const spotifyOk = np.source === 'spotify' && (s.integrations.spotify === 'connected' || s.integrations.spotify === 'mock') && action !== 'stop';
  const youtube = p.active && p.source === 'youtube';
  if (target === 'spotify') return spotifyOk ? 'spotify' : null;
  if (target === 'player') return mpvActive ? 'mpv' : youtube ? 'youtube' : null;
  if (mpvActive) return 'mpv';
  if (youtube && s.shell.childWindow === 'youtube') return 'youtube';
  if (spotifyOk && s.shell.screen === 'nowplaying') return 'spotify';
  if (youtube && !p.paused) return 'youtube';
  if (spotifyOk && np.playing) return 'spotify';
  if (youtube) return 'youtube';
  return spotifyOk ? 'spotify' : null;
}
