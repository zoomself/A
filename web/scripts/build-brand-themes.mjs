import { readdirSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const designRoot = join(root, "design-md");
const outFile = join(root, "web", "src", "lib", "theme", "brands.generated.json");

const DISPLAY_NAMES = {
  "1win": "1win",
  "linear.app": "Linear",
  "x.ai": "xAI",
  "opencode.ai": "OpenCode",
  "together.ai": "Together AI",
  "mistral.ai": "Mistral AI",
  "nintendo-2001": "Nintendo 2001",
  "dell-1996": "Dell 1996",
  "bmw-m": "BMW M",
  theverge: "The Verge",
  ibm: "IBM",
  ibm: "IBM",
  hp: "HP",
  bmw: "BMW",
  ysl: "YSL",
  dji: "DJI",
  sap: "SAP",
  v0: "v0",
};

function displayName(id) {
  if (DISPLAY_NAMES[id]) return DISPLAY_NAMES[id];
  return id
    .split(/[-.]/)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function parseHex(input) {
  if (!input) return null;
  const raw = String(input).trim().replace(/['"]/g, "");
  const hex = raw.match(/#([0-9a-fA-F]{3,8})\b/);
  if (hex) {
    let value = hex[1];
    if (value.length === 3) {
      value = value
        .split("")
        .map((ch) => ch + ch)
        .join("");
    }
    if (value.length >= 6) {
      return {
        r: parseInt(value.slice(0, 2), 16),
        g: parseInt(value.slice(2, 4), 16),
        b: parseInt(value.slice(4, 6), 16),
      };
    }
  }
  const rgb = raw.match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i);
  if (rgb) {
    return { r: Number(rgb[1]), g: Number(rgb[2]), b: Number(rgb[3]) };
  }
  return null;
}

function toHex({ r, g, b }) {
  return `#${[r, g, b]
    .map((n) => clamp(Math.round(n), 0, 255).toString(16).padStart(2, "0"))
    .join("")}`;
}

function luminance(color) {
  const rgb = typeof color === "string" ? parseHex(color) : color;
  if (!rgb) return 1;
  const lin = [rgb.r, rgb.g, rgb.b].map((channel) => {
    const c = channel / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2];
}

function mix(a, b, amount) {
  const left = parseHex(a) ?? { r: 0, g: 0, b: 0 };
  const right = parseHex(b) ?? { r: 255, g: 255, b: 255 };
  return toHex({
    r: left.r + (right.r - left.r) * amount,
    g: left.g + (right.g - left.g) * amount,
    b: left.b + (right.b - left.b) * amount,
  });
}

function contrastInk(bg) {
  return luminance(bg) > 0.45 ? "#111111" : "#f5f5f7";
}

function contrastRatio(a, b) {
  const left = luminance(a);
  const right = luminance(b);
  const lighter = Math.max(left, right);
  const darker = Math.min(left, right);
  return (lighter + 0.05) / (darker + 0.05);
}

function ensureContrast(fg, bg, min = 4.5) {
  if (!parseHex(fg) || !parseHex(bg)) return fg;
  if (contrastRatio(fg, bg) >= min) return fg;
  const dark = "#111111";
  const light = "#ffffff";
  return contrastRatio(dark, bg) >= contrastRatio(light, bg) ? dark : light;
}

function trackingToEm(letterSpacing, fontSize) {
  if (!letterSpacing || letterSpacing === "0") return "0em";
  const raw = String(letterSpacing).trim();
  if (raw.endsWith("em")) return raw;
  const track = parseFloat(raw);
  const size = parseFloat(fontSize);
  if (!Number.isFinite(track) || !Number.isFinite(size) || size === 0) return "-0.02em";
  return `${(track / size).toFixed(5)}em`;
}

function parseShadow(text) {
  const match = String(text).match(
    /rgba\(\s*0\s*,\s*0\s*,\s*0\s*,\s*0?\.\d+\s*\)\s+[-\d.]+px\s+[-\d.]+px\s+[-\d.]+px(?:\s+0)?/i,
  );
  return match ? match[0].replace(/\s+/g, " ") : null;
}

function resolveSpacingValue(value, spacing) {
  return String(value ?? "").replace(/\{spacing\.([A-Za-z0-9_-]+)\}/g, (_, key) => {
    const token = spacing?.[key];
    return token ? String(token).replace(/px$/i, "") : "";
  });
}

function cssPaddingPart(value, fallback) {
  const raw = String(value ?? "").trim();
  if (/^-?[\d.]+px$/i.test(raw)) return raw;
  if (/^-?[\d.]+$/.test(raw)) return `${raw}px`;
  return fallback;
}

function parsePadding(value, fallbackY, fallbackX, spacing = {}) {
  const parts = resolveSpacingValue(value, spacing)
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 1) {
    const size = cssPaddingPart(parts[0], fallbackY);
    return { y: size, x: cssPaddingPart(parts[0], fallbackX) };
  }
  if (parts.length >= 2) {
    return {
      y: cssPaddingPart(parts[0], fallbackY),
      x: cssPaddingPart(parts[1], fallbackX),
    };
  }
  return { y: fallbackY, x: fallbackX };
}

function resolveTypeRef(typography, value) {
  const token = String(value ?? "").match(/\{typography\.([A-Za-z0-9_-]+)\}/);
  if (token) return typography[token[1]] ?? {};
  return {};
}

function saturation(color) {
  const rgb = parseHex(color);
  if (!rgb) return 0;
  const max = Math.max(rgb.r, rgb.g, rgb.b) / 255;
  const min = Math.min(rgb.r, rgb.g, rgb.b) / 255;
  if (max === 0) return 0;
  return (max - min) / max;
}

function firstValue(map, keys) {
  for (const key of keys) {
    if (map[key]) return map[key];
  }
  return null;
}

function parseYamlFrontmatter(text) {
  if (!text.startsWith("---")) return null;
  const end = text.indexOf("\n---", 3);
  if (end < 0) return null;
  const yaml = text.slice(3, end).trim();
  const colors = {};
  const rounded = {};
  const spacing = {};
  const typography = {};
  const components = {};
  let section = "";
  let currentType = "";
  let currentComponent = "";
  for (const line of yaml.split(/\r?\n/)) {
    if (/^[a-zA-Z0-9_-]+:\s*$/.test(line)) {
      section = line.replace(":", "").trim();
      currentType = "";
      continue;
    }
    if (section === "colors") {
      const match = line.match(/^\s{2}([A-Za-z0-9_-]+):\s*(.+)$/);
      if (match) {
        colors[match[1]] = match[2]
          .replace(/['"]/g, "")
          .replace(/#.*$/, (chunk) => chunk.split(/\s+#/)[0])
          .replace(/\s+#.*$/, "")
          .trim();
        const hex = colors[match[1]].match(/#([0-9a-fA-F]{3,8})\b/);
        if (hex) colors[match[1]] = `#${hex[1]}`;
      }
    }
    if (section === "rounded") {
      const match = line.match(/^\s{2}([A-Za-z0-9_-]+):\s*(.+)$/);
      if (match) rounded[match[1]] = match[2].replace(/['"]/g, "").trim();
    }
    if (section === "spacing") {
      const match = line.match(/^\s{2}([A-Za-z0-9_-]+):\s*(.+)$/);
      if (match) {
        spacing[match[1]] = match[2]
          .replace(/['"]/g, "")
          .replace(/\s+#.*$/, "")
          .trim();
      }
    }
    if (section === "typography") {
      const typeMatch = line.match(/^\s{2}([A-Za-z0-9_-]+):\s*$/);
      if (typeMatch) {
        currentType = typeMatch[1];
        typography[currentType] = {};
        continue;
      }
      const field = line.match(/^\s{4}([A-Za-z0-9_-]+):\s*(.+)$/);
      if (field && currentType) {
        typography[currentType][field[1]] = field[2].replace(/['"]/g, "").trim();
      }
    }
    if (section === "components") {
      const componentMatch = line.match(/^\s{2}([A-Za-z0-9_-]+):\s*$/);
      if (componentMatch) {
        currentComponent = componentMatch[1];
        components[currentComponent] = {};
        continue;
      }
      const field = line.match(/^\s{4}([A-Za-z0-9_-]+):\s*(.+)$/);
      if (field && currentComponent) {
        components[currentComponent][field[1]] = field[2].replace(/['"]/g, "").trim();
      }
    }
  }

  let buttonRounded = "";
  const buttonBlock = yaml.match(/button-primary:[\s\S]*?(?=\n  [a-z]|\n[a-z]|$)/);
  if (buttonBlock) {
    const roundedMatch = buttonBlock[0].match(/rounded:\s*"?([^"\n]+)"?/);
    if (roundedMatch) buttonRounded = roundedMatch[1].trim();
  }

  return { colors, rounded, spacing, typography, components, buttonRounded };
}

function extractHexes(text) {
  return [...text.matchAll(/#([0-9a-fA-F]{3,8})\b/g)].map((match) => {
    const parsed = parseHex(`#${match[1]}`);
    return parsed ? toHex(parsed) : null;
  }).filter(Boolean);
}

function parseProse(text) {
  const hexes = extractHexes(text);
  const unique = [...new Set(hexes)];
  const labeled = (patterns) => {
    for (const pattern of patterns) {
      const match = text.match(pattern);
      if (match) {
        const color = parseHex(match[1] ?? match[0]);
        if (color) return toHex(color);
      }
    }
    return null;
  };

  const canvas =
    labeled([
      /(?:canvas|background|Near Black|Pure White|true black)[^#\n]{0,40}(#[0-9a-fA-F]{3,8})/i,
      /(#[0-9a-fA-F]{3,8})[^.\n]{0,30}(?:canvas|background)/i,
    ]) ??
    unique.find((color) => luminance(color) > 0.85) ??
    unique.find((color) => luminance(color) < 0.12) ??
    "#ffffff";

  const darkCanvas = luminance(canvas) < 0.4;
  const ink =
    labeled([
      /(?:primary text|heading|Carbon Dark|White)[^#\n]{0,40}(#[0-9a-fA-F]{3,8})/i,
    ]) ?? (darkCanvas ? "#ffffff" : "#111111");

  const primary =
    labeled([
      /(?:Primary|accent|CTA|Green|Blue|Gold)[^#\n]{0,50}(#[0-9a-fA-F]{3,8})/i,
    ]) ??
    unique.find((color) => saturation(color) > 0.35 && luminance(color) > 0.08 && luminance(color) < 0.85) ??
    (darkCanvas ? "#ffffff" : "#111111");

  const hairline =
    labeled([/(?:border|hairline|divider)[^#\n]{0,40}(#[0-9a-fA-F]{3,8})/i]) ??
    (darkCanvas ? "#2a2a2a" : "#e5e5e5");

  const muted =
    labeled([/(?:secondary text|Silver|muted|Graphite)[^#\n]{0,40}(#[0-9a-fA-F]{3,8})/i]) ??
    mix(ink, canvas, 0.45);

  const radiusMatch = text.match(/borderRadius\s+(\d+)px|Radius:\s*(\d+)px|(\d+)px border-radius|full[- ]pill/i);
  let buttonRadius = "8px";
  if (/full[- ]pill|9999px|500px–9999px|50px full-pill/i.test(text)) buttonRadius = "9999px";
  else if (radiusMatch) buttonRadius = `${radiusMatch[1] || radiusMatch[2] || radiusMatch[3] || 8}px`;

  const sizeHits = [...text.matchAll(/(\d{2,3})px/g)].map((match) => Number(match[1]));
  const heroSize = sizeHits.filter((size) => size >= 32 && size <= 120).sort((a, b) => b - a)[0] ?? 48;
  const bodyMatch = text.match(/\bBody(?:\s+[A-Za-z]+)?\b[^\n]{0,40}?(\d{2,3})px/i);
  const proseSerif = /(?<!sans-)serif/i.test(text.replace(/sans-serif/gi, ""));

  return {
    colors: {
      primary,
      canvas,
      ink,
      hairline,
      "ink-muted": muted,
      "on-primary": contrastInk(primary) === "#111111" ? "#111111" : "#ffffff",
    },
    rounded: { md: "8px", lg: "12px", pill: "9999px" },
    spacing: {},
    typography: {
      "hero-display": {
        fontSize: `${heroSize}px`,
        fontWeight: /uppercase/i.test(text) ? "700" : "600",
        letterSpacing: "0",
        fontFamily: proseSerif ? "Georgia, serif" : "Inter, system-ui, sans-serif",
      },
      body: {
        fontSize: `${bodyMatch?.[1] ?? 16}px`,
        fontWeight: "400",
        letterSpacing: "0",
        fontFamily: proseSerif ? "Georgia, serif" : "Inter, system-ui, sans-serif",
      },
    },
    buttonRounded: buttonRadius,
    components: {},
    uppercase: /uppercase/i.test(text),
  };
}

function resolveRounded(value, rounded) {
  if (!value) return null;
  const token = value.match(/\{rounded\.([A-Za-z0-9_-]+)\}/);
  if (token) return rounded[token[1]] ?? null;
  if (/^\d+px$/.test(value) || value === "9999px" || value === "50%") return value;
  return value;
}

function pickType(typography, keys) {
  for (const key of keys) {
    if (typography[key]) return typography[key];
  }
  const ranked = Object.values(typography)
    .filter((item) => item && item.fontSize)
    .sort((a, b) => parseFloat(b.fontSize) - parseFloat(a.fontSize));
  return ranked[0] ?? {};
}

function pickBodyType(typography, keys) {
  for (const key of keys) {
    if (typography[key]) return typography[key];
  }
  const ranked = Object.values(typography)
    .filter((item) => item && item.fontSize)
    .sort((a, b) => Math.abs(parseFloat(a.fontSize) - 16) - Math.abs(parseFloat(b.fontSize) - 16));
  return ranked[0] ?? {};
}

function px(value, fallback) {
  if (!value) return fallback;
  const raw = String(value).trim();
  const match = raw.match(/-?[\d.]+/);
  if (!match) return fallback;
  const amount = Number(match[0]);
  if (!Number.isFinite(amount)) return fallback;
  const pxValue = /rem$/i.test(raw) ? amount * 16 : amount;
  return `${pxValue}px`;
}

function clampPx(value, min, max, fallback) {
  const amount = parseFloat(px(value, `${fallback}px`));
  const next = Math.min(max, Math.max(min, Number.isFinite(amount) ? amount : fallback));
  return `${Number(next.toFixed(2))}px`;
}

function sanitizeRadius(value, fallback) {
  const raw = String(value ?? "").trim();
  if (!raw) return fallback;
  if (raw === "50%" || raw === "9999px" || raw === "999px") return "9999px";
  const amount = parseFloat(raw);
  if (!Number.isFinite(amount) || amount < 0) return fallback;
  if (amount >= 24) return "9999px";
  return `${Number(amount.toFixed(2))}px`;
}

function weight(value, fallback) {
  const num = Number(value);
  return Number.isFinite(num) ? String(num) : fallback;
}

function fontStack(family) {
  const raw = String(family ?? "");
  const cjkSans = `"PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Noto Sans SC"`;
  const cjkSerif = `"Songti SC", "STSong", "SimSun", "Noto Serif SC"`;
  if (/serif/i.test(raw) && !/sans-serif/i.test(raw)) {
    return `"Iowan Old Style", "Times New Roman", Georgia, ${cjkSerif}, serif`;
  }
  if (/mono/i.test(raw)) {
    return `ui-monospace, "SF Mono", Menlo, Consolas, ${cjkSans}, monospace`;
  }
  return `var(--font-inter), ${cjkSans}, system-ui, sans-serif`;
}

function buildModeTokens(source, mode, designText = "") {
  const colors = source.colors;
  const canvasNative =
    firstValue(colors, ["canvas", "canvas-soft", "background", "bg"]) ?? "#ffffff";
  const nativeDark = luminance(canvasNative) < 0.42;
  const wantDark = mode === "dark";

  let canvas;
  let ink;
  let mutedSurface;
  let hairline;
  let tile;
  let navBg;

  if (wantDark === nativeDark) {
    canvas = canvasNative;
    ink =
      firstValue(colors, ["ink", "body", "text", "ink-deep", "charcoal"]) ??
      contrastInk(canvas);
    mutedSurface =
      firstValue(colors, [
        "canvas-parchment",
        "canvas-soft",
        "canvas-soft-2",
        "surface",
        "surface-1",
        "soft-cloud",
        "canvas-cream",
      ]) ?? mix(canvas, ink, 0.06);
    hairline =
      firstValue(colors, ["hairline", "hairline-soft", "border", "divider-soft"]) ??
      mix(canvas, ink, 0.16);
    tile =
      firstValue(colors, [
        "surface-tile-1",
        "surface-1",
        "brand-dark-900",
        "brand-navy",
        "surface-aubergine",
      ]) ?? (wantDark ? mix(canvas, "#ffffff", 0.06) : mix(ink, "#000000", 0.15));
    navBg =
      firstValue(colors, ["surface-black"]) && !wantDark
        ? colors["surface-black"]
        : canvas;
  } else if (wantDark) {
    canvas =
      firstValue(colors, [
        "surface-tile-1",
        "surface-black",
        "brand-navy",
        "inverse-canvas",
        "carbon",
      ]) && luminance(firstValue(colors, ["surface-tile-1", "surface-black", "brand-navy", "inverse-canvas"]) ?? "#000") < 0.3
        ? firstValue(colors, ["surface-tile-1", "surface-black", "brand-navy", "inverse-canvas"]) ?? "#111113"
        : "#111113";
    if (luminance(canvas) > 0.3) canvas = "#111113";
    ink = firstValue(colors, ["on-dark", "body-on-dark", "inverse-ink"]) ?? "#f5f5f7";
    if (!parseHex(ink) || luminance(ink) < 0.5) ink = "#f5f5f7";
    mutedSurface = mix(canvas, "#ffffff", 0.06);
    hairline = mix(canvas, "#ffffff", 0.14);
    tile = mix(canvas, "#000000", 0.35);
    navBg = mix(canvas, "#000000", 0.25);
  } else {
    canvas =
      firstValue(colors, ["inverse-canvas", "inverse-surface-1"]) &&
      luminance(firstValue(colors, ["inverse-canvas", "inverse-surface-1"])) > 0.7
        ? firstValue(colors, ["inverse-canvas", "inverse-surface-1"])
        : "#ffffff";
    ink =
      firstValue(colors, ["inverse-ink", "ink"]) &&
      luminance(firstValue(colors, ["inverse-ink", "ink"])) < 0.4
        ? firstValue(colors, ["inverse-ink", "ink"])
        : "#1d1d1f";
    mutedSurface = mix(canvas, ink, 0.05);
    hairline = mix(canvas, ink, 0.14);
    tile = mix(ink, "#000000", 0.2);
    navBg = canvas;
  }

  if (!parseHex(ink) || Math.abs(luminance(ink) - luminance(canvas)) < 0.28) {
    ink = contrastInk(canvas) === "#111111" ? "#1d1d1f" : "#f5f5f7";
  }
  if (saturation(ink) > 0.35) {
    ink = contrastInk(canvas) === "#111111" ? "#1d1d1f" : "#f5f5f7";
  }

  let primary =
    firstValue(colors, ["primary", "brand", "accent", "link", "fin-orange"]) ??
    (wantDark ? "#f5f5f7" : "#111111");
  if (!parseHex(primary)) primary = wantDark ? "#f5f5f7" : "#111111";
  if (wantDark && luminance(primary) < 0.12) {
    primary = "#ffffff";
  } else if (!wantDark && luminance(primary) > 0.88) {
    primary = "#111111";
  } else if (Math.abs(luminance(primary) - luminance(canvas)) < 0.08) {
    primary = mix(primary, wantDark ? "#ffffff" : "#000000", 0.45);
  }

  const specOnPrimary = firstValue(colors, ["on-primary"]);
  const onPrimary = ensureContrast(
    specOnPrimary && parseHex(specOnPrimary) ? specOnPrimary : contrastInk(primary),
    primary,
    4.5,
  );

  const nativeMuted =
    firstValue(colors, [
      "ink-muted-80",
      "ink-muted",
      "mute",
      "muted",
      "steel",
      "ink-mute",
      "body-muted",
      "ink-subtle",
      "ink-muted-48",
    ]) ?? mix(ink, canvas, 0.42);
  const nativeFaint =
    firstValue(colors, ["ink-muted-48", "ink-subtle", "ink-tertiary", "mute"]) ??
    mix(ink, canvas, 0.5);
  const synthesized = wantDark !== nativeDark;
  let inkMuted = synthesized ? mix(ink, canvas, 0.38) : nativeMuted;
  let inkFaint = synthesized ? mix(ink, canvas, 0.5) : nativeFaint;
  if (synthesized || contrastRatio(inkMuted, canvas) < 3) {
    inkMuted = ensureContrast(inkMuted, canvas, 4.5);
  }
  if (synthesized || contrastRatio(inkFaint, canvas) < 3) {
    inkFaint = ensureContrast(inkFaint, canvas, 4.5);
  }

  const hero = pickType(source.typography, [
    "hero-display",
    "display-hero",
    "display-campaign",
    "display-lg",
    "display",
    "display-xl",
    "display-xxl",
  ]);
  const body = pickBodyType(source.typography, ["body", "body-md", "body-lg", "body-sm"]);
  const buttonRadius =
    resolveRounded(source.buttonRounded, source.rounded) ??
    source.rounded.pill ??
    source.rounded.md ??
    "8px";
  const cardRadius = source.rounded.lg ?? source.rounded.md ?? "12px";
  const inputRadius = source.rounded.pill ?? source.rounded.md ?? buttonRadius;
  const components = source.components ?? {};
  const primaryButton = components["button-primary"] ?? {};
  const heroButton = components["button-store-hero"] ?? primaryButton;
  const buttonType = resolveTypeRef(source.typography, primaryButton.typography);
  const heroButtonType = resolveTypeRef(source.typography, heroButton.typography);
  const buttonPad = parsePadding(primaryButton.padding, "11px", "22px", source.spacing);
  const heroButtonPad = parsePadding(
    heroButton.padding,
    buttonPad.y,
    buttonPad.x,
    source.spacing,
  );
  const specFocus = firstValue(colors, ["primary-focus", "primary-hover"]);
  const specOnDark = firstValue(colors, ["primary-on-dark", "primary-hover"]);
  const specPearl = firstValue(colors, ["surface-pearl", "surface-1", "inverse-surface-1"]);
  const specShadow = parseShadow(designText);
  const heroSize = clampPx(hero.fontSize, 32, 64, 48);
  let primaryOnDark = specOnDark && parseHex(specOnDark) ? specOnDark : primary;
  primaryOnDark = ensureContrast(primaryOnDark, tile, 4.5);

  return {
    canvas,
    canvasMuted: mutedSurface,
    surface:
      !wantDark && specPearl && parseHex(specPearl) && luminance(specPearl) > 0.85
        ? specPearl
        : wantDark
          ? mix(canvas, "#ffffff", 0.04)
          : canvas,
    ink,
    inkMuted,
    inkFaint,
    primary,
    primaryFocus:
      specFocus && parseHex(specFocus) && !synthesized
        ? specFocus
        : mix(primary, wantDark ? "#ffffff" : "#000000", 0.12),
    primaryOnDark,
    onPrimary,
    hairline,
    navBg,
    navInk: contrastInk(navBg) === "#111111" ? ink : "#ffffff",
    tile,
    tileInk: contrastInk(tile) === "#111111" ? "#1d1d1f" : "#ffffff",
    tileMuted: ensureContrast(
      mix(contrastInk(tile) === "#111111" ? "#1d1d1f" : "#ffffff", tile, 0.35),
      tile,
      4.5,
    ),
    radiusBtn: sanitizeRadius(buttonRadius === "50%" ? "9999px" : buttonRadius, "8px"),
    radiusCard: sanitizeRadius(cardRadius, "12px"),
    radiusInput: sanitizeRadius(inputRadius === "50%" ? "9999px" : inputRadius, "8px"),
    fontBody: fontStack(body.fontFamily ?? hero.fontFamily),
    fontDisplay: fontStack(hero.fontFamily ?? body.fontFamily),
    bodySize: clampPx(body.fontSize, 14, 18, 16),
    heroSize,
    heroWeight: weight(hero.fontWeight, "600"),
    heroTracking: trackingToEm(hero.letterSpacing, heroSize),
    bodyTracking: body.letterSpacing && body.letterSpacing !== "0" ? body.letterSpacing : "0",
    btnSize: clampPx(buttonType.fontSize || body.fontSize, 13, 18, 16),
    btnWeight: weight(buttonType.fontWeight, "400"),
    btnPadY: clampPx(buttonPad.y, 8, 20, 11),
    btnPadX: clampPx(buttonPad.x, 14, 32, 22),
    btnHeroSize: clampPx(heroButtonType.fontSize || buttonType.fontSize, 14, 20, 18),
    btnHeroWeight: weight(heroButtonType.fontWeight, weight(buttonType.fontWeight, "400")),
    btnHeroPadY: clampPx(heroButtonPad.y, 8, 22, 14),
    btnHeroPadX: clampPx(heroButtonPad.x, 16, 36, 28),
    uppercase: Boolean(source.uppercase || hero.textTransform === "uppercase"),
    shadow:
      specShadow && !wantDark
        ? specShadow
        : wantDark
          ? "rgba(0, 0, 0, 0.45) 0 12px 40px"
          : "rgba(0, 0, 0, 0.18) 3px 8px 28px",
  };
}

function parseDesign(id, text) {
  const yaml = parseYamlFrontmatter(text);
  const source = yaml ?? parseProse(text);
  if (yaml) {
    source.uppercase = /textTransform:\s*uppercase/.test(text);
  }
  return {
    id,
    name: displayName(id),
    nativeMode: luminance(firstValue(source.colors, ["canvas", "canvas-soft"]) ?? "#ffffff") < 0.42 ? "dark" : "light",
    light: buildModeTokens(source, "light", text),
    dark: buildModeTokens(source, "dark", text),
  };
}

const brands = readdirSync(designRoot, { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => {
    const file = join(designRoot, entry.name, "DESIGN.md");
    const text = readFileSync(file, "utf8");
    return parseDesign(entry.name, text);
  })
  .sort((a, b) => a.name.localeCompare(b.name, "en"));

mkdirSync(dirname(outFile), { recursive: true });
writeFileSync(outFile, `${JSON.stringify({ generatedAt: new Date().toISOString(), brands }, null, 2)}\n`);
console.log(`Wrote ${brands.length} brand themes to ${outFile}`);
