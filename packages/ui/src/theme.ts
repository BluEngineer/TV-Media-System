// Accent + resolution scaling.

import { accentVars } from '@tvos/shared';

/** Sets --accent and its derived tokens (auto-contrast foreground, glow) on :root. */
export function applyAccent(hex: string): void {
  const root = document.documentElement;
  for (const [k, v] of Object.entries(accentVars(hex))) root.style.setProperty(k, v);
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', '#08090b');
}

/**
 * TV resolution independence (§3): 1rem = 16px at 1080 lines, scaled with the
 * window height, so the same layout is pixel-exact at 1080p and 4K.
 */
export function installTvScale(baseHeight = 1080): () => void {
  const apply = () => {
    const h = window.innerHeight || baseHeight;
    const w = window.innerWidth || (baseHeight * 16) / 9;
    // Fit the 16:9 design inside the window (letterboxing odd aspect ratios).
    const scale = Math.min(h / baseHeight, w / ((baseHeight * 16) / 9));
    document.documentElement.style.fontSize = `${(16 * scale).toFixed(3)}px`;
    document.documentElement.style.setProperty('--px', `${scale}`);
  };
  apply();
  window.addEventListener('resize', apply);
  return () => window.removeEventListener('resize', apply);
}
