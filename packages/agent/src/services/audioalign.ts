// Music-video sync (§5.12): how far a music video runs ahead of the album version
// of a song (its intro), found by cross-correlating the onset envelopes of both
// soundtracks. Audio comes from yt-dlp piped into ffmpeg: YouTube refuses
// ffmpeg's own requests for the stream URLs.

import { spawn } from 'node:child_process';

const RATE = 8000;
const HOP = 160; // 20 ms frames
export const FPS = RATE / HOP;

/** Decodes the first `seconds` of a YouTube video's soundtrack to 8 kHz mono PCM. */
export function decodeYoutubeAudio(ytdlp: string, ffmpeg: string, videoId: string, seconds: number, timeoutMs = 90_000): Promise<Int16Array> {
  return new Promise((resolve, reject) => {
    const y = spawn(ytdlp, ['--no-warnings', '--quiet', '-f', 'bestaudio[acodec^=opus]/bestaudio', '-o', '-', `https://www.youtube.com/watch?v=${videoId}`], { windowsHide: true });
    const f = spawn(ffmpeg, ['-nostdin', '-loglevel', 'error', '-i', 'pipe:0', '-t', String(seconds), '-ac', '1', '-ar', String(RATE), '-f', 's16le', 'pipe:1'], { windowsHide: true });
    const timer = setTimeout(() => {
      y.kill();
      f.kill();
    }, timeoutMs);
    y.stdout.pipe(f.stdin);
    // ffmpeg stops reading after `seconds`; yt-dlp then hits a broken pipe, which is expected.
    y.stdout.on('error', () => undefined);
    f.stdin.on('error', () => undefined);
    y.on('error', () => undefined);
    const chunks: Buffer[] = [];
    let err = '';
    f.stdout.on('data', (c: Buffer) => chunks.push(c));
    f.stderr.on('data', (d: Buffer) => (err += d.toString()));
    f.on('error', (e) => {
      clearTimeout(timer);
      y.kill();
      reject(e);
    });
    f.on('close', () => {
      clearTimeout(timer);
      y.kill();
      const b = Buffer.concat(chunks);
      const samples = Math.floor(b.length / 2);
      if (samples < RATE * 10) {
        reject(new Error(`No audio for ${videoId}${err ? `: ${err.trim().split('\n').slice(-1)[0]}` : ''}`));
        return;
      }
      // Copy: the concatenated buffer may sit at an odd offset in Node's pool.
      resolve(new Int16Array(b.buffer.slice(b.byteOffset, b.byteOffset + samples * 2)));
    });
  });
}

/** Onset strength per 20 ms frame: the rise in log energy of three crude bands (low, mid, high), summed. */
export function onsetEnvelope(pcm: Int16Array): Float32Array {
  const n = Math.floor(pcm.length / HOP);
  const out = new Float32Array(n);
  const prev = [0, 0, 0];
  let lp1 = 0;
  let lp2 = 0;
  for (let f = 0; f < n; f++) {
    let e0 = 0;
    let e1 = 0;
    let e2 = 0;
    for (let i = f * HOP; i < (f + 1) * HOP; i++) {
      const x = pcm[i] / 32768;
      lp1 += 0.06 * (x - lp1); // ~80 Hz one-pole lowpass at 8 kHz
      lp2 += 0.35 * (x - lp2); // ~600 Hz
      const mid = lp2 - lp1;
      const high = x - lp2;
      e0 += lp1 * lp1;
      e1 += mid * mid;
      e2 += high * high;
    }
    const bands = [Math.log(1e-7 + e0), Math.log(1e-7 + e1), Math.log(1e-7 + e2)];
    if (f > 0) for (let b = 0; b < 3; b++) out[f] += Math.max(0, bands[b] - prev[b]);
    for (let b = 0; b < 3; b++) prev[b] = bands[b];
  }
  return out;
}

/** Pearson correlation of `win` against `vid` starting at frame `at`; -1 when too little overlaps. */
function correlation(win: Float32Array, vid: Float32Array, at: number): number {
  let n = 0;
  let sw = 0;
  let sv = 0;
  let sww = 0;
  let svv = 0;
  let swv = 0;
  const from = Math.max(0, -at);
  const to = Math.min(win.length, vid.length - at);
  for (let i = from; i < to; i++) {
    const w = win[i];
    const v = vid[i + at];
    n++;
    sw += w;
    sv += v;
    sww += w * w;
    svv += v * v;
    swv += w * v;
  }
  if (n < win.length * 0.8) return -1;
  const cov = swv - (sw * sv) / n;
  const vw = sww - (sw * sw) / n;
  const vv = svv - (sv * sv) / n;
  return vw > 0 && vv > 0 ? cov / Math.sqrt(vw * vv) : -1;
}

export interface Alignment {
  /** Video time minus album time. */
  offsetMs: number;
  /** Correlation at the best offset (1 = identical). */
  score: number;
  /** How far the best beats the best offset at least 1 s away from it. */
  margin: number;
}

/**
 * Finds where a window of the album version (from `refStartS`, skipping quiet intros)
 * sits in the video's soundtrack. Searches offsets from -refStartS to +maxOffsetS.
 */
export function align(ref: Float32Array, vid: Float32Array, refStartS = 20, windowS = 60, maxOffsetS = 130): Alignment | null {
  let start = Math.round(refStartS * FPS);
  if (ref.length < start + 20 * FPS) start = 0; // short song: use it from the top
  const win = ref.subarray(start, Math.min(ref.length, start + Math.round(windowS * FPS)));
  if (win.length < 10 * FPS) return null;
  const lags: number[] = [];
  const scores: number[] = [];
  for (let lag = -start; lag <= Math.round(maxOffsetS * FPS); lag++) {
    lags.push(lag);
    scores.push(correlation(win, vid, start + lag));
  }
  let best = 0;
  for (let i = 1; i < scores.length; i++) if (scores[i] > scores[best]) best = i;
  let second = -1;
  for (let i = 0; i < scores.length; i++) if (Math.abs(lags[i] - lags[best]) > FPS) second = Math.max(second, scores[i]);
  if (scores[best] <= 0) return null;
  return { offsetMs: Math.round((lags[best] / FPS) * 1000), score: scores[best], margin: scores[best] - second };
}
