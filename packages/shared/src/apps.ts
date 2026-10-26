// App tiles on the Home screen (apps.json).

export type AppType = 'exe' | 'url' | 'uwp' | 'internal' | 'web';

export interface AppEntry {
  id: string;
  name: string;
  type: AppType;
  /** exe: path to the executable (env vars expanded); uwp: AppUserModelID; internal: screen id. */
  command?: string;
  args?: string[];
  /** url/web apps: the page to open. */
  url?: string;
  /** Process image names that identify this app in the foreground (e.g. "stremio.exe"). */
  processNames?: string[];
  icon?: string;
  tint?: [string, string];
  /** Keep running when going Home (Spotify, Stremio) instead of closing. */
  keepAlive?: boolean;
  /** Map the controller to keyboard keys while this app is in front. */
  padKeys?: boolean;
  /** Per-app key overrides for the phone remote, e.g. { back: "backspace" }. */
  keys?: Partial<Record<'back' | 'ok' | 'playpause' | 'menu', string>>;
  /** Search term for SteamGridDB art. */
  artQuery?: string;
  artOverride?: { hero?: string; logo?: string; grid?: string } | null;
  hidden?: boolean;
  order?: number;
  /** Shown in the Home hero. */
  hero?: { eyebrow?: string; line?: string; primary?: string; secondary?: string };
  /** Alternative executable locations probed when `command` is missing. */
  candidates?: string[];
  /** Extra environment for the app's process when the TV starts it (e.g. browser flags for a WebView2 app). */
  env?: Record<string, string>;
  /** Fill the TV when it opens: full screen, no border, on the TV's screen. */
  fullscreen?: boolean;
}

export const DEFAULT_APPS: AppEntry[] = [
  {
    id: 'stremio',
    name: 'Stremio',
    type: 'exe',
    command: '%LOCALAPPDATA%\\Programs\\LNV\\Stremio-4\\stremio.exe',
    candidates: [
      '%LOCALAPPDATA%\\Programs\\Stremio\\stremio-shell-ng.exe',
      '%LOCALAPPDATA%\\Programs\\Stremio\\Stremio.exe',
      '%ProgramFiles%\\Stremio\\stremio.exe',
    ],
    processNames: ['stremio.exe', 'stremio-shell-ng.exe'],
    icon: 'stremio',
    tint: ['#5b3cc4', '#1f6fd1'],
    keepAlive: true,
    padKeys: true,
    keys: { playpause: 'space', back: 'escape' },
    artQuery: 'Stremio',
    fullscreen: true,
    // Stremio 5 is a WebView2 app: spatial navigation lets the arrow keys move between its
    // links and buttons (OK clicks). Keeps Stremio's own autoplay flag, which this replaces.
    // The local debugging port lets the agent improve D-pad navigation inside its page.
    env: { WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: '--autoplay-policy=no-user-gesture-required --enable-spatial-navigation --remote-debugging-port=9224' },
  },
  {
    id: 'youtube',
    name: 'YouTube',
    type: 'internal',
    command: 'youtube',
    url: 'https://www.youtube.com/tv',
    icon: 'youtube',
    tint: ['#b8312b', '#5e1414'],
    keepAlive: true,
    padKeys: true,
    artQuery: 'YouTube',
  },
  {
    id: 'twitch',
    name: 'Twitch',
    type: 'internal',
    command: 'twitch',
    icon: 'twitch',
    tint: ['#7b4ee0', '#2e1a6e'],
    artQuery: 'Twitch',
  },
  {
    id: 'spotify',
    name: 'Spotify',
    type: 'exe',
    command: '%APPDATA%\\Spotify\\Spotify.exe',
    candidates: ['shell:AppsFolder\\SpotifyAB.SpotifyMusic_zpdnekdrzrea0!Spotify'],
    args: ['--minimized'],
    processNames: ['spotify.exe'],
    icon: 'spotify',
    tint: ['#1d9a50', '#0e4f7a'],
    keepAlive: true,
    artQuery: 'Spotify',
  },
  {
    id: 'photos',
    name: 'Photos',
    type: 'internal',
    command: 'photos',
    icon: 'photos',
    tint: ['#c9852b', '#7a361a'],
  },
  {
    id: 'browser',
    name: 'Browser',
    type: 'internal',
    command: 'browser',
    url: 'https://www.google.com',
    icon: 'browser',
    tint: ['#2f6fc0', '#183a72'],
  },
  {
    id: 'moonlight',
    name: 'Moonlight',
    type: 'exe',
    command: '%ProgramFiles%\\Moonlight Game Streaming\\Moonlight.exe',
    processNames: ['moonlight.exe'],
    icon: 'moonlight',
    tint: ['#3d55e0', '#121c62'],
    artQuery: 'Moonlight Game Streaming',
  },
  {
    id: 'mirror',
    name: 'Mirror',
    type: 'exe',
    command: 'scrcpy.exe',
    candidates: ['%LOCALAPPDATA%\\Microsoft\\WinGet\\Links\\scrcpy.exe', 'C:\\Tools\\scrcpy\\scrcpy.exe'],
    // The agent finds the phone first and passes its own arguments (phonemirror.ts); these are a fallback.
    args: ['--stay-awake', '--window-borderless'],
    processNames: ['scrcpy.exe'],
    fullscreen: true,
    icon: 'mirror',
    tint: ['#1d9184', '#0e4a52'],
  },
  {
    id: 'studio',
    name: 'Decor Studio',
    type: 'internal',
    command: 'decor',
    icon: 'studio',
    tint: ['#c9553a', '#6e263a'],
  },
  {
    id: 'teamviewer',
    name: 'TeamViewer',
    type: 'exe',
    command: '%ProgramFiles%\\TeamViewer\\TeamViewer.exe',
    candidates: ['%ProgramFiles(x86)%\\TeamViewer\\TeamViewer.exe'],
    processNames: ['teamviewer.exe'],
    icon: 'remote',
    tint: ['#1f6fd1', '#0d2f63'],
    keepAlive: true,
    hidden: true,
  },
];

/** Hero copy for an app when nothing more specific is known. */
export const DEFAULT_HERO: Record<string, { eyebrow: string; line: string; primary: string; secondary?: string }> = {
  stremio: { eyebrow: 'Library', line: 'Movies and series from your Stremio library', primary: 'Open Stremio' },
  youtube: { eyebrow: 'Cast ready', line: 'Cast from the YouTube app on your phone, or browse on the TV.', primary: 'Open', secondary: 'Link a phone' },
  twitch: { eyebrow: 'Following', line: 'Live channels you follow', primary: 'Watch', secondary: 'All followed' },
  spotify: { eyebrow: 'Spotify Connect', line: 'Cast from the Spotify app on your phone', primary: 'Now Playing', secondary: 'Open Spotify' },
  photos: { eyebrow: 'File server', line: 'Albums and folders from your NAS', primary: 'Browse', secondary: 'Slideshow' },
  browser: { eyebrow: 'Web', line: 'Your shortcuts, plus a full browser', primary: 'Open', secondary: 'Shortcuts' },
  moonlight: { eyebrow: 'Game stream', line: 'Stream from your gaming PC', primary: 'Connect', secondary: 'Use HDMI 2' },
  mirror: { eyebrow: 'Phone mirror', line: 'Your Android phone on the TV, over Wi-Fi', primary: 'Start', secondary: 'Pair a phone' },
  studio: { eyebrow: 'Decor', line: 'Wallpapers, scenes and rules for when nobody is watching', primary: 'Start decor', secondary: 'Scenes' },
  teamviewer: { eyebrow: 'Remote support', line: 'TeamViewer for remote administration', primary: 'Open' },
  add: { eyebrow: 'Customise', line: 'Add a web shortcut to Home', primary: 'Add shortcut', secondary: 'Advanced settings' },
};
