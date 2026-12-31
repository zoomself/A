export type ThemeMode = "light" | "dark";

export type ThemeTokens = {
  canvas: string;
  canvasMuted: string;
  surface: string;
  ink: string;
  inkMuted: string;
  inkFaint: string;
  primary: string;
  primaryFocus: string;
  primaryOnDark: string;
  onPrimary: string;
  hairline: string;
  navBg: string;
  navInk: string;
  tile: string;
  tileInk: string;
  tileMuted: string;
  radiusBtn: string;
  radiusCard: string;
  radiusInput: string;
  fontBody: string;
  fontDisplay: string;
  bodySize: string;
  heroSize: string;
  heroWeight: string;
  heroTracking: string;
  bodyTracking: string;
  btnSize: string;
  btnWeight: string;
  btnPadY: string;
  btnPadX: string;
  btnHeroSize: string;
  btnHeroWeight: string;
  btnHeroPadY: string;
  btnHeroPadX: string;
  uppercase: boolean;
  shadow: string;
};

export type BrandTheme = {
  id: string;
  name: string;
  nativeMode: ThemeMode;
  light: ThemeTokens;
  dark: ThemeTokens;
};

export type ThemePreference = {
  brand: string;
  mode: ThemeMode;
};

export const THEME_STORAGE_KEY = "chengshi.theme";
export const THEME_VARS_KEY = "chengshi.theme.vars";
export const DEFAULT_THEME: ThemePreference = { brand: "apple", mode: "light" };
