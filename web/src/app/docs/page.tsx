import type { Metadata } from "next";

import { ApiDocs } from "@/components/docs/ApiDocs";

export const metadata: Metadata = {
  title: "接口文档 · 澄市",
  description: "本站行情接口、上游数据来源、请求参数和返回字段。",
};

export default function DocsPage() {
  return <ApiDocs />;
}
