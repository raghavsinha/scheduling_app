import { hexToRgb, hslToRgb, rgbToHex, rgbToHsl, rgbToHslKeeping } from './colour';

it('reads hex codes, long and short, with or without #', () => {
  expect(hexToRgb('#1f6feb')).toEqual({ r: 31, g: 111, b: 235 });
  expect(hexToRgb('1F6FEB')).toEqual({ r: 31, g: 111, b: 235 });
  expect(hexToRgb('#f60')).toEqual({ r: 255, g: 102, b: 0 });
  for (const bad of ['', '#12345', '#1234567', 'blue', '#ggg']) expect(hexToRgb(bad)).toBeNull();
  expect(rgbToHex({ r: 31, g: 111, b: 235 })).toBe('#1f6feb');
});

it('converts between RGB and HSL both ways', () => {
  expect(rgbToHsl({ r: 255, g: 0, b: 0 })).toEqual({ h: 0, s: 100, l: 50 });
  expect(hslToRgb({ h: 120, s: 100, l: 25 })).toEqual({ r: 0, g: 128, b: 0 });
  expect(hslToRgb({ h: 0, s: 0, l: 100 })).toEqual({ r: 255, g: 255, b: 255 });
  // Every colour on a coarse grid survives the round trip.
  for (let r = 0; r <= 255; r += 51) for (let g = 0; g <= 255; g += 51) for (let b = 0; b <= 255; b += 51) {
    expect(hslToRgb(rgbToHsl({ r, g, b }))).toEqual({ r, g, b });
  }
});

it("keeps the hue when a grey, black or white has none", () => {
  const blue = { h: 215, s: 80, l: 50 };
  expect(rgbToHslKeeping({ r: 128, g: 128, b: 128 }, blue)).toMatchObject({ h: 215, s: 0 });
  expect(rgbToHslKeeping({ r: 0, g: 0, b: 0 }, blue)).toEqual({ h: 215, s: 80, l: 0 });
  expect(rgbToHslKeeping({ r: 255, g: 0, b: 0 }, blue)).toEqual({ h: 0, s: 100, l: 50 });
});
