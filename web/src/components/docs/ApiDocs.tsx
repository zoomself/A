"use client";

import { useMemo, useState, type ReactNode } from "react";

import { SiteChrome } from "@/components/site/SiteChrome";
import { API_DOCS, SYMBOL_RULE, type DocEndpoint } from "@/lib/docs/catalog";

const GROUPS = [
  { id: "local", label: "本站接口" },
  { id: "upstream", label: "上游来源" },
] as const;

export function ApiDocs() {
  const [query, setQuery] = useState("");
  const [group, setGroup] = useState<(typeof GROUPS)[number]["id"] | "all">("all");

  const items = useMemo(() => {
    const q = query.trim().toLowerCase();
    return API_DOCS.filter((item) => {
      if (group !== "all" && item.group !== group) return false;
      if (!q) return true;
      const haystack = [
        item.title,
        item.method,
        item.path,
        item.summary,
        ...item.sources,
        ...item.params.map((param) => `${param.name} ${param.meaning}`),
        ...item.fields.map((field) => `${field.name} ${field.meaning}`),
      ]
        .join(" ")
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [group, query]);

  return (
    <SiteChrome category="接口文档" ctaHref="/market" ctaLabel="浏览行情">
      <div className="bg-canvas-parchment px-5 py-12">
        <div className="mx-auto min-w-0 max-w-[980px]">
          <h1 className="display-lg">接口文档</h1>
          <p className="mt-3 max-w-[640px] text-[17px] leading-[1.47] tracking-[-0.374px] text-ink-muted-80">
            页面调用本站接口。日 K 优先读本地，分时、盘口和成交明细直接读上游。
          </p>
          <p className="caption mt-3 max-w-[720px] text-ink-muted-48">{SYMBOL_RULE}</p>

          <div className="mt-8 flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
            <label className="sr-only" htmlFor="api-doc-search">
              搜索接口、字段或来源
            </label>
            <input
              id="api-doc-search"
              className="search-pill w-full md:max-w-[360px]"
              placeholder="搜索接口、字段或来源"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
            <div className="flex flex-wrap gap-2" role="tablist" aria-label="文档范围">
              <FilterButton active={group === "all"} onClick={() => setGroup("all")}>
                全部
              </FilterButton>
              {GROUPS.map((item) => (
                <FilterButton key={item.id} active={group === item.id} onClick={() => setGroup(item.id)}>
                  {item.label}
                </FilterButton>
              ))}
            </div>
          </div>

          <p className="caption mt-4 text-ink-muted-48">{items.length} 条</p>

          <div className="mt-6 grid min-w-0 gap-10 lg:grid-cols-[180px_minmax(0,1fr)]">
            <nav className="hidden lg:block" aria-label="接口目录">
              <div className="sticky top-28 flex flex-col gap-2">
                {items.map((item) => (
                  <a key={item.id} href={`#${item.id}`} className="caption text-ink-muted-80">
                    {item.title}
                  </a>
                ))}
              </div>
            </nav>

            <div className="flex min-w-0 flex-col gap-8">
              {items.length === 0 ? (
                <p className="caption text-ink-muted-48">没有匹配的接口。换一个字段名或来源再试。</p>
              ) : (
                items.map((item) => <Endpoint key={item.id} item={item} />)
              )}
            </div>
          </div>
        </div>
      </div>
    </SiteChrome>
  );
}

function FilterButton({
  active,
  children,
  onClick,
}: {
  active: boolean;
  children: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      role="tab"
      aria-selected={active}
      className={`h-[var(--control-height)] rounded-[var(--radius-btn)] px-4 caption ${
        active ? "bg-primary text-on-primary" : "border border-hairline bg-canvas text-ink"
      }`}
      onClick={onClick}
    >
      {children}
    </button>
  );
}

function Endpoint({ item }: { item: DocEndpoint }) {
  return (
    <article id={item.id} className="min-w-0 scroll-mt-28 border-t border-hairline pt-8">
      <p className="caption text-ink-muted-48">{item.group === "local" ? "本站接口" : "上游来源"}</p>
      <h2 className="mt-1 text-[28px] font-normal leading-[1.14] tracking-[0.196px]">{item.title}</h2>
      <p className="caption-strong mt-3 break-all text-ink">
        {item.method} {item.path}
      </p>
      <p className="mt-3 text-[17px] leading-[1.47] tracking-[-0.374px]">{item.summary}</p>

      <Section title="数据来源">
        <ul className="flex flex-col gap-2">
          {item.sources.map((source) => (
            <li key={source} className="caption text-ink">
              {source}
            </li>
          ))}
        </ul>
      </Section>

      <Section title="参数">
        {item.params.length === 0 ? (
          <p className="caption text-ink-muted-48">无参数。</p>
        ) : (
          <FieldTable
            headers={["参数", "位置", "必填", "说明"]}
            rows={item.params.map((param) => [
              param.name,
              param.in === "query" ? "查询" : param.in === "body" ? "请求体" : "路径",
              param.required ? "是" : "否",
              param.meaning,
            ])}
          />
        )}
      </Section>

      <Section title="字段">
        <FieldTable
          headers={["字段", "类型", "含义"]}
          rows={item.fields.map((field) => [field.name, field.type, field.meaning])}
        />
      </Section>

      {item.errors?.length ? (
        <Section title="错误">
          <ul className="flex flex-col gap-2">
            {item.errors.map((error) => (
              <li key={error} className="caption text-ink">
                {error}
              </li>
            ))}
          </ul>
        </Section>
      ) : null}

      {item.notes?.length ? (
        <Section title="说明">
          <ul className="flex flex-col gap-2">
            {item.notes.map((note) => (
              <li key={note} className="caption text-ink">
                {note}
              </li>
            ))}
          </ul>
        </Section>
      ) : null}

      {item.example ? (
        <Section title="示例">
          <p className="caption break-all text-ink">{item.example}</p>
        </Section>
      ) : null}
    </article>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mt-6">
      <h3 className="caption-strong">{title}</h3>
      <div className="mt-3">{children}</div>
    </section>
  );
}

function FieldTable({ headers, rows }: { headers: string[]; rows: string[][] }) {
  return (
    <div className="max-w-full overflow-x-auto">
      <table className="w-full min-w-[560px] border-collapse text-left">
        <thead>
          <tr className="border-b border-hairline">
            {headers.map((header) => (
              <th key={header} className="caption-strong py-2 pr-4 font-semibold text-ink-muted-48">
                {header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.join("|")} className="border-b border-divider-soft align-top">
              {row.map((cell, index) => (
                <td key={`${cell}-${index}`} className="caption py-2 pr-4 text-ink">
                  {cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
