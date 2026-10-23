// Electron preload bridge (window.tvos). In a plain browser (dev preview) it's
// absent and window-opening falls back to new tabs.

export interface WindowSpec {
  kind: 'youtube' | 'browser' | 'web';
  url: string;
  appId?: string;
  userAgent?: string;
  toolbar?: boolean;
}

export interface Bridge {
  info(): Promise<{ token: string; hwnd: number | null; pid: number; version: string; dev: boolean }>;
  openWindow(spec: WindowSpec): void;
  closeWindows(keep?: string[]): void;
  openAdmin(): void;
  focusSelf(): void;
  reload(): void;
  onChild(cb: (id: string | null) => void): void;
  /** Saves a screenshot of the launcher window to <data>/captures/tv.jpg. */
  capture(): Promise<boolean>;
  /** Controls the YouTube TV window's video element. */
  youtube(action: string, value?: number): void;
  /** What's playing in the YouTube TV window (null when nothing). */
  onMedia(cb: (media: { title: string; artist: string; artUrl: string | null; positionSec: number; durationSec: number; paused: boolean } | null) => void): void;
  /** Keys pressed in another TV window that the launcher handles (F1 = Home). */
  onNav(cb: (action: 'home') => void): void;
}

export const bridge: Bridge | null = (window as unknown as { tvos?: Bridge }).tvos ?? null;

export function openWindow(spec: WindowSpec): void {
  if (bridge) bridge.openWindow(spec);
  else window.open(spec.url, '_blank', 'noopener');
}

export function openAdmin(): void {
  if (bridge) bridge.openAdmin();
  else window.open('/admin/', '_blank', 'noopener');
}
