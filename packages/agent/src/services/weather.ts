// Weather for the top bar: Open-Meteo, no API key.

import type { Ctx } from '../ctx';
import { createLog, errMsg } from '../log';

const log = createLog('weather');

const WMO: Record<number, string> = {
  0: 'Clear', 1: 'Mostly clear', 2: 'Partly cloudy', 3: 'Overcast', 45: 'Fog', 48: 'Rime fog',
  51: 'Light drizzle', 53: 'Drizzle', 55: 'Heavy drizzle', 56: 'Freezing drizzle', 57: 'Freezing drizzle',
  61: 'Light rain', 63: 'Rain', 65: 'Heavy rain', 66: 'Freezing rain', 67: 'Freezing rain',
  71: 'Light snow', 73: 'Snow', 75: 'Heavy snow', 77: 'Snow grains',
  80: 'Showers', 81: 'Showers', 82: 'Heavy showers', 85: 'Snow showers', 86: 'Snow showers',
  95: 'Thunderstorm', 96: 'Thunderstorm, hail', 99: 'Thunderstorm, hail',
};

export class WeatherService {
  private timer: NodeJS.Timeout | null = null;

  constructor(private ctx: Ctx) {}

  start(): void {
    void this.refresh();
    this.timer = setInterval(() => void this.refresh(), 20 * 60_000);
    let lastLoc = JSON.stringify(this.ctx.config.get().location);
    this.ctx.config.on('change', (c) => {
      const loc = JSON.stringify(c.location);
      if (loc !== lastLoc) {
        lastLoc = loc;
        this.ctx.hub.update((s) => {
          s.system.location = c.location;
        });
        void this.refresh();
      }
    });
    this.ctx.hub.update((s) => {
      s.system.location = this.ctx.config.get().location;
    });
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
  }

  async refresh(): Promise<void> {
    const { lat, lon } = this.ctx.config.get().location;
    try {
      const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&current=temperature_2m,weather_code&timezone=auto`;
      const res = await fetch(url, { signal: AbortSignal.timeout(10_000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as { current?: { temperature_2m: number; weather_code: number } };
      const cur = data.current;
      if (!cur) return;
      this.ctx.hub.update((s) => {
        s.system.weather = { tempC: Math.round(cur.temperature_2m), code: cur.weather_code, label: WMO[cur.weather_code] ?? '', updatedAt: Date.now() };
      });
    } catch (e) {
      log.debug('Weather fetch failed', { error: errMsg(e) });
    }
  }
}
