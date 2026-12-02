// Update decisions without side effects: when the TV may ask, when an update installs
// itself at night, which versions not to offer again, and reading the update history.

import fs from 'node:fs';
import type { TvState, UpdateResult } from '@tvos/shared';

/** "Later": ask again the next day. */
export const LATER_MS = 20 * 3600_000;
/** After this long of "Later", install by itself at night. */
export const AUTO_INSTALL_AFTER_MS = 3 * 24 * 3600_000;
export const CHECK_EVERY_MS = 3600_000;
export const FIRST_CHECK_MS = 120_000;

/**
 * The popup only appears on the TV's own screens, with nothing playing and nobody gaming.
 * `tvInFront`: the TV window is the foreground window (a TV page without a window of its own,
 * a development preview in a browser, counts too; see launcherInFront in server/commands.ts).
 */
export function shouldPrompt(s: TvState, now: number, snoozedUntil: number | null, tvInFront = s.foreground.launcher): boolean {
  if (s.update.phase !== 'ready') return false;
  if (snoozedUntil && now < snoozedUntil) return false;
  if (!s.shell.connected || !tvInFront || s.shell.childWindow) return false;
  if (s.decor.active || s.shell.screen === 'nowplaying') return false;
  if (s.player.active && !s.player.paused) return false;
  if (s.gaming.running.length > 0 || s.gaming.launch) return false;
  return s.panel.power !== 'off';
}

/** Ready for 3 days, between 03:00 and 05:00 local time, and nothing busy (TV off, nothing playing). */
export function nightInstallDue(now: Date, readySince: number | null, autoInstall: boolean, busy: string | null): boolean {
  if (!autoInstall || readySince === null || busy) return false;
  if (now.getTime() - readySince < AUTO_INSTALL_AFTER_MS) return false;
  const h = now.getHours();
  return h >= 3 && h < 5;
}

/** A version whose install failed is not offered by itself again (a newer one, or "Try again", is). */
export function isBad(version: number, history: UpdateResult[], retried: number[]): boolean {
  return !retried.includes(version) && history.some((h) => !h.ok && h.to === version);
}

/** history.jsonl: one result per line, oldest first; broken lines are skipped; the last 20. */
export function readHistory(file: string): UpdateResult[] {
  let text: string;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch {
    return [];
  }
  const out: UpdateResult[] = [];
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    try {
      const r = JSON.parse(line) as UpdateResult;
      if (typeof r.to === 'number' && typeof r.ok === 'boolean') out.push(r);
    } catch {
      /* a line cut off by a power cut */
    }
  }
  return out.slice(-20);
}
