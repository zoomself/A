import { resolveTokens, tokensToCssVars } from "@/lib/theme/catalog";
import {
  DEFAULT_THEME,
  THEME_STORAGE_KEY,
  THEME_VARS_KEY,
  type ThemeMode,
  type ThemePreference,
} from "@/lib/theme/types";

export function readThemePreference(): ThemePreference {
  if (typeof window === "undefined") return DEFAULT_THEME;
  try {
    const raw = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (!raw) return DEFAULT_THEME;
    const parsed = JSON.parse(raw) as Partial<ThemePreference>;
    const mode: ThemeMode = parsed.mode === "dark" ? "dark" : "light";
    return {
      brand: typeof parsed.brand === "string" ? parsed.brand : DEFAULT_THEME.brand,
      mode,
    };
  } catch {
    return DEFAULT_THEME;
  }
}

export function applyTheme(preference: ThemePreference) {
  const tokens = resolveTokens(preference);
  const vars = tokensToCssVars(tokens, preference.mode);
  const root = document.documentElement;
  root.dataset.brand = preference.brand;
  root.dataset.mode = preference.mode;
  root.style.colorScheme = preference.mode;
  for (const [key, value] of Object.entries(vars)) {
    root.style.setProperty(key, value);
  }
  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, JSON.stringify(preference));
    window.localStorage.setItem(THEME_VARS_KEY, JSON.stringify(vars));
  } catch {
    // ignore quota / private mode
  }
  window.dispatchEvent(new Event("chengshi-theme"));
}

export function cssVar(name: string, fallback: string) {
  if (typeof window === "undefined") return fallback;
  const value = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return value || fallback;
}
