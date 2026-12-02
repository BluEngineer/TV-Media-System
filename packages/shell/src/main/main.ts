// Electron main process for the TV shell. One fullscreen launcher window (the
// renderer is served by the agent at /tv/), plus child windows for YouTube TV,
// the browser and web shortcuts, and the Advanced Settings window.

import { app, BaseWindow, BrowserWindow, ipcMain, Menu, screen, shell, WebContentsView, type Rectangle } from 'electron';
import fs from 'node:fs';
import path from 'node:path';

const DEV = process.env.TVOS_DEV === '1' || process.argv.includes('--dev');
const FULLSCREEN = process.env.TVOS_FULLSCREEN === '1' || process.argv.includes('--fullscreen');
const AGENT = (process.env.TVOS_AGENT_URL ?? 'http://localhost:8420').replace(/\/$/, '');
const REPO_ROOT = path.resolve(__dirname, '..', '..', '..');
const DATA_DIR = process.env.TVOS_DATA_DIR ?? (DEV ? path.join(REPO_ROOT, '.data') : path.join(process.env.ProgramData ?? 'C:\\ProgramData', 'TVOS'));
const TOKEN_FILE = path.join(DATA_DIR, 'shell.token');
/** Release number from the package's version.json ("dev" in a development copy). */
const VERSION = ((): string => {
  try {
    const v = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'version.json'), 'utf8')) as { version?: unknown };
    return Number.isInteger(v.version) ? String(v.version) : 'dev';
  } catch {
    return 'dev';
  }
})();

let main: BrowserWindow | null = null;
let admin: BrowserWindow | null = null;
/** Widgets (clock, weather) above a Wallpaper Engine wallpaper, whose window covers the launcher. */
let widgetWin: BrowserWindow | null = null;
let widgetSpec: unknown = null;
const children = new Map<string, BrowserWindow | BaseWindow>();

if (!app.requestSingleInstanceLock()) app.quit();
app.on('second-instance', () => focusMain());

// Video autoplay without a click (TV), no throttling when occluded by other apps.
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
app.commandLine.appendSwitch('disable-renderer-backgrounding');

function readToken(): string {
  try {
    return fs.readFileSync(TOKEN_FILE, 'utf8').trim();
  } catch {
    return '';
  }
}

function hwndOf(win: BrowserWindow | BaseWindow): number {
  const buf = win.getNativeWindowHandle();
  return buf.length >= 8 ? Number(buf.readBigUInt64LE(0)) : buf.readUInt32LE(0);
}

// Windowed mode (dev, or a PC that isn't only a TV): where the TV window was and whether it was
// full screen (F11), so it comes back on the same screen, e.g. the panel next to a laptop.
const WINDOW_FILE = path.join(DATA_DIR, 'tv-window.json');
interface SavedWindow {
  bounds: Rectangle;
  fullscreen: boolean;
  /** Name of the screen it was on (e.g. "SyncMaster"), to find the TV again after it was gone. */
  display?: string;
}

function readSaved(): SavedWindow | null {
  try {
    return JSON.parse(fs.readFileSync(WINDOW_FILE, 'utf8')) as SavedWindow;
  } catch {
    return null;
  }
}

function savedWindow(): SavedWindow | null {
  try {
    const w = readSaved();
    if (!w) return null;
    // Only if that spot is still on a connected screen.
    const d = screen.getDisplayMatching(w.bounds);
    const visible = w.bounds.x < d.bounds.x + d.bounds.width && w.bounds.x + w.bounds.width > d.bounds.x && w.bounds.y < d.bounds.y + d.bounds.height && w.bounds.y + w.bounds.height > d.bounds.y;
    return visible ? w : null;
  } catch {
    return null;
  }
}

/** True while the TV's screen is gone and Windows has parked the TV window elsewhere. */
let displaced = false;

let saveTimer: NodeJS.Timeout | null = null;
function saveWindow(): void {
  if (FULLSCREEN || !main || displaced) return;
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    if (!main || main.isDestroyed()) return;
    const fullscreen = main.isFullScreen();
    const prev = savedWindow();
    // In full screen, keep the last windowed bounds (on the same screen) to return to.
    const bounds = fullscreen && prev ? prev.bounds : main.getBounds();
    try {
      fs.writeFileSync(WINDOW_FILE, JSON.stringify({ bounds, fullscreen, display: screen.getDisplayMatching(bounds).label } satisfies SavedWindow));
    } catch {
      /* not important */
    }
  }, 500);
}

/** F11: the TV window and its child windows (YouTube, browser) go full screen on the TV window's screen, or back. */
function toggleFullscreen(): void {
  if (FULLSCREEN || !main) return;
  const on = !main.isFullScreen();
  main.setFullScreen(on);
  const area = screen.getDisplayMatching(main.getBounds()).bounds;
  for (const w of children.values()) {
    if (w.isDestroyed()) continue;
    if (on) w.setBounds(area);
    w.setFullScreen(on);
  }
  saveWindow();
}

const overlaps = (a: Rectangle, b: Rectangle) => a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;

/** The screen the TV window belongs on: by its name, else the one under its saved spot. Null while it's gone. */
function tvScreen(): Electron.Display | null {
  const saved = readSaved();
  if (!saved) return null;
  const all = screen.getAllDisplays();
  const named = saved.display ? all.filter((d) => d.label === saved.display) : [];
  return named.length === 1 ? named[0] : (all.find((d) => overlaps(saved.bounds, d.bounds)) ?? null);
}

/**
 * The TV's screen disappears when the panel goes fully off (its own remote, HDMI asleep), and
 * Windows moves the TV window to another screen. That spot isn't remembered, and as soon as
 * the TV's screen is back the window returns there (full screen again if it was), with its
 * child windows (YouTube, browser).
 */
function followTvScreen(): void {
  if (FULLSCREEN || !main || main.isDestroyed()) return;
  const saved = readSaved();
  if (!saved) return;
  const tv = tvScreen();
  if (!tv) {
    displaced = true;
    return;
  }
  if (screen.getDisplayMatching(main.getBounds()).id === tv.id) {
    displaced = false;
    return;
  }
  displaced = true;
  if (main.isFullScreen()) main.setFullScreen(false);
  main.setBounds(saved.bounds);
  if (saved.fullscreen) {
    main.setFullScreen(true);
    for (const w of children.values()) {
      if (w.isDestroyed()) continue;
      w.setBounds(tv.bounds);
      w.setFullScreen(true);
    }
  }
  displaced = false;
  console.log('[shell] TV window back on its screen', tv.label);
}

/** Windowed dev size: 1920×1080 scaled down to fit the work area, keeping 16:9. */
function windowBounds(): Rectangle {
  const d = screen.getPrimaryDisplay();
  if (FULLSCREEN) return d.bounds;
  const saved = savedWindow();
  if (saved) return saved.bounds;
  const wa = d.workArea;
  const scale = Math.min(1, (wa.width * 0.92) / 1920, (wa.height * 0.92) / 1080);
  const width = Math.round(1920 * scale);
  const height = Math.round(1080 * scale);
  return { x: wa.x + Math.round((wa.width - width) / 2), y: wa.y + Math.round((wa.height - height) / 2), width, height };
}

async function agentUp(): Promise<boolean> {
  try {
    const res = await fetch(`${AGENT}/api/health`, { signal: AbortSignal.timeout(1500) });
    return res.ok;
  } catch {
    return false;
  }
}

async function loadLauncher(): Promise<void> {
  if (!main) return;
  await main.loadFile(path.join(__dirname, 'splash.html'));
  for (;;) {
    if (await agentUp()) break;
    await new Promise((r) => setTimeout(r, 1000));
  }
  await main.loadURL(`${AGENT}/tv/`);
}

function createMain(): void {
  const b = windowBounds();
  main = new BrowserWindow({
    ...b,
    useContentSize: true,
    backgroundColor: '#08090b',
    show: false,
    frame: !FULLSCREEN,
    fullscreen: FULLSCREEN,
    kiosk: FULLSCREEN,
    autoHideMenuBar: true,
    title: 'TV',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      sandbox: true,
      backgroundThrottling: false,
    },
  });
  main.setMenuBarVisibility(false);
  main.once('ready-to-show', () => {
    main?.show();
    if (!FULLSCREEN && savedWindow()?.fullscreen) main?.setFullScreen(true);
  });
  for (const ev of ['moved', 'resized', 'enter-full-screen', 'leave-full-screen'] as const) main.on(ev as 'moved', saveWindow);
  // Screens come and go (the panel switched off and on): keep the TV window on the TV's screen.
  for (const ev of ['display-added', 'display-removed', 'display-metrics-changed'] as const) screen.on(ev as 'display-added', () => setTimeout(followTvScreen, 1500));
  main.once('ready-to-show', () => setTimeout(followTvScreen, 1000));
  main.webContents.on('before-input-event', (event, input) => {
    if (input.type === 'keyDown' && input.key === 'F11') {
      event.preventDefault();
      toggleFullscreen();
    }
  });
  if (FULLSCREEN) {
    // Production (§5.1): stay above the taskbar and stray windows while the launcher is in front.
    main.on('focus', () => {
      main?.setAlwaysOnTop(true, 'screen-saver');
      if (widgetWin && !widgetWin.isDestroyed() && widgetWin.isVisible()) widgetWin.moveTop();
    });
    main.on('blur', () => main?.setAlwaysOnTop(false));
  }
  main.webContents.setWindowOpenHandler(({ url }) => {
    openChild({ kind: 'browser', url, appId: 'browser', toolbar: true });
    return { action: 'deny' };
  });
  main.webContents.on('will-navigate', (e, url) => {
    if (!url.startsWith(AGENT) && !url.startsWith('file:')) e.preventDefault();
  });
  main.webContents.on('render-process-gone', (_e, details) => {
    console.error('[shell] renderer gone', details.reason);
    setTimeout(() => void loadLauncher(), 1000);
  });
  main.webContents.on('did-fail-load', (_e, code, desc, url) => {
    if (url.startsWith(AGENT)) {
      console.error('[shell] load failed', code, desc);
      setTimeout(() => void loadLauncher(), 2000);
    }
  });
  main.on('closed', () => {
    main = null;
    app.quit();
  });
  void loadLauncher();
}

function focusMain(): void {
  if (!main) return;
  if (main.isMinimized()) main.restore();
  main.show();
  main.focus();
  main.moveTop();
}

function notifyChild(id: string | null): void {
  main?.webContents.send('tvos:child', id);
}

interface WindowSpec {
  kind: 'youtube' | 'browser' | 'web';
  url: string;
  appId?: string;
  userAgent?: string;
  toolbar?: boolean;
}

/**
 * The TV window gives up "always on top" so a child window can cover it. Set and cleared once:
 * the agent may have set it through Windows behind Electron's back (after a Wallpaper Engine
 * scene), and Electron skips a change to the state it thinks the window already has.
 */
function stepBack(): void {
  if (!main || main.isDestroyed()) return;
  main.setAlwaysOnTop(true);
  main.setAlwaysOnTop(false);
}

/** YouTube TV keeps running in the background (hidden on Home); browser windows close. */
function openChild(spec: WindowSpec): void {
  const id = spec.kind === 'youtube' ? 'youtube' : spec.appId ?? spec.kind;
  const existing = children.get(id);
  stepBack();
  if (existing && !existing.isDestroyed()) {
    if (spec.kind === 'youtube' && existing instanceof BrowserWindow) {
      if (spec.url && existing.webContents.getURL() !== spec.url && spec.url.includes('#/watch')) void existing.webContents.loadURL(spec.url);
    } else if (spec.kind !== 'youtube') {
      const view = (existing as BaseWindow & { tvosContent?: WebContentsView }).tvosContent;
      if (view && spec.url) void view.webContents.loadURL(spec.url);
    }
    existing.show();
    existing.focus();
    existing.moveTop();
    notifyChild(id);
    return;
  }
  // Child windows cover the TV window: its whole screen when it is full screen (F11 or production).
  const full = FULLSCREEN || !!main?.isFullScreen();
  const b = main ? (full ? screen.getDisplayMatching(main.getBounds()).bounds : main.getContentBounds()) : windowBounds();
  if (spec.kind === 'youtube') {
    const win = new BrowserWindow({
      ...b,
      frame: false,
      fullscreen: full,
      backgroundColor: '#000000',
      autoHideMenuBar: true,
      title: 'YouTube',
      webPreferences: { partition: 'persist:youtube', contextIsolation: true, sandbox: true, backgroundThrottling: false },
    });
    if (spec.userAgent) win.webContents.setUserAgent(spec.userAgent);
    void win.loadURL(spec.url);
    attachChild(id, win, win.webContents);
    return;
  }
  // Browser / web shortcut: BaseWindow with an optional toolbar view above the page.
  const win = new BaseWindow({ ...b, frame: false, fullscreen: full, backgroundColor: '#08090b', title: 'Browser' });
  const content = new WebContentsView({ webPreferences: { partition: 'persist:browser', contextIsolation: true, sandbox: true } });
  const bar = spec.toolbar
    ? new WebContentsView({ webPreferences: { preload: path.join(__dirname, 'bar-preload.cjs'), contextIsolation: true, sandbox: true } })
    : null;
  const layout = () => {
    const { width, height } = win.getContentBounds();
    const barH = bar ? Math.round(56 * (height / 1080)) : 0;
    bar?.setBounds({ x: 0, y: 0, width, height: barH });
    content.setBounds({ x: 0, y: barH, width, height: height - barH });
  };
  if (bar) {
    win.contentView.addChildView(bar);
    void bar.webContents.loadFile(path.join(__dirname, 'browserbar.html'));
    const sendUrl = () => bar.webContents.send('bar:url', content.webContents.getURL(), content.webContents.navigationHistory.canGoBack());
    content.webContents.on('did-navigate', sendUrl);
    content.webContents.on('did-navigate-in-page', sendUrl);
    bar.webContents.on('did-finish-load', sendUrl);
    (win as BaseWindow & { tvosBar?: WebContentsView }).tvosBar = bar;
  }
  win.contentView.addChildView(content);
  (win as BaseWindow & { tvosContent?: WebContentsView }).tvosContent = content;
  content.webContents.setWindowOpenHandler(({ url }) => {
    void content.webContents.loadURL(url);
    return { action: 'deny' };
  });
  win.on('resize', layout);
  layout();
  void content.webContents.loadURL(spec.url);
  content.webContents.focus();
  attachChild(id, win, content.webContents);
}

function attachChild(id: string, win: BrowserWindow | BaseWindow, wc: Electron.WebContents): void {
  children.set(id, win);
  // Back: browser history first, then close (YouTube handles Escape itself).
  wc.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown') return;
    if (input.key === 'F11') {
      event.preventDefault();
      toggleFullscreen();
      return;
    }
    if (input.key === 'F1') {
      // Home from any TV window (keyboard / TeamViewer), same as the controller's Home button.
      event.preventDefault();
      focusMain();
      main?.webContents.send('tvos:nav', 'home');
      return;
    }
    const back = input.key === 'BrowserBack' || (input.alt && input.key === 'ArrowLeft');
    if (back && id !== 'youtube') {
      event.preventDefault();
      if (wc.navigationHistory.canGoBack()) wc.navigationHistory.goBack();
      else closeChild(id);
    }
  });
  if (win instanceof BrowserWindow) {
    win.on('app-command', (_e, cmd) => {
      if (cmd !== 'browser-backward') return;
      if (id === 'youtube') {
        // The mouse's back button: YouTube TV goes back on Escape.
        wc.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' });
        wc.sendInputEvent({ type: 'keyUp', keyCode: 'Escape' });
      } else if (wc.navigationHistory.canGoBack()) wc.navigationHistory.goBack();
      else closeChild(id);
    });
  }
  win.on('closed', () => {
    children.delete(id);
    notifyChild(null);
    focusMain();
  });
  win.on('focus', () => notifyChild(id));
  notifyChild(id);
}

function closeChild(id: string): void {
  const w = children.get(id);
  if (!w || w.isDestroyed()) return;
  w.close();
}

/** Home: hide windows that keep running (YouTube), close the rest, front the launcher. */
function closeChildren(keep: string[] = ['youtube']): void {
  for (const [id, w] of children) {
    if (w.isDestroyed()) continue;
    if (keep.includes(id)) w.hide();
    else w.close();
  }
  notifyChild(null);
  focusMain();
}

function openAdmin(): void {
  if (admin && !admin.isDestroyed()) {
    admin.show();
    admin.focus();
    return;
  }
  const d = screen.getPrimaryDisplay().workArea;
  admin = new BrowserWindow({
    width: Math.min(1440, d.width - 80),
    height: Math.min(920, d.height - 80),
    backgroundColor: '#0d0e11',
    title: 'TV OS · Advanced Settings',
    autoHideMenuBar: true,
    webPreferences: { contextIsolation: true, sandbox: true },
  });
  admin.setAlwaysOnTop(FULLSCREEN, 'floating');
  // Links out of Advanced Settings (Twitch's activate page, developer consoles) open in the PC's
  // own browser, where the accounts are signed in: a bare Electron window has none of that.
  admin.webContents.setWindowOpenHandler(({ url }) => {
    if (!/^https?:/i.test(url) || url.startsWith(AGENT)) return { action: 'allow' };
    void shell.openExternal(url);
    return { action: 'deny' };
  });
  void admin.loadURL(`${AGENT}/admin/?token=${encodeURIComponent(readToken())}`);
  admin.on('closed', () => {
    admin = null;
    focusMain();
  });
}

// ───── YouTube TV: read what plays (for the phone's mini controls) and control it ─────

const READ_MEDIA = `(() => {
  const v = document.querySelector('video');
  if (!v || !(v.currentSrc || v.src) || !isFinite(v.duration)) return null;
  const md = navigator.mediaSession && navigator.mediaSession.metadata;
  const art = md && md.artwork && md.artwork.length ? md.artwork[md.artwork.length - 1].src : null;
  return { title: md ? md.title : document.title, artist: md ? md.artist : '', artUrl: art, positionSec: v.currentTime, durationSec: v.duration, paused: v.paused };
})()`;

let lastMediaKey = '';
setInterval(async () => {
  const yt = children.get('youtube');
  let media: unknown = null;
  if (yt instanceof BrowserWindow && !yt.isDestroyed()) {
    try {
      media = await yt.webContents.executeJavaScript(READ_MEDIA, true);
    } catch {
      media = null;
    }
  }
  // Send changes, plus a position refresh every few seconds while playing.
  const m = media as { title: string; paused: boolean; positionSec: number } | null;
  const key = m ? `${m.title}|${m.paused}|${Math.floor(m.positionSec / 5)}` : 'none';
  if (key !== lastMediaKey) {
    lastMediaKey = key;
    main?.webContents.send('tvos:media', media);
  }
}, 1000);

/**
 * Widgets over a Wallpaper Engine wallpaper. During ambient mode Wallpaper Engine's window
 * sits above the launcher (the agent keeps it there), so the clock and weather get a
 * transparent, click-through window that never takes focus, always on top, covering the
 * launcher's display. The launcher sends what to draw; null hides it.
 */
function setWidgets(spec: unknown): void {
  widgetSpec = spec;
  if (!spec) {
    if (widgetWin && !widgetWin.isDestroyed()) widgetWin.hide();
    return;
  }
  if (!main) return;
  const bounds = screen.getDisplayMatching(main.getBounds()).bounds;
  if (!widgetWin || widgetWin.isDestroyed()) {
    const win = new BrowserWindow({
      ...bounds,
      transparent: true,
      backgroundColor: '#00000000',
      frame: false,
      focusable: false,
      skipTaskbar: true,
      resizable: false,
      movable: false,
      hasShadow: false,
      show: false,
      title: 'TV widgets',
      webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, sandbox: true, backgroundThrottling: false },
    });
    win.setIgnoreMouseEvents(true);
    // Keep its own title (not the page's "TV"), so it's never mistaken for the launcher window.
    win.on('page-title-updated', (e) => e.preventDefault());
    win.webContents.on('did-finish-load', () => {
      win.webContents.send('tvos:widgets', widgetSpec);
      if (widgetSpec) showWidgets(win);
    });
    widgetWin = win;
    void win.loadURL(`${AGENT}/tv/?widgets=1`);
    return;
  }
  widgetWin.webContents.send('tvos:widgets', spec);
  widgetWin.setBounds(bounds);
  showWidgets(widgetWin);
}

function showWidgets(win: BrowserWindow): void {
  win.setAlwaysOnTop(true, 'screen-saver');
  if (!win.isVisible()) win.showInactive();
  win.moveTop();
}

ipcMain.on('tvos:youtube', (_e, action: string, value?: number) => {
  const yt = children.get('youtube');
  if (!(yt instanceof BrowserWindow) || yt.isDestroyed()) return;
  const n = Number(value ?? 0);
  const js: Record<string, string> = {
    toggle: 'v.paused ? v.play() : v.pause()',
    play: 'v.play()',
    pause: 'v.pause()',
    seek: `v.currentTime = ${Math.max(0, n)}`,
    forward: 'v.currentTime = Math.min(v.duration, v.currentTime + 30)',
    back: 'v.currentTime = Math.max(0, v.currentTime - 10)',
  };
  if (!js[action]) return;
  void yt.webContents.executeJavaScript(`(() => { const v = document.querySelector('video'); if (v) { ${js[action]}; } })()`, true).catch(() => undefined);
});

// Screenshot of the launcher window for Advanced Settings → Health (remote diagnostics).
ipcMain.handle('tvos:capture', async () => {
  if (!main) return false;
  const img = await main.webContents.capturePage();
  const dir = path.join(DATA_DIR, 'captures');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'tv.jpg'), img.toJPEG(85));
  return true;
});

ipcMain.handle('tvos:info', () => ({ token: readToken(), hwnd: main ? hwndOf(main) : null, pid: process.pid, version: VERSION, dev: DEV }));
ipcMain.on('tvos:openWindow', (_e, spec: WindowSpec) => openChild(spec));
ipcMain.on('tvos:closeWindows', (_e, keep?: string[]) => closeChildren(keep));
ipcMain.on('tvos:openAdmin', () => openAdmin());
ipcMain.on('tvos:focusSelf', () => focusMain());
ipcMain.on('tvos:reload', () => main?.webContents.reload());
ipcMain.on('tvos:widgets', (_e, spec: unknown) => setWidgets(spec));

// Browser toolbar
function barTarget(e: Electron.IpcMainEvent): { win: BaseWindow; content: WebContentsView; id: string } | null {
  for (const [id, w] of children) {
    const ext = w as BaseWindow & { tvosBar?: WebContentsView; tvosContent?: WebContentsView };
    if (ext.tvosBar?.webContents === e.sender && ext.tvosContent) return { win: w as BaseWindow, content: ext.tvosContent, id };
  }
  return null;
}
ipcMain.on('bar:go', (e, url: string) => {
  const t = barTarget(e);
  if (!t) return;
  let u = url.trim();
  if (!/^[a-z]+:\/\//i.test(u)) u = /\s/.test(u) || !u.includes('.') ? `https://www.google.com/search?q=${encodeURIComponent(u)}` : `https://${u}`;
  void t.content.webContents.loadURL(u);
  t.content.webContents.focus();
});
ipcMain.on('bar:back', (e) => barTarget(e)?.content.webContents.navigationHistory.goBack());
ipcMain.on('bar:forward', (e) => barTarget(e)?.content.webContents.navigationHistory.goForward());
ipcMain.on('bar:reload', (e) => barTarget(e)?.content.webContents.reload());
ipcMain.on('bar:close', (e) => {
  const t = barTarget(e);
  if (t) closeChild(t.id);
});

app.whenReady().then(() => {
  // No menu bar on any TV window: Alt (from a keyboard, a remote app or a foreground trick)
  // would otherwise show Electron's "File, Edit, View" bar. The TV handles its own keys.
  Menu.setApplicationMenu(null);
  createMain();
});
app.on('window-all-closed', () => app.quit());
