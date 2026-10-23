import '@tvos/ui/tokens.css';
import './phone.css';
import { mount } from 'svelte';
import App from './App.svelte';

if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
  navigator.serviceWorker.register('/sw.js').catch(() => undefined);
}

mount(App, { target: document.getElementById('app')! });

// A phone keeps the remote open for days. When the PC has a newer build (the page's script name
// changes with every build), reload into it: checked whenever the app comes back to the front.
async function checkForUpdate(): Promise<void> {
  try {
    const html = await (await fetch('/', { cache: 'no-store' })).text();
    const latest = /src="(\/assets\/index-[^"]+\.js)"/.exec(html)?.[1];
    const mine = [...document.querySelectorAll<HTMLScriptElement>('script[src]')].map((s) => new URL(s.src).pathname).find((p) => p.startsWith('/assets/index-'));
    if (latest && mine && latest !== mine) location.reload();
  } catch {
    /* PC unreachable: keep what we have */
  }
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') void checkForUpdate();
});
setInterval(() => {
  if (document.visibilityState === 'visible') void checkForUpdate();
}, 5 * 60_000);
