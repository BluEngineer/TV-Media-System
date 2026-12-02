// GitHub, read without a key (the repository is public): the latest release and the
// commits between two versions. 60 requests an hour per home connection is plenty.

import { parseCommitMessage, parseTag, type UpdateCommit } from '@tvos/shared';

export const API_BASE = process.env.TVOS_UPDATE_API ?? 'https://api.github.com';
const HEADERS = { 'User-Agent': 'TV-OS-updater', Accept: 'application/vnd.github+json' };

export interface ReleaseInfo {
  version: number;
  tag: string;
  publishedAt: string;
  zipUrl: string;
  zipName: string;
  sizeBytes: number;
  shaUrl: string;
  /** release.json: commit, checksum and commits of this release. */
  manifestUrl: string | null;
}

interface Asset {
  name: string;
  browser_download_url: string;
  size: number;
}

async function get(url: string): Promise<Response> {
  const res = await fetch(url, { headers: HEADERS, signal: AbortSignal.timeout(30_000) });
  if (res.status === 403 && res.headers.get('x-ratelimit-remaining') === '0') {
    const reset = Number(res.headers.get('x-ratelimit-reset')) * 1000;
    const at = Number.isFinite(reset) && reset > 0 ? new Date(reset).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) : 'a while';
    throw new Error(`GitHub is busy (rate limit); trying again after ${at}`);
  }
  return res;
}

/** The newest release, or null when there is none yet. */
export async function fetchLatestRelease(repo: string, api = API_BASE): Promise<ReleaseInfo | null> {
  const res = await get(`${api}/repos/${repo}/releases/latest`);
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`GitHub answered ${res.status} for the latest release`);
  const rel = (await res.json()) as { tag_name: string; published_at: string; assets: Asset[] };
  const version = parseTag(rel.tag_name);
  if (version === null) throw new Error(`Release tag "${rel.tag_name}" is not v<number>`);
  const zip = rel.assets.find((a) => /^TVOS-\d+\.zip$/.test(a.name));
  if (!zip) throw new Error(`Release ${rel.tag_name} has no TVOS zip`);
  const sha = rel.assets.find((a) => a.name === `${zip.name}.sha256`);
  if (!sha) throw new Error(`Release ${rel.tag_name} has no checksum for its zip`);
  const manifest = rel.assets.find((a) => a.name === 'release.json');
  return {
    version,
    tag: rel.tag_name,
    publishedAt: rel.published_at,
    zipUrl: zip.browser_download_url,
    zipName: zip.name,
    sizeBytes: zip.size,
    shaUrl: sha.browser_download_url,
    manifestUrl: manifest?.browser_download_url ?? null,
  };
}

/** Commits after `from` up to and including `to`, newest first. */
export async function fetchCommitsBetween(repo: string, from: string, to: string, api = API_BASE): Promise<UpdateCommit[]> {
  const res = await get(`${api}/repos/${repo}/compare/${from}...${to}`);
  if (!res.ok) throw new Error(`GitHub answered ${res.status} comparing versions`);
  const body = (await res.json()) as { commits: { sha: string; commit: { message: string; author: { date: string } } }[] };
  return body.commits
    .map((c) => ({ sha: c.sha, ...parseCommitMessage(c.commit.message), date: c.commit.author.date }))
    .reverse();
}

export async function fetchText(url: string): Promise<string> {
  const res = await get(url);
  if (!res.ok) throw new Error(`Download failed (${res.status}): ${url}`);
  return res.text();
}
