import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tvos-feeds-'));
process.env.TVOS_DATA_DIR = dir;
process.env.TVOS_LOG_LEVEL = 'error';

const { parseYtFeed, feedError } = await import('../src/services/youtubefeed');
const { savedLibrary, newEpisodes } = await import('../src/services/stremio');
const { picksFrom } = await import('../src/services/spotify');
const { formatDuration, formatViews, relativeDay } = await import('@tvos/shared');
const { cleanText, shortSummary, plainName, searchName } = await import('../src/services/gamedesc');
const { launchLabel } = await import('../src/services/gaming');
const { aggregateTop, classify, fresh, fuse, netflixWeek, pickNetflixMatch } = await import('../src/services/trending');
const { ratingFromLine, readRatings, MIN_VOTES } = await import('../src/services/imdbratings');

test('IMDb ratings: lines parsed, thin vote counts and the header skipped', () => {
  assert.deepEqual(ratingFromLine('tt0111161\t9.3\t3012345'), { id: 'tt0111161', rating: '9.3' });
  assert.deepEqual(ratingFromLine('tt0000001\t8\t5000'), { id: 'tt0000001', rating: '8.0' }, 'always one decimal');
  assert.equal(ratingFromLine('tconst\taverageRating\tnumVotes'), null);
  assert.equal(ratingFromLine(`tt7\t9.8\t${MIN_VOTES - 1}`), null, 'rated by its own crew');
});

test('IMDb ratings: the wanted ids found in the gzipped dataset, missing ones null', async () => {
  const { gzipSync } = await import('node:zlib');
  const { Readable } = await import('node:stream');
  const tsv = ['tconst\taverageRating\tnumVotes', 'tt1\t7.1\t900', 'tt2\t6.4\t20', 'tt3\t8.8\t150000', 'tt4\t5.0\t1000'].join('\n');
  const found = await readRatings(Readable.from([gzipSync(tsv)]), new Set(['tt3', 'tt2', 'tt9']));
  assert.deepEqual([...found.entries()].sort(), [['tt2', null], ['tt3', '8.8'], ['tt9', null]]);
});

test('trending: Wikipedia days summed, pages that are no titles skipped', () => {
  const top = aggregateTop([
    [{ article: 'Main_Page', views: 9e6 }, { article: 'Special:Search', views: 1e6 }, { article: 'Clayface_(film)', views: 200 }, { article: 'Deaths_in_2026', views: 500 }],
    [{ article: 'Clayface_(film)', views: 100 }, { article: 'Slow_Horses', views: 250 }],
  ]);
  assert.deepEqual([...top.entries()], [['Clayface_(film)', 300], ['Slow_Horses', 250]]);
});

test('trending: Wikidata items as films, series and seasons; stale ones out', () => {
  const now = Date.parse('2026-10-25T00:00:00Z');
  const item = (p31: string[], extra: Record<string, unknown[]> = {}) => ({
    id: 'Q1',
    claims: Object.fromEntries(Object.entries({ P31: p31.map((id) => ({ id })), ...extra }).map(([p, vs]) => [p, vs.map((value) => ({ mainsnak: { datavalue: { value } } }))])),
  });
  const film = classify(item(['Q11424'], { P345: ['tt123'], P577: [{ time: '+2026-09-11T00:00:00Z' }, { time: '+2026-10-01T00:00:00Z' }] }));
  assert.deepEqual(film, { kind: 'movie', imdb: 'tt123', date: Date.parse('2026-09-11T00:00:00Z'), ended: null, series: null });
  assert.equal(fresh(film, now), true);
  assert.equal(fresh(classify(item(['Q11424'], { P577: [{ time: '+2002-03-15T00:00:00Z' }] })), now), false, 'Ice Age (2002) is not trending');
  const ended = classify(item(['Q5398426'], { P345: ['tt9'], P580: [{ time: '+2008-01-20T00:00:00Z' }], P582: [{ time: '+2013-09-29T00:00:00Z' }] }));
  assert.equal(ended.kind, 'series');
  assert.equal(fresh(ended, now), false);
  assert.equal(classify(item(['Q3464665'], { P179: [{ id: 'Q42' }] })).series, 'Q42');
  assert.equal(classify(item(['Q5'])).kind, null, 'a person');
});

test('trending: rankings fused, Netflix Top 10 parsed, Netflix titles matched sensibly', () => {
  const score = fuse([['a', 'b', 'c'], ['c', 'd']]);
  assert.deepEqual([...score.entries()].sort((x, y) => y[1] - x[1]).map(([id]) => id), ['c', 'a', 'b', 'd'], 'in both lists beats first in one');
  const tsv = [
    'week\tcategory\tweekly_rank\tshow_title\tseason_title\tweekly_hours_viewed\truntime\tweekly_views\tcumulative_weeks_in_top_10',
    '2026-10-11\tFilms (English)\t1\tOld Week Film\tN/A\t1\t1\t999\t1',
    '2026-10-18\tFilms (English)\t1\tAnimals\tN/A\t55400000\t1.8\t30800000\t2',
    '2026-10-18\tFilms (Non-English)\t1\tLo dejamos acá\tN/A\t1\t1\t9000000\t1',
    '2026-10-18\tTV (English)\t1\tBelow\tBelow: Season 1\t1\t1\t20000000\t1',
  ].join('\n');
  assert.deepEqual(netflixWeek(tsv), { films: ['Animals', 'Lo dejamos acá'], series: ['Below'], week: '2026-10-18' });
  const metas = [
    { id: 'tt1', name: 'Tyson', releaseInfo: '2021–' },
    { id: 'tt2', name: 'Tyson', releaseInfo: '2026' },
    { id: 'tt3', name: 'Tyson Fury', releaseInfo: '2026' },
  ];
  assert.equal(pickNetflixMatch(metas, 'Tyson', 'series', 2026), 'tt2', 'the newest with exactly that name');
  assert.equal(pickNetflixMatch([{ id: 'tt4', name: 'Ice Age', releaseInfo: '2002' }], 'Ice Age', 'movie', 2026), null, 'old catalogue films are not trending');
  assert.equal(pickNetflixMatch([{ id: 'tt5', name: 'Love Is Blind', releaseInfo: '2020–' }], 'Love Is Blind', 'series', 2026), 'tt5', 'a running series with a new season');
});

test('game descriptions: store text cleaned, cut after a sentence; names for matching and searching', () => {
  assert.equal(cleanText('An <b>open-world</b> RPG &amp; more &quot;fun&quot;&#33;'), 'An open-world RPG & more "fun"!');
  const long = 'First sentence is here. Second one is a bit longer than the first. Third goes on and on and on.';
  assert.equal(shortSummary(long, 70), 'First sentence is here. Second one is a bit longer than the first.');
  assert.equal(shortSummary('Short.', 70), 'Short.');
  assert.equal(plainName('Cyberpunk 2077™'), 'cyberpunk 2077');
  assert.equal(plainName('DOOM (2016)'), 'doom');
  assert.equal(searchName('World of Warcraft (forever)'), 'World of Warcraft');
});

test('how a game starts, in words', () => {
  const base = { id: 'x', storeId: '1', name: 'X', installDir: 'C:\\X', args: '', cwd: null, candidates: [], uri: null, processNames: [] };
  const bnet = { ...base, store: 'battlenet' as const, exe: 'C:\\X\\x.exe', defaultMode: 'store' as const, storeLaunch: { exe: 'C:\\Battle.net\\Battle.net.exe', args: '--exec="launch Pro"' } };
  assert.equal(launchLabel(bnet, { mode: 'exe', exe: bnet.storeLaunch.exe, args: '', cwd: 'C:\\Battle.net' }), 'Starts through Battle.net');
  assert.equal(launchLabel(bnet, { mode: 'exe', exe: 'C:\\X\\x.exe', args: '', cwd: 'C:\\X' }), 'Starts x.exe directly');
  assert.equal(launchLabel({ ...base, store: 'steam', exe: null, defaultMode: 'uri' }, { mode: 'uri', uri: 'steam://rungameid/1' }), 'Starts through Steam');
  assert.match(launchLabel({ ...base, store: 'manual', exe: null, defaultMode: 'exe' }, null), /^Nothing to start/);
});

test('new episodes: the first unwatched one that aired lately, else the next one soon; old shows never', () => {
  const now = Date.parse('2026-10-24T12:00:00Z');
  const day = 86400_000;
  const at = (d: number) => new Date(now + d * day).toISOString();
  const ep = (s: number, e: number, d: number) => ({ id: `x:${s}:${e}`, season: s, episode: e, name: `S${s}E${e}`, released: at(d) });
  const item = (id: string, state?: { video_id?: string }) => ({ _id: id, name: id, type: 'series', state });
  const picks = newEpisodes(
    [
      // Watched up to S2E3; E4 and E5 aired this month: E4 is next.
      { item: item('airing', { video_id: 'airing:2:3' }), videos: [ep(2, 3, -20), ep(2, 4, -9), ep(2, 5, -2), ep(2, 6, 5)] },
      // Caught up; the next one airs in 5 days.
      { item: item('caughtup', { video_id: 'caughtup:1:2' }), videos: [ep(1, 1, -14), ep(1, 2, -7), ep(1, 3, 5)] },
      // Finished years ago and never started here: not "new".
      { item: item('old'), videos: [ep(1, 1, -4000), ep(1, 2, -3990)] },
      // Not started, premiered last week: its first episode.
      { item: item('fresh'), videos: [ep(0, 1, -3), ep(1, 1, -6), ep(1, 2, 1)] },
      // Next episode is more than two weeks away: nothing yet.
      { item: item('later', { video_id: 'later:1:8' }), videos: [ep(1, 8, -60), ep(1, 9, 30)] },
    ],
    now,
  );
  assert.deepEqual(
    picks.map((p) => `${p.item._id} S${p.video.season}E${p.video.episode}${p.upcoming ? ' upcoming' : ''}`),
    ['fresh S1E1', 'airing S2E4', 'caughtup S1E3 upcoming'],
  );
});

test('day labels for episodes', () => {
  const now = Date.parse('2026-10-24T12:00:00');
  const at = (d: number) => new Date(now + d * 86400_000).toISOString();
  assert.equal(relativeDay(at(0), now), 'today');
  assert.equal(relativeDay(at(-1), now), 'yesterday');
  assert.equal(relativeDay(at(1), now), 'tomorrow');
  assert.match(relativeDay(at(3), now), /^(Mon|Tue|Wed|Thu|Fri|Sat|Sun)$/);
  assert.match(relativeDay(at(-20), now), /^\d{1,2} [A-Z][a-z]{2}$/);
  assert.equal(relativeDay('not a date', now), '');
});

test('YouTube feed: yt-dlp entries become videos, no Shorts or duplicates', () => {
  const items = parseYtFeed({
    entries: [
      { id: 'dQw4w9WgXcQ', url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ', title: 'Never Gonna Give You Up', channel: 'Rick Astley', duration: 213, view_count: 1_600_000_000 },
      { id: 'dQw4w9WgXcQ', title: 'again' },
      { id: 'abcdefghijk', url: 'https://www.youtube.com/shorts/abcdefghijk', title: 'A short' },
      { id: 'bad', title: 'Not a video id' },
      { id: 'Zx_-1234567', title: 'No channel field', uploader: 'Someone', duration: null },
      null,
    ],
  });
  assert.deepEqual(items, [
    { id: 'dQw4w9WgXcQ', title: 'Never Gonna Give You Up', channel: 'Rick Astley', durationSec: 213, views: 1_600_000_000, thumb: 'https://i.ytimg.com/vi/dQw4w9WgXcQ/mqdefault.jpg' },
    { id: 'Zx_-1234567', title: 'No channel field', channel: 'Someone', durationSec: null, views: null, thumb: 'https://i.ytimg.com/vi/Zx_-1234567/mqdefault.jpg' },
  ]);
  assert.deepEqual(parseYtFeed(null), []);
});

test('YouTube feed: yt-dlp errors in plain words', () => {
  assert.match(feedError('ERROR: Failed to decrypt with DPAPI', 'chrome'), /Chrome and Edge lock it away/);
  assert.match(feedError('ERROR: [youtube:recommended] This feed requires authentication. Use --cookies…', 'firefox'), /Not signed in to YouTube in firefox/);
  assert.equal(feedError('ERROR: something else broke', 'firefox'), 'something else broke');
});

test('Stremio library: saved films and series, newest first', () => {
  const lib = savedLibrary([
    { _id: 'tt1', name: 'Old film', type: 'movie', _mtime: '2026-01-01T00:00:00Z' },
    { _id: 'tt2', name: 'New series', type: 'series', _mtime: '2026-10-01T00:00:00Z' },
    { _id: 'tt3', name: 'Removed', type: 'movie', removed: true, _mtime: '2026-10-02T00:00:00Z' },
    { _id: 'tt4', name: 'Just watched, never added', type: 'movie', temp: true, _mtime: '2026-10-03T00:00:00Z' },
    { _id: 'yt:x', name: 'Channel', type: 'channel', _mtime: '2026-10-04T00:00:00Z' },
  ]);
  assert.deepEqual(
    lib.map((i) => i.name),
    ['New series', 'Old film'],
  );
});

test('Spotify picks: rows from the web API, ~300 px covers, no repeats, empty rows dropped', () => {
  const img = (w: number) => ({ url: `https://i.scdn.co/${w}`, width: w });
  const track = (id: string, name: string) => ({ uri: `spotify:track:${id}`, name, artists: [{ name: 'A' }, { name: 'B' }], album: { name: 'X', images: [img(640), img(300), img(64)] } });
  const rows = picksFrom({
    recent: { items: [{ track: track('1', 'One') }, { track: track('1', 'One') }, { track: null }, { track: track('2', 'Two') }] },
    top: { items: [] },
    playlists: { items: [null, { uri: 'spotify:playlist:p', name: 'Road trip', owner: { display_name: 'Bas' }, images: null, tracks: { total: 42 } }] },
    releases: null,
  });
  assert.deepEqual(
    rows.map((r) => r.id),
    ['recent', 'playlists'],
  );
  assert.deepEqual(rows[0].items, [
    { uri: 'spotify:track:1', kind: 'track', title: 'One', subtitle: 'A, B', art: 'https://i.scdn.co/300' },
    { uri: 'spotify:track:2', kind: 'track', title: 'Two', subtitle: 'A, B', art: 'https://i.scdn.co/300' },
  ]);
  assert.deepEqual(rows[1].items[0], { uri: 'spotify:playlist:p', kind: 'playlist', title: 'Road trip', subtitle: 'Bas · 42 songs', art: null });
});

test('durations and view counts', () => {
  assert.equal(formatDuration(213), '3:33');
  assert.equal(formatDuration(3753), '1:02:33');
  assert.equal(formatDuration(null), '');
  assert.equal(formatViews(1_600_000_000), '1.6B views');
  assert.equal(formatViews(830_400), '830K views');
  assert.equal(formatViews(2_000_000), '2M views');
  assert.equal(formatViews(null), '');
});
