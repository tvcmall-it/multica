# 工单系统界面与流程审计

日期：2026-12-23
范围：`packages/views/tickets/**`、`packages/views/layout/{app-rail,v1-sidebar,rail-workspaces}*`、`apps/web/app/tickets/**`

本审计对照仓库的 UI 契约与既有页面实现（主题定制锚点、视觉/动效 token、焦点轮廓、
导航入口、数据一致性、死代码）检查工单模块的主要流程，并记录已完成的修复与验证结果。

## 审计覆盖

| 流程 / 页面 | 关键路径 | 检查点 |
| --- | --- | --- |
| 全局入口 | `app-rail.tsx`、`v1-sidebar.tsx`、`rail-workspaces.tsx` | 工单入口位置与其它底部工具入口一致，展开/收起侧栏均可到达 |
| 工单工作台 | `tickets-workbench-page.tsx`、`ticket-{list,board,table,swimlane}.tsx` | 列表 / 看板 / 表格 / 泳道视图、筛选与排序、拖拽改状态守卫、主题锚点与数据属性 |
| 工单详情 | `ticket-detail-page.tsx` | 状态流转守卫（发布需上线日期、延期需验收反馈）、描述/验收反馈编辑、评论、关联需求与 Issue、侧栏定制 |
| 创建工单 / 新增需求 | `create-ticket-dialog.tsx`、`add-requirement-dialog.tsx` | 手动与 Agent 模式切换、展开动画、内置 Workspace Issue 桥接 |
| 规划 | `tickets-planning-page.tsx`、`create-plan-dialog.tsx` | 新建规划、排期条目奇偶行、侧栏宽度变量 |
| 版本与发布 | `tickets-versions-page.tsx` | 版本切换、发布记录、延迟日期取值、条目奇偶行、侧栏宽度变量 |
| 仪表盘 | `tickets-dashboard-page.tsx` | 逾期 / 延期风险列表、状态判定、行属性 |
| 权限 | `tickets-permissions-page.tsx`、`permissions-data.ts` | 成员与角色矩阵、未使用导出清理 |
| 主题与定制 | `docs/theming.md`、`packages/views/common/theme-anchors.test.ts` | 已注册锚点与 `data-*` 契约、公开 slot、侧栏宽度 token |

## 本次修复

### 1. 主题定制锚点对齐

- 工单列表行改为官方 `data-mc="issue-row"`，并补齐 `data-status`、`data-priority`、
  `data-assignee-type`、`data-parity`、`data-selected`。
- 看板卡片使用 `data-mc="board-card"` 并补齐状态、优先级、负责人类型；
  看板列增加 `data-status`。
- 列表、表格分组表头与泳道状态分组使用 `data-mc="issue-group-header"`（含 `data-status`）。
- 工作台外壳补充 `data-mc="page"`、`data-mc="sidebar"` 与 `data-state="expanded"`。
- 工单详情属性侧栏补充 `data-mc="issue-properties"`。
- 在 `components/view-config.ts` 增加 `ticketPriorityToken` / `ticketAssigneeType`，
  避免各视图重复拼装锚点属性。

### 2. 布局 token

- 工作台侧栏、规划页和版本页的侧栏宽度统一为
  `w-[clamp(200px,var(--sidebar-panel-width,280px),320px)]`，与主题变量
  `--sidebar-panel-width` 保持一致，替换硬编码的 `236px` / `min(..., 36vw)`。

### 3. 动效

- `create-ticket-dialog.tsx`、`create-plan-dialog.tsx` 移除内联的尺寸过渡样式，
  改用 `DialogContent` 的 `animateSize` 能力，统一走仓库动效阶梯。
- `add-requirement-dialog.tsx` 图标旋转改为 `duration-150 ease-ui-out` 并附带
  `motion-reduce:transition-none`。
- `workbench-shell.tsx` 导航标签移除硬编码的 `leading-[14px]`，改用 typography 体系。

### 4. 键盘焦点轮廓

- `ticket-board.tsx`、`ticket-detail-page.tsx` 中 5 处半透明光晕焦点
  （`focus-visible:ring-3 focus-visible:ring-ring/50`）统一替换为
  实心轮廓：`focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-ring`。

### 5. 导航入口

- 将工单工作台入口从工作空间下拉菜单移到 AppRail / V1 侧栏底部工具区
  （设置入口上方），展开与收起两种侧栏状态均提供入口，并补充对应测试
  （`app-rail.test.tsx`、`v1-sidebar.test.tsx`，同步更新 `rail-workspaces.test.tsx`）。

### 6. 数据一致性与死代码

- 工单看板、列表、表格中的逾期判定改用 `MOCK_TODAY`，去掉多处硬编码的
  `"2026-12-22"`。
- 删除或取消导出确认无调用方的本地重复组件、导出与常量：
  - `PillButton` 中的 `ClearablePillButton`（`packages/views/common/pill-button.tsx` 已有共享实现）
  - `mock-data.ts` 中未使用的 `TICKET_PROJECTS`、`findRequirement`、`updateRequirement`、
    `listRequirementExistingIssues` 及 `nextTicketNumber` 导出
  - `permissions-data.ts` 中未使用的 `PERMISSION_IDS`、`hasProjectPermissionOverrides`、
    `getRoleDataScope`、`filterTicketsForMember` 导出
  - `labels.tsx` 中未使用的 `TICKET_STATUS_TONE`、`CI_TONE` 导出及 inner SVG 的兜底色
  - `workspace-issues.ts` 中未使用的 `TICKET_TO_REMOTE_PRIORITY`、`defaultTicketWorkspace` 导出
  - `ticket-sidebar-settings.tsx` 中未使用的常量/函数导出
- 仪表盘、规划、版本页的 `TicketRow` 补齐 `parity`，用于列表条纹。

### 7. 对照 conventions / themes 规范的校准

- 按 `docs/theming.md` 的锚点契约，工单详情的 `data-mc="issue-detail"` 将
  `data-priority` 改为主题 token（`urgent` / `high` / `medium` / `low`）并补充
  `data-view="page"`。
- 按 `conventions`（`apps/docs/content/docs/developers/conventions.zh.mdx`）：
  - 简体中文文案将 `Issue` 统一为“任务”、`Agent` 统一为“智能体”；
    省略号改为 `...`，引号改为直引号 `"..."`。
  - `workspace-issues.ts` 注释里的中文示例改为纯英文，保持代码注释仅使用英文。
  - 后续提交使用 Conventional Commits 前缀（如 `fix(tickets): ...`）。

## 验证结果

以下命令在 `D:\project-list\go\multica` 执行（`feature/ticket-ui` 分支）：

| 检查 | 结果 |
| --- | --- |
| `pnpm --filter @multica/views typecheck` | 通过 |
| `pnpm --filter @multica/views lint` | 0 error（20 条既有 warning，tickets 目录无 warning） |
| `pnpm exec vitest run tickets layout common/theme-anchors.test.ts` | 55 个测试文件、665 条测试全部通过 |
| `pnpm check:ui-tokens` | 通过（1662 个源文件） |
| `pnpm check:ui-motion` | 通过（1662 个源文件） |
| `pnpm check:ui-transitions` | 通过（3446 个源文件） |
| `pnpm check:ui-reduced-motion` | 通过（1662 个源文件） |
| `pnpm check:ui-outlines` | 通过（3446 个源文件） |
| `pnpm check:ui-radii` | 通过（3210 个源文件） |
| `pnpm check:ui-exports` | 通过（82 个文件） |

未执行：全仓 `pnpm test`、`make check`（本次未改动 Go 后端与其它包）；
浏览器端人工视觉回归（本地登录态下未重新截图）。

## 已知边界与后续

- 工单模块的数据层仍是本地 Mock（见 `docs/ticket-system-technical-plan.html`），
  逾期判定依赖 `MOCK_TODAY`，待后端工单模块接入后需改为服务端日期。
- `ticket-detail-page.tsx` 与 `view-config.ts` 中 Mock 时间线解析固定按 2026 年解析，
  接入真实时间戳后应统一改为 ISO 时间。
- 本次只对齐了 `docs/theming.md` 已注册的公共锚点；若后续需要工单专属锚点
  （如工单列表/详情特有属性），需要同步更新 `@multica/core/appearance` 的锚点注册表
  与 `docs/theming.md`，以通过 `common/theme-anchors.test.ts`。
- 其它语言（`zh-Hant`、`ja`、`ko`、`fr`、`es`、`ru`、`pt-BR`）的 `tickets.json`
  目前仍是英文占位文案，尚未按 `conventions` 的术语表完成本地化。
