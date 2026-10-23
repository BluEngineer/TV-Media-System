// Small formatting helpers shared by TV and phone.

export function formatClock(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`;
}

export function formatMinutesLeft(ms: number): string {
  const min = Math.max(0, Math.round(ms / 60000));
  if (min >= 60) {
    const h = Math.floor(min / 60);
    return `${h} h ${String(min % 60).padStart(2, '0')} min left`;
  }
  return `${min} min left`;
}

export function hhmm(date: Date): string {
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}

/** Live playback position, extrapolated from the agent's last sample. */
export function livePosition(progressMs: number, sampledAt: number, playing: boolean, durationMs: number, now = Date.now()): number {
  if (!playing || !sampledAt) return progressMs;
  return Math.min(durationMs || Infinity, progressMs + (now - sampledAt));
}
