"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useSyncExternalStore,
  type ReactNode,
} from "react";

import { getBrand, listBrands } from "@/lib/theme/catalog";
import { applyTheme, readThemePreference } from "@/lib/theme/apply";
import {
  DEFAULT_THEME,
  type BrandTheme,
  type ThemeMode,
  type ThemePreference,
} from "@/lib/theme/types";

type ThemeContextValue = {
  preference: ThemePreference;
  brand: BrandTheme;
  brands: BrandTheme[];
  setBrand: (brand: string) => void;
  setMode: (mode: ThemeMode) => void;
};

const ThemeContext = createContext<ThemeContextValue | null>(null);
const listeners = new Set<() => void>();

function emit() {
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  window.addEventListener("storage", listener);
  window.addEventListener("chengshi-theme", listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", listener);
    window.removeEventListener("chengshi-theme", listener);
  };
}

function getSnapshot() {
  return JSON.stringify(readThemePreference());
}

function getServerSnapshot() {
  return JSON.stringify(DEFAULT_THEME);
}

export function useTheme() {
  const context = useContext(ThemeContext);
  if (!context) throw new Error("useTheme must be used within ThemeProvider");
  return context;
}

export function useThemeRevision() {
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const raw = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
  const preference = useMemo(() => JSON.parse(raw) as ThemePreference, [raw]);
  const brands = useMemo(() => listBrands(), []);
  const brand = getBrand(preference.brand);

  useEffect(() => {
    // Hydration starts from the server snapshot (Apple light). Always re-apply
    // the saved preference so a full navigation cannot overwrite localStorage.
    applyTheme(readThemePreference());
  }, [raw]);

  const setBrand = useCallback((nextBrand: string) => {
    const current = readThemePreference();
    applyTheme({ ...current, brand: nextBrand });
    emit();
  }, []);

  const setMode = useCallback((mode: ThemeMode) => {
    const current = readThemePreference();
    applyTheme({ ...current, mode });
    emit();
  }, []);

  const value = useMemo(
    () => ({ preference, brand, brands, setBrand, setMode }),
    [brand, brands, preference, setBrand, setMode],
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}
