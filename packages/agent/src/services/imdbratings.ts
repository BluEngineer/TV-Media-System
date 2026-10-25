// IMDb ratings for every film and series on the Media tab, from IMDb's own daily dataset
// (title.ratings.tsv.gz, about 9 MB: each title's average rating and number of votes; free for
// personal use). Cinemeta only has ratings for part of its catalogue and none for most new
// releases. The file is downloaded once a day and searched for the ids the rows show.

import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ReadableStream as WebReadableStream } from 'node:stream/web';
import zlib from 'node:zlib';
import { createLog, errMsg } from '../log';
import { dirs } from '../paths';

const log = createLog('imdb');
const SOURCE = 'https://datasets.imdbws.com/title.ratings.tsv.gz';
const FILE = path.join(dirs.data, 'imdb-ratings.tsv.gz');
const MAX_AGE = 24 * 3600_000;
/** With fewer votes the average says little (a title rated by its own cast and crew). */
export const MIN_VOTES = 100;

/** "tt0111161\t9.3\t3000000" → its id and rating ("9.3"), or null for a header or too few votes. */
export function ratingFromLine(line: string): { id: string; rating: string } | null {
  const [id, avg, votes] = line.split('\t');
  if (!id?.startsWith('tt') || !avg || Number(votes) < MIN_VOTES) return null;
  const n = Number(avg);
  return Number.isFinite(n) && n > 0 ? { id, rating: n.toFixed(1) } : null;
}

/** Ratings for the wanted ids from the gzipped dataset; ids it lacks (or with too few votes) map to null. */
export async function readRatings(gz: Readable, want: Set<string>): Promise<Map<string, string | null>> {
  const out = new Map<string, string | null>();
  const unzip = gz.pipe(zlib.createGunzip());
  const lines = readline.createInterface({ input: unzip, crlfDelay: Infinity });
  try {
    for await (const line of lines) {
      const id = line.slice(0, line.indexOf('\t'));
      if (!want.has(id)) continue;
      out.set(id, ratingFromLine(line)?.rating ?? null);
      if (out.size === want.size) break;
    }
  } finally {
    // Stopping early leaves the file open otherwise, and Windows won't replace an open file.
    lines.close();
    unzip.destroy();
    gz.destroy();
  }
  for (const id of want) if (!out.has(id)) out.set(id, null);
  return out;
}

export class ImdbRatings {
  /** Looked up so far: rating, or null for none worth showing. Cleared when a newer file arrives. */
  private known = new Map<string, string | null>();
  private fileAt = 0;
  private failedAt = 0;
  private queue: Promise<unknown> = Promise.resolve();

  /** A rating already looked up (null: none worth showing); undefined when not looked up yet. */
  peek(id: string): string | null | undefined {
    return this.known.get(id);
  }

  /**
   * Ratings for these ids (only IMDb ids count). Empty when the dataset can't be had: then
   * callers keep whatever rating they had (Cinemeta's).
   */
  lookup(ids: Iterable<string>): Promise<Map<string, string | null>> {
    const want = new Set([...ids].filter((id) => /^tt\d+$/.test(id)));
    // One at a time: a refresh while the file downloads waits for it instead of fetching it again.
    const run = this.queue.then(() => this.find(want));
    this.queue = run.catch(() => undefined);
    return run;
  }

  private async find(want: Set<string>): Promise<Map<string, string | null>> {
    const at = await this.ensureFile();
    if (!at) return new Map();
    if (at !== this.fileAt) {
      this.known.clear();
      this.fileAt = at;
    }
    const missing = new Set([...want].filter((id) => !this.known.has(id)));
    if (missing.size) {
      const found = await readRatings(fs.createReadStream(FILE), missing);
      for (const [id, r] of found) this.known.set(id, r);
    }
    return new Map([...want].map((id) => [id, this.known.get(id) ?? null]));
  }

  /** The dataset on disk, fetched again once a day; its time, or 0 when there is none. */
  private async ensureFile(): Promise<number> {
    const have = fs.existsSync(FILE) ? fs.statSync(FILE).mtimeMs : 0;
    if (have && Date.now() - have < MAX_AGE) return have;
    if (Date.now() - this.failedAt < 3600_000) return have;
    const part = `${FILE}.part`;
    try {
      const res = await fetch(SOURCE, { signal: AbortSignal.timeout(120_000) });
      if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
      await pipeline(Readable.fromWeb(res.body as WebReadableStream), fs.createWriteStream(part));
      if (fs.statSync(part).size < 1_000_000) throw new Error('file too small');
      fs.renameSync(part, FILE);
      log.info('IMDb ratings downloaded', { mb: Math.round(fs.statSync(FILE).size / 1e5) / 10 });
      return fs.statSync(FILE).mtimeMs;
    } catch (e) {
      fs.rmSync(part, { force: true });
      this.failedAt = Date.now();
      log.warn('IMDb ratings download failed', { error: errMsg(e) });
      return have;
    }
  }
}
