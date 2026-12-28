/** Colour conversions for the colour picker. RGB channels are 0–255; HSL is hue 0–360, saturation and lightness 0–100. */
export type Rgb = { r: number; g: number; b: number };
export type Hsl = { h: number; s: number; l: number };

/** "#1f6feb", "1f6feb" or "#16e" → RGB; anything else → null. */
export function hexToRgb(hex: string): Rgb | null {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return null;
  const full = m[1].length === 3 ? [...m[1]].map((c) => c + c).join('') : m[1];
  return { r: parseInt(full.slice(0, 2), 16), g: parseInt(full.slice(2, 4), 16), b: parseInt(full.slice(4, 6), 16) };
}

export const rgbToHex = ({ r, g, b }: Rgb) => `#${[r, g, b].map((n) => Math.round(n).toString(16).padStart(2, '0')).join('')}`;

export function rgbToHsl({ r, g, b }: Rgb): Hsl {
  const [R, G, B] = [r / 255, g / 255, b / 255];
  const max = Math.max(R, G, B), min = Math.min(R, G, B), d = max - min;
  const l = (max + min) / 2;
  if (d === 0) return { h: 0, s: 0, l: l * 100 };
  const s = d / (1 - Math.abs(2 * l - 1));
  const h = max === R ? ((G - B) / d) % 6 : max === G ? (B - R) / d + 2 : (R - G) / d + 4;
  return { h: (h * 60 + 360) % 360, s: s * 100, l: l * 100 };
}

export function hslToRgb({ h, s, l }: Hsl): Rgb {
  const S = s / 100, L = l / 100;
  const c = (1 - Math.abs(2 * L - 1)) * S, x = c * (1 - Math.abs(((h / 60) % 2) - 1)), m = L - c / 2;
  const [r, g, b] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
  return { r: Math.round((r + m) * 255), g: Math.round((g + m) * 255), b: Math.round((b + m) * 255) };
}

/** HSL for new RGB, keeping the previous hue (and saturation) where the new colour has none, so greys, black and white don't snap the hue to red. */
export function rgbToHslKeeping(rgb: Rgb, previous: Hsl): Hsl {
  const next = rgbToHsl(rgb);
  if (next.l <= 0 || next.l >= 100) return { ...next, h: previous.h, s: previous.s };
  return next.s === 0 ? { ...next, h: previous.h } : next;
}
