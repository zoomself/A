import catalog from "@/lib/theme/brands.generated.json";
import { readableOn } from "@/lib/theme/contrast";
import { clampPx, fontKind, sanitizeRadius, withCjkFallback } from "@/lib/theme/guard";
import type { BrandTheme, ThemeMode, ThemePreference, ThemeTokens } from "@/lib/theme/types";
import { DEFAULT_THEME } from "@/lib/theme/types";

const brands = catalog.brands as BrandTheme[];
const byId = new Map(brands.map((brand) => [brand.id, brand]));

export function listBrands(): BrandTheme[] {
  return brands;
}

export function getBrand(id: string): BrandTheme {
  return byId.get(id) ?? byId.get(DEFAULT_THEME.brand) ?? brands[0];
}

export function resolveTokens(preference: ThemePreference): ThemeTokens {
  const brand = getBrand(preference.brand);
  return preference.mode === "dark" ? brand.dark : brand.light;
}

export function tokensToCssVars(tokens: ThemeTokens, mode: ThemeMode): Record<string, string> {
  const ink = readableOn(tokens.canvas, tokens.ink);
  const onPrimary = readableOn(tokens.primary, tokens.onPrimary);
  const navInk = readableOn(tokens.navBg, tokens.navInk);
  const tileInk = readableOn(tokens.tile, tokens.tileInk);
  const tileMuted = readableOn(tokens.tile, tokens.tileMuted, 3);
  const inkMuted = readableOn(tokens.canvas, tokens.inkMuted, 3);
  const inkFaint = readableOn(tokens.canvas, tokens.inkFaint, 3);
  const onDark = readableOn(ink, tileInk);
  return {
    "--primary": tokens.primary,
    "--primary-focus": tokens.primaryFocus,
    "--primary-readable": readableOn(tokens.canvas, tokens.primary, 4.5),
    "--primary-on-dark": readableOn(tokens.tile, tokens.primaryOnDark, 3),
    "--ink": ink,
    "--body": ink,
    "--body-on-dark": tileInk,
    "--body-muted": tileMuted,
    "--ink-muted-80": inkMuted,
    "--ink-muted-48": inkFaint,
    "--divider-soft": tokens.canvasMuted,
    "--hairline": tokens.hairline,
    "--canvas": tokens.canvas,
    "--canvas-parchment": tokens.canvasMuted,
    "--surface-pearl": tokens.surface,
    "--surface-tile-1": tokens.tile,
    "--surface-tile-2": tokens.tile,
    "--surface-tile-3": tokens.tile,
    "--surface-black": tokens.navBg,
    "--surface-chip": mode === "dark" ? "rgba(255,255,255,0.16)" : "rgba(210,210,215,0.64)",
    "--on-primary": onPrimary,
    "--on-dark": onDark,
    "--nav-bg": tokens.navBg,
    "--nav-ink": navInk,
    "--product-shadow": tokens.shadow,
    "--radius-btn": sanitizeRadius(tokens.radiusBtn, "8px"),
    "--radius-card": sanitizeRadius(tokens.radiusCard, "12px"),
    "--radius-input": sanitizeRadius(tokens.radiusInput, "8px"),
    "--control-height": "36px",
    "--font-body": withCjkFallback(tokens.fontBody, fontKind(tokens.fontBody)),
    "--font-display": withCjkFallback(tokens.fontDisplay, fontKind(tokens.fontDisplay)),
    "--body-size": clampPx(tokens.bodySize, 14, 18, 16),
    "--hero-size": clampPx(tokens.heroSize, 32, 64, 48),
    "--hero-weight": tokens.heroWeight,
    "--hero-tracking": tokens.heroTracking,
    "--body-tracking": tokens.bodyTracking,
    "--btn-size": clampPx(tokens.btnSize, 13, 18, 16),
    "--btn-weight": tokens.btnWeight,
    "--btn-pad-y": clampPx(tokens.btnPadY, 8, 20, 11),
    "--btn-pad-x": clampPx(tokens.btnPadX, 14, 32, 22),
    "--btn-hero-size": clampPx(tokens.btnHeroSize, 14, 20, 18),
    "--btn-hero-weight": tokens.btnHeroWeight,
    "--btn-hero-pad-y": clampPx(tokens.btnHeroPadY, 8, 22, 14),
    "--btn-hero-pad-x": clampPx(tokens.btnHeroPadX, 16, 36, 28),
    "--hero-transform": tokens.uppercase ? "uppercase" : "none",
    "--up": mode === "dark" ? "#ff453a" : "#d70015",
    "--down": mode === "dark" ? "#30d158" : "#248a3d",
    "--flat": inkFaint,
  };
}

