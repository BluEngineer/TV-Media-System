// D-pad navigation inside Stremio 5. Stremio is a WebView2 app; the TV starts it with a local
// debugging port (see its `env` in DEFAULT_APPS), and this injects a small script into its
// page. The arrow keys then move focus to the nearest link, button or poster in that
// direction, including ones Chromium's own arrow navigation skips (Stremio marks its sidebar
// tabs and many buttons tabindex=-1) and ones scrolled out of view (it only scrolled in small
// steps towards those), and keep the focused one in the middle of the screen. Inside the
// player the arrows keep their own meaning (seek, volume) and OK pauses and resumes.

import { createHash } from 'node:crypto';
import WebSocket from 'ws';
import { createLog, errMsg } from '../log';

const log = createLog('stremio-nav');
const PORT = 9224;

/**
 * Runs in Stremio's page. Injecting the same version twice does nothing; a newer version
 * replaces the older one's key handling (the agent can be updated while Stremio runs).
 */
const SOURCE = `(() => {
  const V = '__VERSION__';
  const old = window.__tvosNav;
  if (old && old.v === V) return;
  if (old) {
    removeEventListener('keydown', old.key, true);
    removeEventListener('hashchange', old.hash);
  }
  const SEL = 'a[href], button, input, textarea, select, [tabindex], [role="button"]';
  const style = document.getElementById('tvos-nav-style') || document.createElement('style');
  style.id = 'tvos-nav-style';
  style.textContent = '.tvos-focus { outline: 3px solid #fff !important; outline-offset: 3px !important; border-radius: 10px; }';
  (document.head || document.documentElement).appendChild(style);

  const shown = (el) => {
    if (el.disabled) return false;
    const r = el.getBoundingClientRect();
    if (r.width < 6 || r.height < 6) return false;
    const s = getComputedStyle(el);
    return s.visibility !== 'hidden' && s.display !== 'none' && s.pointerEvents !== 'none' && Number(s.opacity) > 0.05;
  };
  // Innermost targets only (a card's inner button rather than the card around it).
  const candidates = () => {
    const all = [...document.querySelectorAll(SEL)].filter(shown);
    return all.filter((el) => !all.some((o) => o !== el && el.contains(o)));
  };

  let cur = null;
  const current = () => (cur && cur.isConnected && shown(cur) ? cur : document.activeElement && document.activeElement !== document.body ? document.activeElement : null);

  const gap = (a1, a2, b1, b2) => (b2 < a1 ? a1 - b2 : b1 > a2 ? b1 - a2 : 0);
  function pick(dir) {
    const list = candidates();
    const from = current();
    if (!from || !list.includes(from)) {
      // First press: the first big thing in view (a poster), from the top left.
      const area = (el) => { const r = el.getBoundingClientRect(); return r.width * r.height; };
      const inView = list.filter((el) => { const r = el.getBoundingClientRect(); return r.bottom > 0 && r.top < innerHeight; });
      const pool = inView.length ? inView : list;
      const biggest = Math.max(...pool.map(area));
      return pool.filter((el) => area(el) >= biggest / 2).sort((x, y) => { const a = x.getBoundingClientRect(), b = y.getBoundingClientRect(); return a.top - b.top || a.left - b.left; })[0] || null;
    }
    const a = from.getBoundingClientRect();
    const ax = a.left + a.width / 2, ay = a.top + a.height / 2;
    let best = null, bestScore = Infinity;
    for (const el of list) {
      if (el === from) continue;
      const b = el.getBoundingClientRect();
      const bx = b.left + b.width / 2, by = b.top + b.height / 2;
      let main, cross;
      if (dir === 'down') { if (!(by > ay + 8 && b.bottom > a.bottom)) continue; main = b.top - a.bottom; cross = gap(a.left, a.right, b.left, b.right); }
      else if (dir === 'up') { if (!(by < ay - 8 && b.top < a.top)) continue; main = a.top - b.bottom; cross = gap(a.left, a.right, b.left, b.right); }
      else if (dir === 'right') { if (!(bx > ax + 8)) continue; main = b.left - a.right; cross = gap(a.top, a.bottom, b.top, b.bottom); }
      else { if (!(bx < ax - 8)) continue; main = a.left - b.right; cross = gap(a.top, a.bottom, b.top, b.bottom); }
      // Straight lines first; among those the nearest, then the most centred. Things of a
      // similar size win (poster to poster, past a card's small extra button or a row's
      // "See All" link); those are still reached when nothing else lies that way.
      const vertical = dir === 'up' || dir === 'down';
      const sizes = (a.width * a.height) / (b.width * b.height);
      const odd = sizes > 4 || sizes < 0.25 ? 150 : 0;
      const score = Math.max(0, main) + cross * 4 + odd + (vertical ? Math.abs(bx - ax) : Math.abs(by - ay)) * 0.05;
      if (score < bestScore) { bestScore = score; best = el; }
    }
    return best;
  }

  function go(el) {
    document.querySelectorAll('.tvos-focus').forEach((e) => e.classList.remove('tvos-focus'));
    cur = el;
    el.classList.add('tvos-focus');
    el.focus({ preventScroll: true });
    el.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'smooth' });
  }

  // An open menu or dialog (not the labels/toggles that open one, which are always there).
  const menuOpen = () => [...document.querySelectorAll('[role="dialog"], [class*="modal"], [class*="popup"], [class*="Modal"], [class*="Popup"]')]
    .some((el) => !/label|toggle/i.test(String(el.className)) && shown(el));

  const key = (e) => {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    const ae = document.activeElement;
    const typing = !!ae && (/^(INPUT|TEXTAREA|SELECT)$/.test(ae.tagName) || ae.isContentEditable);
    // The remote's Back (Escape): Stremio itself does nothing with it outside menus, so go back a
    // page (out of the player too). An open menu or a text field still gets it to close.
    if (e.key === 'Escape') {
      if (typing || menuOpen() || location.hash.split('?')[0] === '#/') return;
      e.preventDefault();
      e.stopImmediatePropagation();
      history.back();
      return;
    }
    if (location.hash.startsWith('#/player')) {
      // OK (Enter) pauses and resumes, like a tap on Space (the player ignores Enter). The player
      // reads the key by name or by code, so the tap carries both. Its other keys stay its own.
      if (e.key === 'Enter' && !typing && !menuOpen()) {
        e.preventDefault();
        e.stopImmediatePropagation();
        const target = document.activeElement || document.body;
        for (const type of ['keydown', 'keyup']) {
          const ev = new KeyboardEvent(type, { key: ' ', code: 'Space', bubbles: true, cancelable: true });
          Object.defineProperty(ev, 'keyCode', { get: () => 32 });
          Object.defineProperty(ev, 'which', { get: () => 32 });
          target.dispatchEvent(ev);
        }
      }
      return;
    }
    const dir = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right' }[e.key];
    if (dir) {
      if (typing && (dir === 'left' || dir === 'right')) return; // move the text cursor
      const next = pick(dir);
      if (next) { e.preventDefault(); e.stopImmediatePropagation(); go(next); }
      return;
    }
    if (e.key === 'Enter' && !typing) {
      const el = current();
      // Links and buttons activate on Enter by themselves; div buttons need a click.
      if (el && !el.matches('a[href], button')) { e.preventDefault(); el.click(); }
    }
  };
  // A new page (Stremio navigates without reloading): start from its first item on the next press.
  const hash = () => { cur = null; document.querySelectorAll('.tvos-focus').forEach((el) => el.classList.remove('tvos-focus')); };
  addEventListener('keydown', key, true);
  addEventListener('hashchange', hash);
  window.__tvosNav = { v: V, key, hash };
})();`;
const SCRIPT = SOURCE.replace('__VERSION__', createHash('sha1').update(SOURCE).digest('hex').slice(0, 10));

/**
 * Resume the way Stremio's own Continue watching does: its core knows the stream used last
 * and where it stopped (deepLinks.player); without one, the episode's stream list. Answers
 * 'waiting' while the core is still loading, 'unknown' when it doesn't list the title.
 */
function resumeScript(id: string): string {
  return `(async () => {
  const core = window.core;
  if (!core || !core.getState) return 'waiting';
  let st;
  try { st = await core.getState('continue_watching_preview'); } catch (e) { return 'waiting'; }
  const items = (st && st.items) || [];
  if (!items.length) return 'waiting';
  const it = items.find((i) => i._id === ${JSON.stringify(id)});
  const link = it && it.deepLinks && (it.deepLinks.player || it.deepLinks.metaDetailsStreams);
  if (!link) return 'unknown';
  location.hash = link.replace(/^#/, '');
  return it.deepLinks.player ? 'player' : 'streams';
})()`;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export class StremioNav {
  private ws: WebSocket | null = null;
  private timer: NodeJS.Timeout | null = null;
  private connecting = false;
  private seq = 100;
  private pending = new Map<number, (value: unknown) => void>();

  /** Runs an expression in Stremio's page; null when not attached or it took too long. */
  async evaluate<T>(expression: string, timeoutMs = 8000): Promise<T | null> {
    const ws = this.ws;
    if (ws?.readyState !== WebSocket.OPEN) return null;
    const id = ++this.seq;
    return new Promise<T | null>((resolve) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        resolve(null);
      }, timeoutMs);
      this.pending.set(id, (v) => {
        clearTimeout(timer);
        resolve(v as T);
      });
      ws.send(JSON.stringify({ id, method: 'Runtime.evaluate', params: { expression, awaitPromise: true, returnByValue: true } }));
    });
  }

  /**
   * Continue watching `id` in Stremio: straight into the player with the last stream when its
   * core knows one, else the stream list. Null when Stremio's page isn't reachable in time
   * (started without the debugging port) or doesn't list the title.
   */
  async resume(id: string, timeoutMs: number): Promise<'player' | 'streams' | null> {
    const until = Date.now() + timeoutMs;
    while (Date.now() < until) {
      await this.ensure();
      const r = await this.evaluate<string>(resumeScript(id), 5000);
      if (r === 'player' || r === 'streams') return r;
      if (r === 'unknown') return null;
      await sleep(500);
    }
    return null;
  }

  start(): void {
    // Cheap while Stremio isn't running: the local port just refuses.
    this.timer = setInterval(() => void this.ensure(), 5000);
    this.timer.unref();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.ws?.close();
  }

  /** Attaches to Stremio's page (if it runs with the debugging port) and injects the script once per connection. */
  async ensure(): Promise<void> {
    if (this.ws?.readyState === WebSocket.OPEN) {
      // Again every few seconds: a no-op while this version is in the page, and it covers reloads.
      this.ws.send(JSON.stringify({ id: 3, method: 'Runtime.evaluate', params: { expression: SCRIPT } }));
      return;
    }
    if (this.ws || this.connecting) return;
    this.connecting = true;
    try {
      const res = await fetch(`http://127.0.0.1:${PORT}/json`, { signal: AbortSignal.timeout(1000) }).catch(() => null);
      if (!res?.ok) return;
      const targets = (await res.json()) as { type: string; url: string; webSocketDebuggerUrl?: string }[];
      const page = targets.find((t) => t.type === 'page' && /stremio/i.test(t.url) && t.webSocketDebuggerUrl);
      if (!page?.webSocketDebuggerUrl) return;
      const ws = new WebSocket(page.webSocketDebuggerUrl);
      await new Promise<void>((resolve, reject) => {
        ws.once('open', () => resolve());
        ws.once('error', reject);
      });
      this.ws = ws;
      ws.on('close', () => {
        if (this.ws === ws) this.ws = null;
      });
      ws.on('message', (raw) => {
        let m: { id?: number; result?: { result?: { value?: unknown } } };
        try {
          m = JSON.parse(raw.toString());
        } catch {
          return;
        }
        const done = m.id !== undefined ? this.pending.get(m.id) : undefined;
        if (!done) return;
        this.pending.delete(m.id!);
        done(m.result?.result?.value ?? null);
      });
      ws.on('error', () => undefined);
      // Every page load (a reload, an update) and the page as it is now.
      ws.send(JSON.stringify({ id: 0, method: 'Page.enable' }));
      ws.send(JSON.stringify({ id: 1, method: 'Page.addScriptToEvaluateOnNewDocument', params: { source: SCRIPT } }));
      ws.send(JSON.stringify({ id: 2, method: 'Runtime.evaluate', params: { expression: SCRIPT } }));
      log.info('D-pad navigation added to Stremio');
    } catch (e) {
      log.debug('Could not attach to Stremio', { error: errMsg(e) });
    } finally {
      this.connecting = false;
    }
  }
}
