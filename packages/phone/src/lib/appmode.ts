// Makes the remote behave like an app. Over HTTPS (the Tailscale address) Chrome can
// install it: it then opens without any browser bars. Over plain http on the LAN
// Chrome won't install it, so the page goes full screen on the first tap instead.
// Also asks the browser to keep this site's storage, so the pairing isn't evicted.

import { writable } from 'svelte/store';

interface InstallPrompt extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

const FULLSCREEN_KEY = 'tvos.fullscreen';

/** Running as the installed app (no browser bars to hide). */
export const installed =
  matchMedia('(display-mode: standalone), (display-mode: fullscreen)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;

/** Chrome offered to install the app (only happens over HTTPS). */
export const canInstall = writable(false);
export const fullscreenInBrowser = writable(readPref());

let prompt: InstallPrompt | null = null;

function readPref(): boolean {
  try {
    return localStorage.getItem(FULLSCREEN_KEY) !== 'off';
  } catch {
    return true;
  }
}

export function setFullscreenInBrowser(on: boolean): void {
  try {
    localStorage.setItem(FULLSCREEN_KEY, on ? 'on' : 'off');
  } catch {
    /* private mode */
  }
  fullscreenInBrowser.set(on);
  if (!on && document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
}

export async function install(): Promise<void> {
  if (!prompt) return;
  await prompt.prompt();
  await prompt.userChoice.catch(() => undefined);
  prompt = null;
  canInstall.set(false);
}

export function initAppMode(): void {
  void navigator.storage?.persist?.().catch(() => undefined);

  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    prompt = e as InstallPrompt;
    canInstall.set(true);
  });
  window.addEventListener('appinstalled', () => canInstall.set(false));

  if (installed || !document.fullscreenEnabled) return;
  // Full screen needs a tap (user activation); re-entered on the next tap after the
  // back gesture leaves it. pointerup works even where buttons cancel pointerdown.
  const enter = () => {
    if (!readPref() || document.fullscreenElement) return;
    void document.documentElement.requestFullscreen({ navigationUI: 'hide' }).catch(() => undefined);
  };
  window.addEventListener('pointerup', enter, true);
}
