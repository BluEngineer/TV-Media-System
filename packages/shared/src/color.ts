// Colour helpers for the user-selectable accent (§5.22) and palette handling.

export interface RGB { r: number; g: number; b: number }
export interface HSL { h: number; s: number; l: number }

export const DARK_FG = '#08090b';
export const LIGHT_FG = '#ffffff';

export function normalizeHex(input: string): string | null {
  let s = input.trim().replace(/^#/, '');
  if (/^[0-9a-f]{3}$/i.test(s)) s = s.split('').map((c) => c + c).join('');
  if (!/^[0-9a-f]{6}$/i.test(s)) return null;
  return '#' + s.toUpperCase();
}

export function hexToRgb(hex: string): RGB {
  const n = normalizeHex(hex) ?? '#000000';
  return {
    r: parseInt(n.slice(1, 3), 16),
    g: parseInt(n.slice(3, 5), 16),
    b: parseInt(n.slice(5, 7), 16),
  };
}

export function rgbToHex({ r, g, b }: RGB): string {
  const h = (v: number) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0');
  return ('#' + h(r) + h(g) + h(b)).toUpperCase();
}

export function rgba(hex: string, alpha: number): string {
  const { r, g, b } = hexToRgb(hex);
  return `rgba(${r},${g},${b},${alpha})`;
}

/** WCAG relative luminance. */
export function luminance(hex: string): number {
  const { r, g, b } = hexToRgb(hex);
  const ch = (v: number) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * ch(r) + 0.7152 * ch(g) + 0.0722 * ch(b);
}

export function contrastRatio(a: string, b: string): number {
  const la = luminance(a);
  const lb = luminance(b);
  const [hi, lo] = la > lb ? [la, lb] : [lb, la];
  return (hi + 0.05) / (lo + 0.05);
}

/** Text colour for text on an accent fill: whichever of dark/light reads better. */
export function accentForeground(accent: string): string {
  return contrastRatio(accent, DARK_FG) >= contrastRatio(accent, LIGHT_FG) ? DARK_FG : LIGHT_FG;
}

export function rgbToHsl({ r, g, b }: RGB): HSL {
  const rn = r / 255, gn = g / 255, bn = b / 255;
  const max = Math.max(rn, gn, bn), min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  let h = 0, s = 0;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    if (max === rn) h = (gn - bn) / d + (gn < bn ? 6 : 0);
    else if (max === gn) h = (bn - rn) / d + 2;
    else h = (rn - gn) / d + 4;
    h *= 60;
  }
  return { h, s: s * 100, l: l * 100 };
}

export function hslToRgb({ h, s, l }: HSL): RGB {
  const sn = s / 100, ln = l / 100;
  const k = (n: number) => (n + h / 30) % 12;
  const a = sn * Math.min(ln, 1 - ln);
  const f = (n: number) => ln - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  return { r: f(0) * 255, g: f(8) * 255, b: f(4) * 255 };
}

export function hexToHsl(hex: string): HSL {
  return rgbToHsl(hexToRgb(hex));
}

export function hslToHex(hsl: HSL): string {
  return rgbToHex(hslToRgb(hsl));
}

/** CSS custom properties derived from one accent colour. */
export function accentVars(accent: string): Record<string, string> {
  const hex = normalizeHex(accent) ?? '#C6F432';
  return {
    '--accent': hex,
    '--accent-fg': accentForeground(hex),
    '--accent-glow': rgba(hex, 0.45),
    '--accent-soft': rgba(hex, 0.14),
    '--accent-line': rgba(hex, 0.6),
  };
}

/** Darkens/lightens a colour by mixing with black/white; t in -1..1. */
export function shade(hex: string, t: number): string {
  const { r, g, b } = hexToRgb(hex);
  const target = t < 0 ? 0 : 255;
  const p = Math.abs(t);
  return rgbToHex({ r: r + (target - r) * p, g: g + (target - g) * p, b: b + (target - b) * p });
}
