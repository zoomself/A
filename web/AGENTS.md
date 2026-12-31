<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->

## 设计工作流

做页面、组件、主题或视觉改动时，按这个流程执行：

1. 先读取当前任务指定的品牌 `DESIGN.md`。路径形如 `../design-md/<brand>/DESIGN.md`。未指定品牌时，读取当前主题对应的规范；仍无法确定时，先读 `../design-md/apple/DESIGN.md`。
2. 使用 Taste Skill（`.cursor/skills/design-taste-frontend/SKILL.md`）的审美规则检查布局、层级、留白、动效和信息密度。
3. 品牌 `DESIGN.md` 中的颜色、字体、间距、圆角、阴影和组件规则优先。
4. Taste Skill 只能优化视觉表达，不能擅自改变品牌设计 token。
5. 如果两者冲突，先说明冲突并给出建议，不要静默覆盖。
6. 生成后检查：
   - 是否符合品牌 `DESIGN.md`；
   - 是否存在模板化卡片、滥用渐变、字体混乱等问题；
   - 移动端、响应式和可访问性是否正常。

动态换肤时，运行时 token 以当前品牌与白天/黑夜模式为准。改某一品牌的视觉时，先改对应 `DESIGN.md`，再执行 `pnpm themes` 重新生成主题。

## 冲突时的优先级

从高到低：

1. **用户明确要求**
2. **品牌 `DESIGN.md` 的硬规则**
3. **项目现有设计系统和组件库**
4. **Taste Skill 的审美建议**
5. **AI 默认习惯**

高优先级覆盖低优先级。低优先级只能在不违反高优先级的前提下优化表达。发现冲突时，先写明冲突点和建议，等确认后再改；不要静默改 token、组件规则或用户已指定的方案。

