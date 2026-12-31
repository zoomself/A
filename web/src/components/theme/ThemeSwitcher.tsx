"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { useTheme } from "@/components/theme/ThemeProvider";

export function ThemeSwitcher() {
  const { preference, brand, brands, setBrand, setMode } = useTheme();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const buttonRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const [panelStyle, setPanelStyle] = useState<{ top: number; right: number }>({
    top: 0,
    right: 16,
  });

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return brands;
    return brands.filter(
      (item) => item.name.toLowerCase().includes(q) || item.id.toLowerCase().includes(q),
    );
  }, [brands, query]);

  useEffect(() => {
    if (!open) return;
    const place = () => {
      const rect = buttonRef.current?.getBoundingClientRect();
      if (!rect) return;
      setPanelStyle({
        top: Math.round(rect.bottom + 8),
        right: Math.round(window.innerWidth - rect.right),
      });
    };
    place();
    const onPointer = (event: MouseEvent) => {
      const target = event.target as Node;
      if (buttonRef.current?.contains(target) || panelRef.current?.contains(target)) {
        return;
      }
      setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    document.addEventListener("mousedown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
      document.removeEventListener("mousedown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const panel =
    open
      ? createPortal(
          <div
            ref={panelRef}
            className="fixed z-[120] w-[min(92vw,320px)] rounded-[var(--radius-card)] border border-hairline bg-canvas p-4 text-ink shadow-[var(--product-shadow)]"
            style={{ top: panelStyle.top, right: panelStyle.right }}
          >
            <div className="mb-3 flex items-center justify-between gap-3">
              <div className="caption-strong">外观</div>
              <button type="button" className="caption text-primary" onClick={() => setOpen(false)}>
                关闭
              </button>
            </div>
            <div className="mb-3 flex gap-2">
              <button
                type="button"
                className={`h-[var(--control-height)] flex-1 rounded-[var(--radius-btn)] px-3 caption ${
                  preference.mode === "light" ? "bg-primary text-on-primary" : "border border-hairline"
                }`}
                onClick={() => setMode("light")}
              >
                白天
              </button>
              <button
                type="button"
                className={`h-[var(--control-height)] flex-1 rounded-[var(--radius-btn)] px-3 caption ${
                  preference.mode === "dark" ? "bg-primary text-on-primary" : "border border-hairline"
                }`}
                onClick={() => setMode("dark")}
              >
                黑夜
              </button>
            </div>
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="搜索品牌规范"
              className="search-pill mb-3"
            />
            <div className="max-h-64 overflow-auto">
              {filtered.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setBrand(item.id);
                    setOpen(false);
                  }}
                  className={`flex w-full items-center justify-between px-2 py-2 text-left caption ${
                    item.id === preference.brand ? "text-primary" : "text-ink"
                  }`}
                >
                  <span>{item.name}</span>
                  <span className="text-ink-muted-48">{item.id === preference.brand ? "当前" : ""}</span>
                </button>
              ))}
            </div>
          </div>,
          document.body,
        )
      : null;

  return (
    <div className="relative">
      {panel}
      <button
        ref={buttonRef}
        type="button"
        className="btn-pearl"
        suppressHydrationWarning
        aria-expanded={open}
        aria-haspopup="dialog"
        onClick={() => setOpen((current) => !current)}
      >
        <span className="md:hidden">外观</span>
        <span className="hidden md:inline">
          {brand.name} · {preference.mode === "dark" ? "黑夜" : "白天"}
        </span>
      </button>
    </div>
  );
}
