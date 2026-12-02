import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';

process.env.TVOS_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'tvos-update-gh-'));
process.env.TVOS_LOG_LEVEL = 'error';

const { fetchLatestRelease, fetchCommitsBetween, fetchText } = await import('../src/services/update/github');

type Route = (req: http.IncomingMessage, res: http.ServerResponse) => void;

/** A fake api.github.com on a free local port. */
async function fakeGitHub(routes: Record<string, Route>): Promise<{ api: string; close: () => void; seenUa: string[] }> {
  const seenUa: string[] = [];
  const server = http.createServer((req, res) => {
    seenUa.push(String(req.headers['user-agent'] ?? ''));
    const route = routes[req.url ?? ''];
    if (route) route(req, res);
    else res.writeHead(404).end('{"message":"Not Found"}');
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address() as AddressInfo;
  return { api: `http://127.0.0.1:${port}`, close: () => server.close(), seenUa };
}

const json = (body: unknown, status = 200, headers: Record<string, string> = {}): Route => (_req, res) => {
  res.writeHead(status, { 'content-type': 'application/json', ...headers }).end(JSON.stringify(body));
};

test('latest release: version, zip, checksum and manifest links', async () => {
  const gh = await fakeGitHub({
    '/repos/me/tv/releases/latest': json({
      tag_name: 'v24',
      published_at: '2026-12-02T10:00:00Z',
      assets: [
        { name: 'TVOS-24.zip', browser_download_url: 'http://x/TVOS-24.zip', size: 1234 },
        { name: 'TVOS-24.zip.sha256', browser_download_url: 'http://x/TVOS-24.zip.sha256', size: 80 },
        { name: 'release.json', browser_download_url: 'http://x/release.json', size: 500 },
      ],
    }),
  });
  try {
    const rel = await fetchLatestRelease('me/tv', gh.api);
    assert.deepEqual(rel, {
      version: 24,
      tag: 'v24',
      publishedAt: '2026-12-02T10:00:00Z',
      zipUrl: 'http://x/TVOS-24.zip',
      zipName: 'TVOS-24.zip',
      sizeBytes: 1234,
      shaUrl: 'http://x/TVOS-24.zip.sha256',
      manifestUrl: 'http://x/release.json',
    });
    assert.ok(gh.seenUa.every((ua) => ua === 'TV-OS-updater'));
  } finally {
    gh.close();
  }
});

test('no releases yet: null', async () => {
  const gh = await fakeGitHub({});
  try {
    assert.equal(await fetchLatestRelease('me/tv', gh.api), null);
  } finally {
    gh.close();
  }
});

test('rate limit: a plain-language error', async () => {
  const gh = await fakeGitHub({
    '/repos/me/tv/releases/latest': json({ message: 'API rate limit exceeded' }, 403, { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(Math.floor(Date.now() / 1000) + 600) }),
  });
  try {
    await assert.rejects(fetchLatestRelease('me/tv', gh.api), /rate limit/);
  } finally {
    gh.close();
  }
});

test('a release without its zip is refused', async () => {
  const gh = await fakeGitHub({ '/repos/me/tv/releases/latest': json({ tag_name: 'v3', published_at: 'x', assets: [] }) });
  try {
    await assert.rejects(fetchLatestRelease('me/tv', gh.api), /zip/);
  } finally {
    gh.close();
  }
});

test('commits between two versions: newest first, subject and body', async () => {
  const gh = await fakeGitHub({
    '/repos/me/tv/compare/aaa...bbb': json({
      commits: [
        { sha: '111', commit: { message: 'Older change\n\nWhy it changed.', author: { date: '2026-12-01T00:00:00Z' } } },
        { sha: '222', commit: { message: 'Newer change\n\nCo-Authored-By: Claude <x@y>', author: { date: '2026-12-02T00:00:00Z' } } },
      ],
    }),
  });
  try {
    assert.deepEqual(await fetchCommitsBetween('me/tv', 'aaa', 'bbb', gh.api), [
      { sha: '222', subject: 'Newer change', body: '', date: '2026-12-02T00:00:00Z' },
      { sha: '111', subject: 'Older change', body: 'Why it changed.', date: '2026-12-01T00:00:00Z' },
    ]);
  } finally {
    gh.close();
  }
});

test('fetchText: plain text, and an error for a missing file', async () => {
  const gh = await fakeGitHub({ '/f.sha256': (_q, r) => r.writeHead(200).end('abc  TVOS-1.zip\n') });
  try {
    assert.equal(await fetchText(`${gh.api}/f.sha256`), 'abc  TVOS-1.zip\n');
    await assert.rejects(fetchText(`${gh.api}/nope`), /404/);
  } finally {
    gh.close();
  }
});
