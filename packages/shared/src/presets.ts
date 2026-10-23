// Picture presets (presets.json): named bundles of panel parameters (§5.6).

import type { ColorTone, InputSource } from './state';

export interface PanelPicture {
  backlight: number;
  contrast: number;
  brightness: number;
  sharpness: number;
  color: number;
  tint: number;
  colorTone: ColorTone;
  /** Hecto-kelvin, only applied when colorTone is "off". */
  colorTemp: number | null;
  /** MDC picture mode code, or null to leave the panel's mode alone. */
  pictureMode: number | null;
  lowLatency: boolean;
}

export interface Preset {
  id: string;
  name: string;
  locked: boolean;
  input: InputSource | null;
  panel: PanelPicture;
}

const base: PanelPicture = {
  backlight: 70,
  contrast: 95,
  brightness: 50,
  sharpness: 30,
  color: 50,
  tint: 50,
  colorTone: 'normal',
  colorTemp: null,
  pictureMode: null,
  lowLatency: false,
};

export const DEFAULT_PRESETS: Preset[] = [
  { id: 'cinema', name: 'Cinema', locked: false, input: null, panel: { ...base, backlight: 55, contrast: 90, brightness: 45, sharpness: 20, colorTone: 'warm1' } },
  { id: 'standard', name: 'Standard', locked: false, input: null, panel: { ...base, backlight: 75, sharpness: 40 } },
  { id: 'decor', name: 'Decor', locked: false, input: null, panel: { ...base, backlight: 40, contrast: 85, color: 55 } },
  { id: 'night', name: 'Night', locked: false, input: null, panel: { ...base, backlight: 20, contrast: 85, brightness: 45, sharpness: 20, color: 45, colorTone: 'warm2' } },
  { id: 'game', name: 'Game', locked: true, input: 'game', panel: { ...base, backlight: 80, lowLatency: true } },
];

export const MEDIA_PRESET_IDS = ['cinema', 'standard', 'decor', 'night'] as const;

/** MDC picture mode codes (python-samsung-mdc PICTURE_MODE_STATE). Which ones a panel accepts depends on the model. */
export const PICTURE_MODES: { code: number; name: string }[] = [
  { code: 0x00, name: 'Dynamic' },
  { code: 0x01, name: 'Standard' },
  { code: 0x02, name: 'Movie' },
  { code: 0x03, name: 'Custom (TV)' },
  { code: 0x04, name: 'Natural' },
  { code: 0x05, name: 'Calibration (TV)' },
  { code: 0x10, name: 'Entertain' },
  { code: 0x11, name: 'Internet' },
  { code: 0x12, name: 'Text' },
  { code: 0x13, name: 'Custom' },
  { code: 0x14, name: 'Advertisement' },
  { code: 0x15, name: 'Information' },
  { code: 0x16, name: 'Calibration' },
  { code: 0x20, name: 'Shop & mall · video' },
  { code: 0x21, name: 'Shop & mall · text' },
  { code: 0x22, name: 'Office & school · video' },
  { code: 0x23, name: 'Office & school · text' },
  { code: 0x24, name: 'Terminal & station · video' },
  { code: 0x25, name: 'Terminal & station · text' },
  { code: 0x26, name: 'Video wall · video' },
  { code: 0x27, name: 'Video wall · text' },
  { code: 0x30, name: 'HDR+' },
];

export const COLOR_TONES: { id: ColorTone; name: string }[] = [
  { id: 'cool2', name: 'Cool 2' },
  { id: 'cool1', name: 'Cool 1' },
  { id: 'normal', name: 'Normal' },
  { id: 'warm1', name: 'Warm 1' },
  { id: 'warm2', name: 'Warm 2' },
  { id: 'off', name: 'Off (use temperature)' },
];

/** Extended colour temperature steps in hecto-kelvin accepted by newer panels. */
export const COLOR_TEMPS: number[] = [28, 30, 35, 40, 45, 50, 55, 60, 65, 70, 75, 80, 85, 90, 95, 100];

/** Blue-light warmth (0–100) as a colour temperature step: 0 = 6500 K, 100 = 2800 K. */
export function warmthToTemp(warmth: number): number {
  const w = Math.max(0, Math.min(100, warmth));
  const target = 65 - ((65 - 28) * w) / 100;
  return COLOR_TEMPS.filter((t) => t <= 65).reduce((a, b) => (Math.abs(b - target) < Math.abs(a - target) ? b : a));
}
