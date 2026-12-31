type Rgb = { r: number; g: number; b: number };

function parseHex(value: string): Rgb | null {
  const raw = value.trim().replace("#", "");
  const hex =
    raw.length === 3
      ? raw
          .split("")
          .map((part) => part + part)
          .join("")
      : raw;
  if (!/^[0-9a-fA-F]{6}$/.test(hex)) return null;
  return {
    r: Number.parseInt(hex.slice(0, 2), 16),
    g: Number.parseInt(hex.slice(2, 4), 16),
    b: Number.parseInt(hex.slice(4, 6), 16),
  };
}

function channel(value: number): number {
  const scaled = value / 255;
  return scaled <= 0.04045 ? scaled / 12.92 : ((scaled + 0.055) / 1.055) ** 2.4;
}

export function luminance(color: string): number | null {
  const rgb = parseHex(color);
  if (!rgb) return null;
  return 0.2126 * channel(rgb.r) + 0.7152 * channel(rgb.g) + 0.0722 * channel(rgb.b);
}

export function contrastRatio(foreground: string, background: string): number | null {
  const left = luminance(foreground);
  const right = luminance(background);
  if (left == null || right == null) return null;
  const lighter = Math.max(left, right);
  const darker = Math.min(left, right);
  return (lighter + 0.05) / (darker + 0.05);
}

export function readableOn(background: string, preferred: string, min = 4.5): string {
  const current = contrastRatio(preferred, background);
  if (current != null && current >= min) return preferred;
  const bgLum = luminance(background);
  if (bgLum == null) return preferred;
  const dark = "#111111";
  const light = "#ffffff";
  const darkRatio = contrastRatio(dark, background) ?? 0;
  const lightRatio = contrastRatio(light, background) ?? 0;
  return darkRatio >= lightRatio ? dark : light;
}
