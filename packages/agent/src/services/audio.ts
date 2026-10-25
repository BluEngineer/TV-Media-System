// Audio outputs (§5.5 Audio, §5.6 Game audio): "Speakerset" is a Windows audio
// endpoint on the PC; "TV speakers" is the panel (audio over HDMI, volume via MDC).
// Switching output changes the Windows default endpoint through tvos-helper.
// "Speakerset" follows Windows: whatever non-TV device Windows plays through (laptop
// speakers, an audio interface, headphones) is the one the volume keys turn.

import type { AudioOutput, InputSource } from '@tvos/shared';
import type { Ctx } from '../ctx';
import { helper } from '../win/helper';
import { createLog, errMsg } from '../log';

const log = createLog('audio');

interface HelperDevice {
  id: string;
  name: string;
  isDefault: boolean;
  volume: number;
  muted: boolean;
}

const DISPLAY_AUDIO = /samsung|syncmaster|display audio|hdmi|displayport|nvidia high definition|intel\(r\) display|amd high definition/i;
/** The panel's own audio device (Samsung panels often report the monitor name "SyncMaster"). */
const PANEL_AUDIO = /samsung|syncmaster/i;

export class AudioService {
  private devices: HelperDevice[] = [];
  private timer: NodeJS.Timeout | null = null;
  private refreshedAt = 0;

  constructor(private ctx: Ctx) {}

  async start(): Promise<void> {
    const cfg = this.ctx.config.get().audio;
    this.ctx.hub.update((s) => {
      s.audio.output = cfg.output;
      s.audio.gameAudio = cfg.gameAudio;
      s.audio.volumes = { ...cfg.volumes };
      s.audio.mapped = { speakerset: cfg.speakersetDeviceId, tv: cfg.tvDeviceId };
    });
    if (!helper.ready) {
      log.warn('Audio helper not available; output switching disabled');
      return;
    }
    await this.refresh();
    this.autoMap();
    this.timer = setInterval(() => void this.refresh(), 10_000);
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
  }

  async refresh(): Promise<void> {
    try {
      this.devices = await helper.call<HelperDevice[]>('audio.list');
      this.refreshedAt = Date.now();
    } catch (e) {
      this.ctx.hub.update((s) => {
        s.audio.available = false;
      });
      log.warn('Listing audio devices failed', { error: errMsg(e) });
      return;
    }
    const def = this.devices.find((d) => d.isDefault);
    // Windows plays through another PC device now (picked in Windows): the speakers follow it.
    const was = this.ctx.hub.s.audio.mapped;
    if (def && def.id !== was.tv && def.id !== was.speakerset) {
      log.info('Speakers follow the Windows default output', { device: def.name });
      this.setMapping(def.id, was.tv);
    }
    const mapped = this.ctx.hub.s.audio.mapped;
    const spk = this.devices.find((d) => d.id === mapped.speakerset);
    this.ctx.hub.update((s) => {
      s.audio.available = true;
      s.audio.devices = this.devices.map(({ id, name, isDefault }) => ({ id, name, isDefault }));
      if (spk) {
        s.audio.volumes.speakerset = spk.volume;
        s.audio.muted.speakerset = spk.muted;
      }
      // Someone changed the default device in Windows: follow it.
      if (def && def.id === mapped.speakerset) s.audio.output = 'speakerset';
      else if (def && def.id === mapped.tv) s.audio.output = 'tv';
    });
  }

  /** First-run guess: the current default device is the speakerset unless it looks like a display. */
  private autoMap(): void {
    const cfg = this.ctx.config.get().audio;
    if (cfg.speakersetDeviceId && cfg.tvDeviceId) return;
    const def = this.devices.find((d) => d.isDefault);
    const speakerset = cfg.speakersetDeviceId ?? (def && !DISPLAY_AUDIO.test(def.name) ? def.id : this.devices.find((d) => !DISPLAY_AUDIO.test(d.name))?.id ?? null);
    const tv = cfg.tvDeviceId ?? this.devices.find((d) => PANEL_AUDIO.test(d.name))?.id ?? this.devices.find((d) => DISPLAY_AUDIO.test(d.name))?.id ?? null;
    this.setMapping(speakerset, tv);
    log.info('Audio devices auto-mapped (change in Advanced Settings > Audio)', {
      speakerset: this.devices.find((d) => d.id === speakerset)?.name,
      tv: this.devices.find((d) => d.id === tv)?.name,
    });
  }

  setMapping(speakerset: string | null, tv: string | null): void {
    this.ctx.config.update((c) => {
      c.audio.speakersetDeviceId = speakerset;
      c.audio.tvDeviceId = tv;
    });
    this.ctx.hub.update((s) => {
      s.audio.mapped = { speakerset, tv };
    });
  }

  async setOutput(out: AudioOutput): Promise<void> {
    const id = this.ctx.hub.s.audio.mapped[out];
    this.ctx.hub.update((s) => {
      s.audio.output = out;
    });
    this.ctx.config.update((c) => {
      c.audio.output = out;
    });
    if (!id) throw new Error(`No Windows audio device mapped to ${out === 'tv' ? 'TV speakers' : 'Speakerset'}`);
    await helper.call('audio.setDefault', { deviceId: id });
    // The panel's own volume (MDC) does the loudness for TV speakers; keep Windows at 100.
    if (out === 'tv') await helper.call('audio.setVolume', { deviceId: id, volume: 100 }).catch(() => undefined);
    log.info('Audio output switched', { out });
    this.ctx.mirror?.outputChanged();
  }

  setGameAudio(out: AudioOutput): void {
    this.ctx.hub.update((s) => {
      s.audio.gameAudio = out;
    });
    this.ctx.config.update((c) => {
      c.audio.gameAudio = out;
    });
  }

  async setVolume(out: AudioOutput, value: number): Promise<void> {
    const v = Math.max(0, Math.min(100, Math.round(value)));
    this.ctx.hub.update((s) => {
      s.audio.volumes[out] = v;
    });
    this.ctx.config.update((c) => {
      c.audio.volumes[out] = v;
    });
    if (out === 'tv') {
      await this.ctx.panel.setVolume(v);
      return;
    }
    const id = this.ctx.hub.s.audio.mapped.speakerset;
    if (!id) throw new Error('No Windows audio device mapped to Speakerset');
    await helper.call('audio.setVolume', { deviceId: id, volume: v });
  }

  /** The output the volume rocker acts on: game audio target on HDMI 2, else the active output. */
  activeTarget(): AudioOutput {
    const s = this.ctx.hub.s;
    return s.panel.input === 'game' ? s.audio.gameAudio : s.audio.output;
  }

  async step(delta: number): Promise<void> {
    // Pick up a device switch made in Windows a moment ago, so the key turns what's playing.
    if (helper.ready && Date.now() - this.refreshedAt > 2000) await this.refresh();
    const target = this.activeTarget();
    await this.setVolume(target, this.ctx.hub.s.audio.volumes[target] + delta);
  }

  async toggleMute(out?: AudioOutput): Promise<void> {
    if (helper.ready && Date.now() - this.refreshedAt > 2000) await this.refresh();
    const target = out ?? this.activeTarget();
    const next = !this.ctx.hub.s.audio.muted[target];
    this.ctx.hub.update((s) => {
      s.audio.muted[target] = next;
    });
    if (target === 'tv') await this.ctx.panel.setMute(next);
    else {
      const id = this.ctx.hub.s.audio.mapped.speakerset;
      if (id) await helper.call('audio.setMute', { deviceId: id, mute: next });
    }
  }

  /** Called by the panel poll so the TV speaker slider follows the panel's own remote. */
  syncTvVolume(volume: number, muted: boolean): void {
    const a = this.ctx.hub.s.audio;
    if (a.volumes.tv === volume && a.muted.tv === muted) return;
    this.ctx.hub.update((s) => {
      s.audio.volumes.tv = volume;
      s.audio.muted.tv = muted;
    });
  }

  onInputChanged(source: InputSource): void {
    if (source === 'game') log.info('HDMI 2 active; game audio goes to', { target: this.ctx.hub.s.audio.gameAudio });
  }
}
