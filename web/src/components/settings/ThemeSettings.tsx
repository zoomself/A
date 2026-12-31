"use client";

import { useMemo, useState } from "react";

import { useTheme } from "@/components/theme/ThemeProvider";

export function ThemeSettings() {
  const { preference, brands, setBrand, setMode } = useTheme();
  const [query, setQuery] = useState("");
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return brands;
    return brands.filter(
      (item) => item.name.toLowerCase().includes(q) || item.id.toLowerCase().includes(q),
    );
  }, [brands, query]);

  return (
    <section className="theme-card border border-hairline bg-canvas p-6">
      <h2 className="text-[21px] font-semibold tracking-[-0.374px]">外观</h2>
      <p className="caption mt-2 text-ink-muted-48">品牌规范和白天黑夜模式会应用到整个项目。</p>
      <div className="mt-4 flex gap-2">
        <button
          type="button"
          className={`h-[var(--control-height)] flex-1 rounded-[var(--radius-btn)] px-3 caption ${
            preference.mode === "light" ? "bg-primary text-on-primary" : "border border-hairline"
          }`}
          suppressHydrationWarning
          onClick={() => setMode("light")}
        >
          白天
        </button>
        <button
          type="button"
          className={`h-[var(--control-height)] flex-1 rounded-[var(--radius-btn)] px-3 caption ${
            preference.mode === "dark" ? "bg-primary text-on-primary" : "border border-hairline"
          }`}
          suppressHydrationWarning
          onClick={() => setMode("dark")}
        >
          黑夜
        </button>
      </div>
      <input
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        placeholder="搜索品牌规范"
        className="search-pill mt-4"
      />
      <div className="mt-3 max-h-72 overflow-auto rounded-[var(--radius-card)] border border-hairline">
        {filtered.map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => setBrand(item.id)}
            className={`flex w-full items-center justify-between px-3 py-2 text-left caption ${
              item.id === preference.brand ? "text-primary" : "text-ink"
            }`}
          >
            <span>{item.name}</span>
            <span className="text-ink-muted-48">{item.id === preference.brand ? "当前" : ""}</span>
          </button>
        ))}
      </div>
    </section>
  );
}
