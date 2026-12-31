const CJK_SANS = `"PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Noto Sans SC"`;
const CJK_SERIF = `"Songti SC", "STSong", "SimSun", "Noto Serif SC"`;

export function parseCssPx(value: string | undefined, fallback: number): number {
  const raw = String(value ?? "").trim();
  const match = raw.match(/-?[\d.]+/);
  if (!match) return fallback;
  const amount = Number(match[0]);
  if (!Number.isFinite(amount)) return fallback;
  if (/rem$/i.test(raw)) return amount * 16;
  return amount;
}

export function sanitizeRadius(value: string | undefined, fallback: string): string {
  const raw = String(value ?? "").trim();
  if (!raw) return fallback;
  if (raw === "50%" || raw === "9999px" || raw === "999px") return "9999px";
  const amount = parseCssPx(raw, Number.NaN);
  if (!Number.isFinite(amount) || amount < 0) return fallback;
  if (amount >= 24) return "9999px";
  return `${Number(amount.toFixed(2))}px`;
}

export function clampPx(
  value: string | undefined,
  min: number,
  max: number,
  fallback: number,
): string {
  const next = Math.min(max, Math.max(min, parseCssPx(value, fallback)));
  return `${Number(next.toFixed(2))}px`;
}

export function withCjkFallback(stack: string | undefined, kind: "sans" | "serif" | "mono" = "sans"): string {
  const raw = String(stack ?? "").trim();
  const fallback = kind === "serif" ? CJK_SERIF : kind === "mono" ? CJK_SANS : CJK_SANS;
  if (!raw) {
    return kind === "serif"
      ? `"Iowan Old Style", "Times New Roman", Georgia, ${fallback}, serif`
      : `var(--font-inter), ${fallback}, system-ui, sans-serif`;
  }
  if (/PingFang SC|Microsoft YaHei|Noto Sans SC|Songti SC|SimSun/i.test(raw)) {
    return raw;
  }
  if (kind === "serif" || (/serif/i.test(raw) && !/sans-serif/i.test(raw))) {
    return `${raw.replace(/,?\s*serif\s*$/i, "")}, ${fallback}, serif`;
  }
  if (kind === "mono" || /monospace/i.test(raw)) {
    return `${raw.replace(/,?\s*monospace\s*$/i, "")}, ${fallback}, monospace`;
  }
  return `${raw.replace(/,?\s*sans-serif\s*$/i, "")}, ${fallback}, sans-serif`;
}

export function fontKind(stack: string | undefined): "sans" | "serif" | "mono" {
  const raw = String(stack ?? "");
  if (/mono/i.test(raw)) return "mono";
  if (/serif/i.test(raw) && !/sans-serif/i.test(raw)) return "serif";
  return "sans";
}
