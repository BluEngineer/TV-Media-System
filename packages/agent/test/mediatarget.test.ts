import { test } from 'node:test';
import assert from 'node:assert/strict';
import { initialState, type TvState } from '@tvos/shared';
import { mediaTarget } from '../src/server/mediatarget';

/** Spotify connected with a track (playing or not) and, optionally, a YouTube video in its window. */
function state(opts: { spotifyPlaying: boolean; youtube?: 'playing' | 'paused'; screen?: string; youtubeInFront?: boolean }): TvState {
  const s = initialState();
  s.integrations.spotify = 'connected';
  s.nowPlaying = { ...s.nowPlaying, source: 'spotify', title: 'Girl Like Me', playing: opts.spotifyPlaying };
  if (opts.youtube) s.player = { ...s.player, active: true, source: 'youtube', title: 'A video', paused: opts.youtube === 'paused' };
  s.shell.screen = opts.screen ?? 'home';
  s.shell.childWindow = opts.youtubeInFront ? 'youtube' : null;
  return s;
}

test('Spotify buttons control Spotify, even with YouTube playing behind', () => {
  assert.equal(mediaTarget(state({ spotifyPlaying: false, youtube: 'playing' }), false, 'playpause', 'spotify'), 'spotify');
});

test('on Now Playing, play/pause goes to Spotify, not a paused YouTube video', () => {
  assert.equal(mediaTarget(state({ spotifyPlaying: false, youtube: 'paused', screen: 'nowplaying' }), false, 'playpause'), 'spotify');
});

test('with the YouTube window in front, the remote controls YouTube', () => {
  assert.equal(mediaTarget(state({ spotifyPlaying: true, youtube: 'paused', youtubeInFront: true }), false, 'playpause'), 'youtube');
});

test('elsewhere, what is playing wins over what is paused', () => {
  assert.equal(mediaTarget(state({ spotifyPlaying: true, youtube: 'paused' }), false, 'playpause'), 'spotify');
  assert.equal(mediaTarget(state({ spotifyPlaying: false, youtube: 'playing' }), false, 'playpause'), 'youtube');
});

test('a local video (mpv) takes the buttons unless Spotify is asked for', () => {
  assert.equal(mediaTarget(state({ spotifyPlaying: true }), true, 'playpause'), 'mpv');
  assert.equal(mediaTarget(state({ spotifyPlaying: true }), true, 'playpause', 'spotify'), 'spotify');
});
