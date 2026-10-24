// "Listen on this phone": plays the PC's sound here (earbuds) from the agent's /ws/audio stream,
// for owners and guests. It lives outside the screens so switching tabs keeps it going, and it
// plays through a media element so Android keeps it running with the screen off.
//
// The stream is raw 16-bit stereo PCM at the PC's rate. A small ring buffer holds ~60 ms (enough for
// Wi-Fi jitter), resamples to the phone's rate, and jumps ahead when more than 0.25 s piles up, so
// the delay behind the picture stays as small as Wi-Fi allows. On https (Tailscale) it runs in an
// AudioWorklet; Chrome hides AudioWorklet on plain http (the remote over Wi-Fi), so there the same
// ring runs on the page in a ScriptProcessor (bigger blocks, a little more delay).

import { writable, get } from 'svelte/store';
import type { AgentClient } from '@tvos/ui';

export interface ListenState {
  on: boolean;
  status: 'off' | 'connecting' | 'playing' | 'waiting' | 'error';
  /** Mute the room speakers while listening (the phones still hear everything). */
  silence: boolean;
  error: string | null;
}

export const listen = writable<ListenState>({ on: false, status: 'off', silence: true, error: null });

const WORKLET = `
class TvosPlayer extends AudioWorkletProcessor {
  constructor() {
    super();
    this.cap = 96000;                       // ring buffer, frames (~2 s)
    this.buf = new Float32Array(this.cap * 2);
    this.w = 0; this.r = 0; this.n = 0; this.frac = 0;
    this.ratio = 1; this.target = 2880; this.max = 12000; this.primed = false;
    this.port.onmessage = (e) => {
      const d = e.data;
      if (d && d.cfg) {
        this.ratio = d.cfg.rate / sampleRate;
        this.target = Math.round(d.cfg.rate * 0.06);
        this.max = Math.round(d.cfg.rate * 0.25);
        return;
      }
      const pcm = new Int16Array(d);
      const frames = pcm.length >> 1;
      for (let i = 0; i < frames; i++) {
        this.buf[this.w * 2] = pcm[i * 2] / 32768;
        this.buf[this.w * 2 + 1] = pcm[i * 2 + 1] / 32768;
        this.w = (this.w + 1) % this.cap;
      }
      this.n = Math.min(this.cap - 1, this.n + frames);
      if (this.n > this.max) {                // fell behind: skip to near the newest audio
        const drop = this.n - this.target;
        this.r = (this.r + drop) % this.cap;
        this.n -= drop;
      }
    };
  }
  process(_inputs, outputs) {
    const L = outputs[0][0], R = outputs[0][1] || L;
    if (!this.primed && this.n >= this.target) this.primed = true;
    for (let i = 0; i < L.length; i++) {
      if (!this.primed || this.n < 2) { L[i] = 0; R[i] = 0; this.primed = false; continue; }
      const a = this.r, b = (this.r + 1) % this.cap, f = this.frac;
      L[i] = this.buf[a * 2] * (1 - f) + this.buf[b * 2] * f;
      R[i] = this.buf[a * 2 + 1] * (1 - f) + this.buf[b * 2 + 1] * f;
      this.frac += this.ratio;
      while (this.frac >= 1) { this.frac -= 1; this.r = (this.r + 1) % this.cap; this.n--; }
    }
    return true;
  }
}
registerProcessor('tvos-player', TvosPlayer);
`;

/** The worklet's ring buffer for plain http pages (keep the two in step). */
export class Ring {
  private cap = 96000;
  private buf = new Float32Array(this.cap * 2);
  private w = 0;
  private r = 0;
  private n = 0;
  private frac = 0;
  private ratio = 1;
  private target = 2880;
  private max = 12000;
  private primed = false;

  /** blockFrames: output frames per callback; the buffer must cover one block on top of the jitter margin. */
  configure(rate: number, outRate: number, blockFrames: number): void {
    this.ratio = rate / outRate;
    this.target = Math.round(rate * 0.06 + blockFrames * this.ratio);
    this.max = this.target + Math.round(rate * 0.2);
  }

  push(data: ArrayBuffer): void {
    const pcm = new Int16Array(data);
    const frames = pcm.length >> 1;
    for (let i = 0; i < frames; i++) {
      this.buf[this.w * 2] = pcm[i * 2] / 32768;
      this.buf[this.w * 2 + 1] = pcm[i * 2 + 1] / 32768;
      this.w = (this.w + 1) % this.cap;
    }
    this.n = Math.min(this.cap - 1, this.n + frames);
    if (this.n > this.max) {
      const drop = this.n - this.target;
      this.r = (this.r + drop) % this.cap;
      this.n -= drop;
    }
  }

  render(L: Float32Array, R: Float32Array): void {
    if (!this.primed && this.n >= this.target) this.primed = true;
    for (let i = 0; i < L.length; i++) {
      if (!this.primed || this.n < 2) {
        L[i] = 0;
        R[i] = 0;
        this.primed = false;
        continue;
      }
      const a = this.r;
      const b = (this.r + 1) % this.cap;
      const f = this.frac;
      L[i] = this.buf[a * 2] * (1 - f) + this.buf[b * 2] * f;
      R[i] = this.buf[a * 2 + 1] * (1 - f) + this.buf[b * 2 + 1] * f;
      this.frac += this.ratio;
      while (this.frac >= 1) {
        this.frac -= 1;
        this.r = (this.r + 1) % this.cap;
        this.n--;
      }
    }
  }
}

const BLOCK = 2048; // ScriptProcessor block: ~45 ms at 44.1–48 kHz

let ctx: AudioContext | null = null;
let node: AudioNode | null = null;
let el: HTMLAudioElement | null = null;
/** Hands a chunk of PCM / the stream's rate to whichever player runs (worklet or page). */
let feed: (data: ArrayBuffer) => void = () => undefined;
let configure: (rate: number) => void = () => undefined;
let ws: WebSocket | null = null;
let retry: number | undefined;
let lastData = 0;
let watchdog: number | undefined;

function set(patch: Partial<ListenState>): void {
  listen.update((s) => ({ ...s, ...patch }));
}

/** Starts listening. Call it from the tap itself: Android only starts audio from a user gesture. */
export async function startListening(client: AgentClient): Promise<void> {
  if (get(listen).on) return;
  set({ on: true, status: 'connecting', error: null });
  try {
    const ac = new AudioContext({ latencyHint: 'interactive' });
    ctx = ac;
    const dest = ac.createMediaStreamDestination();
    if (ac.audioWorklet) {
      const url = URL.createObjectURL(new Blob([WORKLET], { type: 'application/javascript' }));
      await ac.audioWorklet.addModule(url);
      URL.revokeObjectURL(url);
      const w = new AudioWorkletNode(ac, 'tvos-player', { outputChannelCount: [2] });
      w.connect(dest);
      node = w;
      feed = (data) => w.port.postMessage(data, [data]);
      configure = (rate) => w.port.postMessage({ cfg: { rate } });
    } else {
      const ring = new Ring();
      const p = ac.createScriptProcessor(BLOCK, 0, 2);
      p.onaudioprocess = (e) => ring.render(e.outputBuffer.getChannelData(0), e.outputBuffer.getChannelData(1));
      p.connect(dest);
      node = p;
      ring.configure(44100, ac.sampleRate, BLOCK);
      feed = (data) => ring.push(data);
      configure = (rate) => ring.configure(rate, ac.sampleRate, BLOCK);
    }
    el = new Audio();
    el.srcObject = dest.stream;
    await el.play();
    await ac.resume();
    try {
      if ('mediaSession' in navigator) {
        navigator.mediaSession.metadata = new MediaMetadata({ title: 'TV sound', artist: 'Listening on this phone' });
        navigator.mediaSession.setActionHandler('pause', () => stopListening());
        navigator.mediaSession.setActionHandler('stop', () => stopListening());
      }
    } catch {
      /* not available on this page: the button still stops it */
    }
    connect(client);
    // No sound data for a while = the PC isn't playing anything (that is normal) or the link dropped.
    watchdog = window.setInterval(() => {
      const s = get(listen);
      if (s.status === 'playing' && Date.now() - lastData > 1500) set({ status: 'waiting' });
    }, 1000);
  } catch (e) {
    stopListening();
    set({ status: 'error', error: (e as Error).message });
  }
}

function connect(client: AgentClient): void {
  const u = new URL('/ws/audio', location.origin);
  u.protocol = u.protocol === 'https:' ? 'wss:' : 'ws:';
  u.searchParams.set('silence', get(listen).silence ? '1' : '0');
  const token = client.token();
  const as = new URLSearchParams(location.search).get('as');
  if (token) u.searchParams.set('token', token);
  else if (as) u.searchParams.set('as', as);
  const sock = new WebSocket(u);
  sock.binaryType = 'arraybuffer';
  ws = sock;
  sock.onmessage = (ev) => {
    if (typeof ev.data === 'string') {
      const m = JSON.parse(ev.data) as { t: string; rate?: number };
      if (m.t === 'format' && m.rate) configure(m.rate);
      return;
    }
    lastData = Date.now();
    feed(ev.data as ArrayBuffer);
    if (get(listen).status !== 'playing') set({ status: 'playing' });
  };
  sock.onclose = (ev) => {
    if (ws !== sock || !get(listen).on) return;
    if (ev.code === 4001 || ev.code === 1008) {
      stopListening();
      set({ status: 'error', error: 'Guest access has ended' });
      return;
    }
    // Wi-Fi blip or PC restart: keep trying while the button is on.
    set({ status: 'connecting' });
    retry = window.setTimeout(() => get(listen).on && connect(client), 1500);
  };
}

export function stopListening(): void {
  clearTimeout(retry);
  clearInterval(watchdog);
  const sock = ws;
  ws = null;
  sock?.close();
  if (node instanceof ScriptProcessorNode) node.onaudioprocess = null;
  node?.disconnect();
  node = null;
  feed = () => undefined;
  configure = () => undefined;
  el?.pause();
  if (el) el.srcObject = null;
  el = null;
  void ctx?.close();
  ctx = null;
  set({ on: false, status: 'off' });
}

/** Room speakers off (default) or on while listening; tells the PC right away. */
export function setSilence(on: boolean): void {
  set({ silence: on });
  if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ t: 'silence', on }));
}
