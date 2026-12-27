/* The colours Bento gives to pick from (tags, the cards of the weekly notes, the accent), and
 * what is worked out of a colour. This file imports nothing, so every file can ask it. */

/** The colours a tag can have, in the order of the picker (three rows of six: warm, cool, the
 *  rest). The ink colours of the sketches (notes/canvas/palette.ts) and tones between them. */
export const TAG_COLORS: Record<string, string> = {
  red: '#ff5a4e',
  coral: '#ff8a65',
  orange: '#f29d49',
  amber: '#f2b544',
  yellow: '#f4d35e',
  lime: '#b9d85c',
  green: '#4cc38a',
  mint: '#7fdcb5',
  teal: '#45c4c0',
  sky: '#6cc3ff',
  blue: '#5b9dff',
  indigo: '#7f8cf7',
  violet: '#a99cf5',
  purple: '#c58bf2',
  pink: '#f06ba8',
  rose: '#ff8fa3',
  sand: '#cdb892',
  grey: '#9c9c9c',
};

export interface Hsv {
  /** 0 to 360. */
  h: number;
  /** 0 to 1. */
  s: number;
  v: number;
}
type Rgb = [number, number, number];

/** "#5b9dff" of what was typed ("5B9DFF", "#59f"), else undefined. */
export function hexOf(value: unknown): string | undefined {
  const m = typeof value === 'string' ? /^#?([0-9a-f]{6}|[0-9a-f]{3})$/i.exec(value.trim()) : null;
  if (!m) return undefined;
  const hex = m[1].length === 3 ? [...m[1]].map((c) => c + c).join('') : m[1];
  return `#${hex.toLowerCase()}`;
}

const rgbOf = (hex: string): Rgb => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as Rgb;
const toHex = (rgb: Rgb): string => `#${rgb.map((c) => Math.round(Math.max(0, Math.min(255, c))).toString(16).padStart(2, '0')).join('')}`;

export function toHsv(hex: string): Hsv {
  const [r, g, b] = rgbOf(hex).map((c) => c / 255);
  const max = Math.max(r, g, b);
  const d = max - Math.min(r, g, b);
  const h = !d ? 0 : max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return { h: (h * 60 + 360) % 360, s: max ? d / max : 0, v: max };
}

export function fromHsv({ h, s, v }: Hsv): string {
  const part = (n: number) => {
    const k = (n + h / 60) % 6;
    return (v - v * s * Math.max(0, Math.min(k, 4 - k, 1))) * 255;
  };
  return toHex([part(5), part(3), part(1)]);
}

const light = (hex: string): number => {
  const [r, g, b] = rgbOf(hex).map((c) => (c / 255 <= 0.04045 ? c / 255 / 12.92 : ((c / 255 + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
/** How well one colour can be read on another: 1 (not at all) to 21. */
export function contrast(a: string, b: string): number {
  const [x, y] = [light(a), light(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

const mix = (a: string, b: string, part: number): string => {
  const [x, y] = [rgbOf(a), rgbOf(b)];
  return toHex(x.map((c, i) => c * part + y[i] * (1 - part)) as Rgb);
};
const lighter = (hex: string, by: number): string => mix('#ffffff', hex, by);
/** Darker, and a little stronger with it: a yellow that is only made darker turns to mud. */
const darker = (hex: string, by: number): string => {
  const c = toHsv(hex);
  return fromHsv({ h: c.h, s: Math.min(1, c.s * (1 + 0.35 * by)), v: c.v * (1 - by) });
};
/** The same colour with more of its hue in it. */
const richer = (hex: string, times: number): string => {
  const c = toHsv(hex);
  return fromHsv({ ...c, s: Math.min(1, c.s * times) });
};
/** The colour, changed no more than it needs to be read on `ground`. */
function readable(hex: string, ground: string, least: number, change: (hex: string, by: number) => string): string {
  for (let by = 0; by < 1; by += 0.01) {
    const c = change(hex, by);
    if (contrast(c, ground) >= least) return c;
  }
  return change(hex, 1);
}

/** The accent of Bento when nothing else is picked: blue on the dark look, clay on the light one
 *  (app.css has all of its tones). */
export const STANDARD_ACCENT = { dark: '#5b9dff', light: '#c6613f' };

/** The accent and its tones, worked out of one colour as app.css has them for the standard one:
 *  what to put on <html>. Whatever colour it is, it can be read: on the dark look a dark one gets
 *  lighter, on the light look a bright one darker. */
export function accentTones(hex: string, look: 'light' | 'dark', more: boolean): Record<string, string> {
  const dark = look === 'dark';
  const ground = dark ? '#1c1c1c' : '#ffffff';
  const accent = dark ? readable(more ? lighter(hex, 0.32) : hex, ground, more ? 8 : 4.5, lighter) : readable(hex, ground, more ? 5.9 : 4, darker);
  const bg = richer(mix(accent, ground, dark ? (more ? 0.3 : 0.2) : more ? 0.24 : 0.15), more ? 1.6 : 1.25);
  return {
    '--accent': accent,
    '--accent-rgb': rgbOf(accent).join(' '),
    '--accent-hover': dark ? lighter(accent, 0.15) : darker(accent, 0.11),
    '--accent-bg': bg,
    '--accent-border': more ? accent : mix(accent, ground, dark ? 0.51 : 0.56),
    '--accent-text': dark ? (more ? '#ffffff' : lighter(accent, 0.71)) : readable(accent, bg, more ? 7 : 5.2, darker),
    '--on-accent': dark ? mix(accent, '#000000', 0.16) : '#ffffff',
    '--link': dark ? lighter(accent, 0.32) : readable(accent, ground, 5, darker),
    '--link-strong': dark ? lighter(accent, 0.57) : readable(accent, ground, 7.7, darker),
  };
}
