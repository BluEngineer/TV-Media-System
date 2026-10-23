// Samsung MDC command codes and value tables.
// Sources: python-samsung-mdc (vgavro/samsung-mdc, commands.py) and the Samsung
// "Multiple Display Control Protocol" spec v13.7c. Every code here still has to be
// verified on the PH55 (see docs/VERIFY.md); support varies per model and firmware.

export const CMD = {
  STATUS: 0x00, // get: power, volume, mute, input, aspect, n-time, f-time
  VIDEO: 0x04, // get: contrast, brightness, sharpness, color, tint, colorTone, colorTemp, 0
  RGB: 0x06, // get: contrast, brightness, colorTone, colorTemp, 0, rGain, gGain, bGain
  PIP_STATUS: 0x07, // get: pipSize, pipSource, 0, 0
  SERIAL_NUMBER: 0x0b,
  ERROR_STATUS: 0x0d, // lamp, temperature, brightness sensor, no-sync, current temp, fan
  SOFTWARE_VERSION: 0x0e,
  MODEL_NUMBER: 0x10,
  POWER: 0x11,
  VOLUME: 0x12,
  MUTE: 0x13,
  INPUT_SOURCE: 0x14,
  CONTRAST: 0x24,
  BRIGHTNESS: 0x25,
  SHARPNESS: 0x26,
  COLOR: 0x27,
  TINT: 0x28,
  PIP_ONOFF: 0x3c,
  COLOR_TONE: 0x3e,
  COLOR_TEMPERATURE: 0x3f,
  PIP_SOURCE: 0x40,
  PIP_SIZE: 0x42,
  PIP_LOCATE: 0x43,
  SOUND_SELECT: 0x47, // PIP sound: 0 main, 1 sub
  MANUAL_LAMP: 0x58, // backlight 0-100
  PICTURE_MODE: 0x71,
  MODEL_NAME: 0x8a,
  EDIT_NAME: 0xaf,
  VIRTUAL_REMOTE: 0xb0,
  NETWORK_STANDBY: 0xb5,
  CLOCK_S: 0xc5,
  AUTO_SOURCE: 0xca, // sub 0x81 = auto source switch on/off
  PANEL: 0xf9, // panel (screen) on/off without full power-off
  ACK: 0xff,
} as const;

export const POWER = { OFF: 0x00, ON: 0x01, REBOOT: 0x02 } as const;

export const INPUT = {
  PC: 0x14,
  DVI: 0x18,
  MAGIC_INFO: 0x20,
  HDMI1: 0x21,
  HDMI1_PC: 0x22,
  HDMI2: 0x23,
  HDMI2_PC: 0x24,
  DISPLAY_PORT_1: 0x25,
  DISPLAY_PORT_2: 0x26,
  DISPLAY_PORT_3: 0x27,
  HDMI3: 0x31,
  HDMI3_PC: 0x32,
  HDMI4: 0x33,
  HDMI4_PC: 0x34,
} as const;

export const INPUT_NAMES: Record<number, string> = Object.fromEntries(
  Object.entries(INPUT).map(([k, v]) => [v, k.replace(/_/g, ' ')]),
);

/** The panel reports "HDMIx_PC" variants on get; settable codes are the plain ones. */
export function canonicalInput(code: number): number {
  switch (code) {
    case INPUT.HDMI1_PC: return INPUT.HDMI1;
    case INPUT.HDMI2_PC: return INPUT.HDMI2;
    case INPUT.HDMI3_PC: return INPUT.HDMI3;
    case INPUT.HDMI4_PC: return INPUT.HDMI4;
    default: return code;
  }
}

export const COLOR_TONE = { COOL_2: 0x00, COOL_1: 0x01, NORMAL: 0x02, WARM_1: 0x03, WARM_2: 0x04, OFF: 0x50 } as const;

export type ToneName = 'cool2' | 'cool1' | 'normal' | 'warm1' | 'warm2' | 'off';

export const TONE_TO_CODE: Record<ToneName, number> = {
  cool2: COLOR_TONE.COOL_2,
  cool1: COLOR_TONE.COOL_1,
  normal: COLOR_TONE.NORMAL,
  warm1: COLOR_TONE.WARM_1,
  warm2: COLOR_TONE.WARM_2,
  off: COLOR_TONE.OFF,
};

export function toneFromCode(code: number): ToneName {
  const hit = (Object.entries(TONE_TO_CODE) as [ToneName, number][]).find(([, v]) => v === code);
  return hit ? hit[0] : 'normal';
}

/** PIP size codes (spec 0x42). */
export const PIP_SIZE = { OFF: 0x00, DOUBLE_1: 0x04, DOUBLE_2: 0x05, MEDIUM: 0x06, LARGE: 0x07, SMALL: 0x08, DOUBLE_3: 0x09, CUSTOM: 0x10 } as const;

/** PIP location codes (spec 0x43). */
export const PIP_LOCATE = { OFF: 0x00, UPPER_LEFT: 0x01, UPPER_RIGHT: 0x02, LOWER_RIGHT: 0x03, LOWER_LEFT: 0x04 } as const;

export type CornerName = 'tl' | 'tr' | 'bl' | 'br';
export const CORNER_TO_CODE: Record<CornerName, number> = {
  tl: PIP_LOCATE.UPPER_LEFT,
  tr: PIP_LOCATE.UPPER_RIGHT,
  br: PIP_LOCATE.LOWER_RIGHT,
  bl: PIP_LOCATE.LOWER_LEFT,
};

export function cornerFromCode(code: number): CornerName {
  const hit = (Object.entries(CORNER_TO_CODE) as [CornerName, number][]).find(([, v]) => v === code);
  return hit ? hit[0] : 'br';
}

export type PipSizeName = 'small' | 'medium' | 'large';
export const PIP_SIZE_TO_CODE: Record<PipSizeName, number> = { small: PIP_SIZE.SMALL, medium: PIP_SIZE.MEDIUM, large: PIP_SIZE.LARGE };

export function pipSizeFromCode(code: number): PipSizeName {
  if (code === PIP_SIZE.MEDIUM) return 'medium';
  if (code === PIP_SIZE.LARGE) return 'large';
  return 'small';
}

/** Edit-name code that makes some Samsung firmwares treat an input as a game console. */
export const EDIT_NAME_GAME = 0x07;
