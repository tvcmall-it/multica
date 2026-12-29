import type {
  IssueStatus,
  LinkedIssue,
  Requirement,
  PlanItem,
  ProductPlan,
  Project,
  ProjectVersion,
  Release,
  ReleaseEnvironment,
  ReleaseStatus,
  Ticket,
  TicketActivity,
  TicketAgentSettings,
  TicketMessage,
  TicketPriority,
  TicketSource,
  TicketSubscriber,
  TicketStatus,
  TicketType,
} from "./types";
import { listMembers } from "./permissions-data";

// Local mock store for the global ticket system. Everything is global and
// project-scoped — not bound to a Multica workspace. Workspace fields on a
// linked issue only record where the external Multica issue lives.

export const MOCK_TODAY = "2026-12-22";

export const MOCK_CURRENT_USER = "林可";

let projects: Project[] = [
  {
    id: "proj-ticket",
    key: "TKT",
    name: "工单平台",
    description: "客户工单、需求提报与产品交付平台",
    status: "active",
    owner: "陈安",
    workspaceSlug: "neiwang-space",
    workspaceName: "内网-space",
  },
  {
    id: "proj-web",
    key: "WEB",
    name: "官网与内容",
    description: "官网、价格页与帮助中心内容",
    status: "active",
    owner: "林可",
    workspaceSlug: "tvc",
    workspaceName: "tvc",
  },
  {
    id: "proj-ops",
    key: "OPS",
    name: "运营后台",
    description: "内部运营、渠道与数据看板",
    status: "active",
    owner: "周远",
    workspaceSlug: "tvc-space",
    workspaceName: "tvc-space",
  },
  {
    id: "proj-ic",
    key: "IC",
    name: "IC 项目",
    description: "IC 客户项目与订单协同需求",
    status: "active",
    owner: "陈安",
    workspaceSlug: "ic",
    workspaceName: "IC",
  },
  {
    id: "proj-boss",
    key: "BOSS",
    name: "BOSS 项目",
    description: "BOSS 客户项目与功能迭代",
    status: "active",
    owner: "林可",
    workspaceSlug: "boss",
    workspaceName: "BOSS",
  },
  {
    id: "proj-tvcmall",
    key: "TVCMALL",
    name: "TVCMALL 项目",
    description: "TVCMALL 商城与渠道运营需求",
    status: "active",
    owner: "周远",
    workspaceSlug: "tvcmall",
    workspaceName: "TVCMALL",
  },
  {
    id: "proj-auto-marketing",
    key: "AUTO",
    name: "auto_marketing 项目",
    description: "自动化营销投放与线索跟进",
    status: "active",
    owner: "孙悦",
    workspaceSlug: "auto-marketing",
    workspaceName: "auto_marketing",
  },
  {
    id: "proj-erp",
    key: "ERP",
    name: "ERP 项目",
    description: "ERP 业务流程与系统集成需求",
    status: "active",
    owner: "周远",
    workspaceSlug: "erp",
    workspaceName: "ERP",
  },
];

function issue(input: Partial<LinkedIssue> & Pick<LinkedIssue, "id" | "identifier" | "title" | "projectId" | "projectName" | "status">): LinkedIssue {
  return {
    issueId: `issue-${input.identifier.toLowerCase()}`,
    workspaceSlug: "neiwang-space",
    workspaceName: "内网-space",
    assignee: "待分配",
    role: "development",
    isPrimary: true,
    syncStatus: "synced",
    lastSyncedAt: "12/18 11:40",
    ...input,
  };
}

const seedIssues: LinkedIssue[] = [
  issue({
    id: "req-118",
    identifier: "MUL-118",
    title: "导出 API：流式生成订单明细",
    projectId: "proj-ticket",
    projectName: "工单平台",
    versionId: "ver-120",
    versionName: "v1.2.0",
    status: "done",
    assignee: "Agent · 编码助手",
    run: { status: "succeeded", startedAt: "12/15 09:10", completedAt: "12/15 11:32", summary: "已提交导出接口与分页游标" },
    pullRequest: { number: 408, title: "feat(export): streaming order export API", state: "merged", ci: "success" },
  }),
  issue({
    id: "req-119",
    identifier: "MUL-119",
    title: "导出任务前端交互与进度反馈",
    projectId: "proj-ticket",
    projectName: "工单平台",
    versionId: "ver-120",
    versionName: "v1.2.0",
    status: "in_progress",
    assignee: "Agent · 前端工程",
    run: { status: "running", startedAt: "12/18 10:05", summary: "正在处理大数据量分页与失败重试" },
    pullRequest: { number: 412, title: "feat(web): batch export dialog", state: "open", ci: "pending" },
  }),
  issue({
    id: "req-121",
    identifier: "MUL-121",
    title: "修复 Excel 日期单元格时区偏移",
    projectId: "proj-ticket",
    projectName: "工单平台",
    versionId: "ver-120",
    versionName: "v1.2.0",
    status: "in_progress",
    assignee: "Agent · 缺陷修复",
    role: "fix",
    run: { status: "running", startedAt: "12/18 09:20", summary: "已复现并定位 date epoch 转换问题" },
    pullRequest: { number: 413, title: "fix(import): use UTC serial date", state: "open", ci: "failure" },
  }),
  issue({
    id: "req-124",
    identifier: "MUL-124",
    title: "通知服务重试队列与幂等键",
    projectId: "proj-ticket",
    projectName: "工单平台",
    versionId: "ver-120",
    versionName: "v1.2.0",
    status: "done",
    assignee: "Agent · 后端工程",
    run: { status: "succeeded", startedAt: "12/16 14:00", completedAt: "12/16 17:10" },
    pullRequest: { number: 410, title: "feat(notify): idempotent retry queue", state: "merged", ci: "success" },
  }),
  issue({
    id: "req-125",
    identifier: "MUL-125",
    title: "移动端推送延迟排查与埋点",
    projectId: "proj-ticket",
    projectName: "工单平台",
    versionId: "ver-120",
    versionName: "v1.2.0",
    status: "done",
    assignee: "Agent · 质量保障",
    role: "testing",
    run: { status: "succeeded", startedAt: "12/17 09:30", completedAt: "12/17 12:05" },
  }),
  issue({
    id: "req-126",
    identifier: "MUL-126",
    title: "客户门户文案更新与验收清单",
    projectId: "proj-ticket",
    projectName: "工单平台",
    versionId: "ver-120",
    versionName: "v1.2.0",
    status: "done",
    assignee: "Agent · 文档助手",
    role: "other",
    run: { status: "succeeded", startedAt: "12/17 15:00", completedAt: "12/17 16:12" },
  }),
  issue({
    id: "req-127",
    identifier: "MUL-127",
    title: "账单 PDF 导出模板",
    projectId: "proj-ticket",
    projectName: "工单平台",
    versionId: "ver-110",
    versionName: "v1.1.0",
    status: "done",
    assignee: "Agent · 编码助手",
    run: { status: "succeeded", startedAt: "12/03 10:00", completedAt: "12/03 13:40" },
    pullRequest: { number: 391, title: "feat(billing): invoice pdf", state: "merged", ci: "success" },
  }),
  issue({
    id: "req-129",
    identifier: "MUL-129",
    title: "Webhook 重试策略实现",
    projectId: "proj-ticket",
    projectName: "工单平台",
    versionId: "ver-120",
    versionName: "v1.2.0",
    status: "in_progress",
    assignee: "Agent · 后端工程",
    syncStatus: "failed",
    lastSyncedAt: "12/18 08:15",
    run: { status: "failed", startedAt: "12/17 22:00", completedAt: "12/17 22:18", summary: "指数退避配置校验失败，等待重试" },
  }),
  issue({
    id: "req-140",
    identifier: "MUL-140",
    title: "运营后台渠道筛选接口",
    projectId: "proj-ops",
    projectName: "运营后台",
    workspaceSlug: "tvc-space",
    workspaceName: "tvc-space",
    versionId: "ver-ops-210",
    versionName: "v2.1.0",
    status: "in_progress",
    assignee: "Agent · 后端工程",
    run: { status: "running", startedAt: "12/18 09:45" },
    pullRequest: { number: 415, title: "feat(ops): channel filter", state: "open", ci: "success" },
  }),
  issue({
    id: "req-130",
    identifier: "MUL-130",
    title: "工单列表键盘快捷操作",
    projectId: "proj-ticket",
    projectName: "工单平台",
    versionId: "ver-130",
    versionName: "v1.3.0",
    status: "todo",
    assignee: "待分配",
  }),
  issue({
    id: "req-131",
    identifier: "MUL-131",
    title: "审批流条件分支技术调研",
    projectId: "proj-ticket",
    projectName: "工单平台",
    versionId: "ver-130",
    versionName: "v1.3.0",
    status: "todo",
    assignee: "Agent · 调研助手",
    role: "other",
  }),
  issue({
    id: "req-132",
    identifier: "MUL-132",
    title: "官网价格页对比表组件",
    projectId: "proj-web",
    projectName: "官网与内容",
    workspaceSlug: "tvc",
    workspaceName: "tvc",
    versionId: "ver-web-200",
    versionName: "v2.0.0",
    status: "in_review",
    assignee: "Agent · 前端工程",
    run: { status: "succeeded", startedAt: "12/17 10:00", completedAt: "12/17 14:20" },
    pullRequest: { number: 414, title: "feat(site): pricing comparison", state: "open", ci: "success" },
  }),
  issue({
    id: "req-133",
    identifier: "MUL-133",
    title: "官网帮助文档搜索优化",
    projectId: "proj-web",
    projectName: "官网与内容",
    workspaceSlug: "tvc",
    workspaceName: "tvc",
    status: "todo",
    assignee: "待分配",
  }),
  issue({
    id: "req-145",
    identifier: "MUL-145",
    title: "工单状态事件同步任务",
    projectId: "proj-ticket",
    projectName: "工单平台",
    versionId: "ver-130",
    versionName: "v1.3.0",
    status: "todo",
    assignee: "待分配",
  }),
  issue({
    id: "req-146",
    identifier: "MUL-146",
    title: "修复 Safari 下导出重复触发下载",
    projectId: "proj-ticket",
    projectName: "工单平台",
    versionId: "ver-120",
    versionName: "v1.2.0",
    status: "in_progress",
    assignee: "Agent · 缺陷修复",
    role: "fix",
    run: { status: "running", startedAt: "12/22 09:40", summary: "已定位 download 事件绑定重复，补充浏览器回归用例" },
    pullRequest: { number: 416, title: "fix(export): guard safari duplicate download", state: "open", ci: "pending" },
  }),
  issue({
    id: "req-147",
    identifier: "MUL-147",
    title: "修复历史账单签名 URL 过期校验",
    projectId: "proj-ticket",
    projectName: "工单平台",
    versionId: "ver-120",
    versionName: "v1.2.0",
    status: "in_progress",
    assignee: "Agent · 缺陷修复",
    role: "fix",
    run: { status: "failed", startedAt: "12/22 09:00", completedAt: "12/22 09:35", summary: "签名过期边界用例失败，等待重新验证" },
    syncStatus: "synced",
  }),
];

const seedTickets: Ticket[] = [
  {
    id: "TKT-101",
    projectId: "proj-ticket",
    ticketNumber: "TKT-101",
    title: "订单明细批量导出与异步下载",
    description:
      "财务和运营每月需要对账，目前只能逐条复制订单明细，遇到上万条订单时非常耗时。\n\n希望在订单列表增加按当前筛选条件批量导出的能力，导出任务异步执行，完成后提供下载入口并在站内通知。",
    type: "feature",
    priority: "p1",
    status: "in_progress",
    isCore: true,
    acceptanceFeedback: "",
    source: "business",
    businessImpact: "影响财务与运营每月对账，约 40 人使用，手工整理需要半天，月底高峰容易出错。",
    expectedOutcome:
      "在订单列表筛选后可一键发起导出，导出范围与当前筛选条件一致；超过 1 万条时异步生成，完成后可在下载中心获取文件。",
    assignee: "周远",
    reporterId: "u-wangmin",
    reporterName: "王敏",
    reporterEmail: "wangmin@example.com",
    dueDate: "2026-12-24",

    expectedLaunchedAt: "2026-12-24",
    estimatedPoints: 5,
    createdAt: "12/08 10:30",
    updatedAt: "12/22 10:20",
    planIds: ["plan-2026-12"],
    versionId: "ver-120",
    activities: [
      { id: "act-101-1", actor: "王敏", action: "submitted", at: "12/08 10:30" },
      { id: "act-101-2", actor: "陈安", action: "accepted", detail: "TKT-101", at: "12/08 14:20" },
      { id: "act-101-3", actor: "陈安", action: "planned", detail: "2026 年 12 月规划", at: "12/08 15:00" },
      { id: "act-101-4", actor: "周远", action: "issue_created", detail: "MUL-118", at: "12/15 09:10" },
      { id: "act-101-5", actor: "周远", action: "issue_created", detail: "MUL-119", at: "12/18 10:05" },
      { id: "act-101-6", actor: "周远", action: "requirement_created", detail: "修复 Safari 下导出重复触发下载", at: "12/20 16:00" },
      { id: "act-101-7", actor: "周远", action: "issue_created", detail: "MUL-146", at: "12/22 09:40" },
    ],
    messages: [
      { id: "msg-101-1", author: "support", authorName: "陈安", body: "已确认需求进入 12 月规划，导出范围按当前列表筛选条件实现。", at: "12/08 14:25", pinned: true },
      { id: "msg-101-2", author: "customer", authorName: "王敏", body: "好的，另外希望导出文件里带上订单渠道和下单时间字段。", at: "12/09 09:15", reactions: [{ emoji: "👍", count: 2, reacted: false }] },
      { id: "msg-101-3", parentId: "msg-101-1", author: "support", authorName: "陈安", body: "已同步给研发，导出文件会包含渠道和下单时间字段。", at: "12/09 10:00" },
      { id: "msg-101-4", author: "support", authorName: "周远", body: "联调时发现 Safari 会重复触发下载，已拆出修复需求并关联 MUL-146。", at: "12/20 16:05" },
    ],
    attachments: [
      { name: "订单导出示例.xlsx", size: "24 KB" },
      { name: "筛选条件截图.png", size: "182 KB" },
    ],
    subscribers: [
      { id: "u-chenan", name: "陈安", email: "chenan@example.com" },
      { id: "u-linke", name: "林可", email: "linke@example.com" },
    ],
    subscribed: true,
  },
  {
    id: "TKT-102",
    projectId: "proj-ticket",
    ticketNumber: "TKT-102",
    title: "导入 Excel 时日期列出现时区偏移",
    description:
      "客户导入历史订单 Excel 时，日期列整体被解析成前一天，导致对账数据出现差异。\n\n复现环境：UTC+8 浏览器，Excel 单元格为纯日期格式。",
    type: "bug",
    priority: "p0",
    status: "in_progress",
    isCore: true,
    acceptanceFeedback: "",
    source: "customer",
    businessImpact: "影响 3 家客户的历史数据迁移，已经出现对账金额不一致的投诉。",
    expectedOutcome: "按 Excel 单元格的原始日期解析，不受浏览器本地时区影响。",
    assignee: "周远",
    reporterId: "u-liuyang",
    reporterName: "刘洋",
    reporterEmail: "liuyang@customer.example.com",
    dueDate: "2026-12-19",

    expectedLaunchedAt: "2026-12-19",
    estimatedPoints: 3,
    createdAt: "12/16 09:10",
    updatedAt: "12/21 15:10",
    planIds: ["plan-2026-12"],
    versionId: "ver-120",
    activities: [
      { id: "act-102-1", actor: "刘洋", action: "submitted", at: "12/16 09:10" },
      { id: "act-102-2", actor: "陈安", action: "accepted", detail: "TKT-102", at: "12/16 10:00" },
      { id: "act-102-3", actor: "周远", action: "issue_created", detail: "MUL-121", at: "12/18 09:20" },
    ],
    messages: [
      { id: "msg-102-1", author: "support", authorName: "陈安", body: "已升级为 P0 并安排修复，预计本周五前随 v1.2.0 发布。", at: "12/16 10:05" },
      { id: "msg-102-2", author: "support", authorName: "周远", body: "解析逻辑已修复并合并，等待回归验证后再更新 Issue 状态。", at: "12/21 15:10" },
    ],
    attachments: [{ name: "历史订单测试.xlsx", size: "56 KB" }],
  },
  {
    id: "TKT-103",
    projectId: "proj-ticket",
    ticketNumber: "TKT-103",
    title: "监控告警：移动端通知延迟超过 10 分钟",
    description:
      "过去 30 分钟移动端工单通知平均延迟超过 10 分钟，部分用户反馈收到推送时工单已被同事处理。\n\n请排查通知队列重试与推送通道状态。",
    type: "bug",
    priority: "p1",
    status: "launched",
    isCore: false,
    acceptanceFeedback:
      "已修复通知重试队列并补充移动端推送埋点，12 月 5 日随 v1.1.0 上线，连续一周晚高峰延迟低于 30 秒。",
    actualLaunchedAt: "2026-12-05",
    source: "system",
    businessImpact: "客户成功团队无法及时收到工单进展提醒，影响 SLA 响应时效。",
    expectedOutcome: "工单通知在 1 分钟内送达移动端，失败消息自动重试并记录可追踪日志。",
    assignee: "周远",
    reporterName: "监控系统",
    dueDate: "2026-12-05",

    expectedLaunchedAt: "2026-12-05",
    estimatedPoints: 3,
    createdAt: "12/02 08:40",
    updatedAt: "12/05 18:20",
    planIds: ["plan-2026-12"],
    versionId: "ver-110",
    activities: [
      { id: "act-103-1", actor: "监控系统", action: "created_ticket", at: "12/02 08:40" },
      { id: "act-103-2", actor: "陈安", action: "accepted", detail: "TKT-103", at: "12/02 09:15" },
      { id: "act-103-3", actor: "周远", action: "issue_created", detail: "MUL-124", at: "12/03 10:00" },
      { id: "act-103-4", actor: "周远", action: "issue_created", detail: "MUL-125", at: "12/04 09:30" },
      { id: "act-103-5", actor: "周远", action: "version_released", detail: "v1.1.0", at: "12/05 18:20" },
    ],
    messages: [
      { id: "msg-103-1", author: "support", authorName: "陈安", body: "已定位为通知重试队列积压导致，修复后随 v1.1.0 发布。", at: "12/02 09:20" },
      { id: "msg-103-2", author: "support", authorName: "周远", body: "已补充重试与延迟监控，晚高峰延迟恢复正常。", at: "12/05 18:25" },
    ],
    attachments: [{ name: "通知延迟监控.png", size: "96 KB" }],
  },
  {
    id: "TKT-104",
    projectId: "proj-ticket",
    ticketNumber: "TKT-104",
    title: "客户门户帮助中心文案与分类更新",
    description:
      "新版客户门户上线后，帮助中心仍沿用旧版分类和文案，部分常见问题链接失效。希望结合新的提报流程更新栏目结构与 FAQ 内容。",
    type: "feature",
    priority: "p2",
    status: "accepted",
    isCore: false,
    acceptanceFeedback: "已确认更新范围，按新版帮助中心栏目结构推进，优先完成常见问题分类与入口文案。",
    source: "product",
    businessImpact: "新客户在门户内找不到提报入口和状态说明，客服咨询量增加。",
    expectedOutcome: "帮助中心分类与门户导航一致，常见问题链接可用，关键流程配有图文说明。",
    assignee: "林可",
    reporterId: "u-sunyue",
    reporterName: "孙悦",
    reporterEmail: "sunyue@example.com",
    dueDate: "2026-12-28",

    expectedLaunchedAt: "2026-12-28",
    estimatedPoints: 2,
    createdAt: "12/16 11:00",
    updatedAt: "12/22 11:10",
    planIds: ["plan-2026-12"],
    versionId: "ver-120",
    activities: [
      { id: "act-104-1", actor: "孙悦", action: "submitted", at: "12/16 11:00" },
      { id: "act-104-2", actor: "陈安", action: "accepted", detail: "TKT-104", at: "12/16 14:30" },
      { id: "act-104-3", actor: "陈安", action: "planned", detail: "2026 年 12 月规划", at: "12/17 09:40" },
      { id: "act-104-4", actor: "林可", action: "comment", detail: "帮助中心文案初稿完成", at: "12/22 11:10" },
    ],
    messages: [
      { id: "msg-104-1", author: "support", authorName: "陈安", body: "已受理，本周先梳理栏目结构，下周完成文案和 FAQ 更新。", at: "12/16 14:35" },
      { id: "msg-104-2", author: "support", authorName: "林可", body: "帮助中心文案初稿已完成，等产品或运营确认后再提交上线。", at: "12/22 11:10" },
    ],
    attachments: [],
  },
  {
    id: "TKT-105",
    projectId: "proj-ticket",
    ticketNumber: "TKT-105",
    title: "Webhook 失败重试与告警配置",
    description:
      "第三方系统回调偶发超时，目前失败后只记录一条日志，不会自动重试，也没有告警。\n\n希望增加指数退避重试、最大重试次数配置，以及连续失败后的值班群告警。",
    type: "improvement",
    priority: "p1",
    status: "scheduled",
    isCore: true,
    acceptanceFeedback: "已受理并纳入 v1.3.0 自动化协同版本，采用指数退避重试，连续失败 3 次后通知值班群。",
    source: "developer",
    businessImpact: "外部系统回调丢失会导致工单状态不同步，需要研发人工补数据。",
    expectedOutcome: "失败回调按配置间隔自动重试，超过次数进入死信队列并触发告警。",
    assignee: "周远",
    reporterId: "u-zhouyuan",
    reporterName: "周远",
    reporterEmail: "zhouyuan@example.com",
    dueDate: "2026-12-29",

    expectedLaunchedAt: "2026-12-29",
    estimatedPoints: 5,
    createdAt: "12/12 14:00",
    updatedAt: "12/21 15:25",
    planIds: ["plan-2026-q1"],
    versionId: "ver-130",
    activities: [
      { id: "act-105-1", actor: "周远", action: "submitted", at: "12/12 14:00" },
      { id: "act-105-2", actor: "陈安", action: "accepted", detail: "TKT-105", at: "12/13 10:20" },
      { id: "act-105-3", actor: "陈安", action: "scheduled", detail: "v1.3.0", at: "12/17 16:00" },
      { id: "act-105-4", actor: "周远", action: "issue_created", detail: "MUL-129", at: "12/17 22:00" },
    ],
    messages: [
      { id: "msg-105-1", author: "support", authorName: "陈安", body: "已排入 v1.3.0，重试策略与告警阈值按研发建议执行。", at: "12/13 10:25" },
      { id: "msg-105-2", author: "support", authorName: "周远", body: "重试与告警方案评审通过，待当前版本收尾后开始开发。", at: "12/21 15:25" },
    ],
    attachments: [],
  },
  {
    id: "TKT-106",
    ticketNumber: "TKT-106",
    title: "审批流条件分支配置",
    description:
      "不同金额区间的采购审批需要走不同审批人。目前只能配置单一路径，希望支持按金额、部门和项目类型组合条件配置审批分支。",
    type: "feature",
    priority: "p2",
    status: "pending",
    isCore: false,
    acceptanceFeedback: "",
    source: "product",
    businessImpact: "大额审批和普通审批走同一路径，审批链路冗长，平均耗时增加 1 天。",
    expectedOutcome: "管理员可配置条件分支规则，提交审批时按字段自动匹配审批路径并记录命中规则。",
    assignee: "未分配",
    reporterId: "u-sunyue",
    reporterName: "孙悦",
    reporterEmail: "sunyue@example.com",
    dueDate: "2026-12-30",

    expectedLaunchedAt: "2026-12-30",
    estimatedPoints: 5,
    createdAt: "12/18 09:30",
    updatedAt: "12/18 09:30",
    planIds: [],
    activities: [
      { id: "act-106-1", actor: "孙悦", action: "submitted", at: "12/18 09:30" },
    ],
    messages: [],
    attachments: [],
  },
  {
    id: "TKT-107",
    projectId: "proj-ticket",
    ticketNumber: "TKT-107",
    title: "工单列表支持键盘快捷键",
    description:
      "高频处理工单时，希望支持键盘快捷键切换筛选、移动到下一条工单以及快速打开评论框。",
    type: "improvement",
    priority: "p2",
    status: "deferred",
    isCore: false,
    acceptanceFeedback:
      "12 月版本资源已排满，且列表筛选交互计划在 2027 Q1 调整，暂缓至 Q1 与列表改版一起评估。",
    source: "developer",
    businessImpact: "客服和 ITBP 每天处理大量工单，鼠标操作效率较低。",
    expectedOutcome: "常用操作支持快捷键，且不与浏览器和系统默认快捷键冲突。",
    assignee: "陈安",
    reporterId: "u-zhouyuan",
    reporterName: "周远",
    reporterEmail: "zhouyuan@example.com",
    dueDate: "2027-01-15",

    expectedLaunchedAt: "2027-01-15",
    estimatedPoints: 3,
    createdAt: "12/14 10:00",
    updatedAt: "12/17 16:20",
    planIds: ["plan-2026-q1"],
    activities: [
      { id: "act-107-1", actor: "周远", action: "submitted", at: "12/14 10:00" },
      { id: "act-107-2", actor: "陈安", action: "rejected", detail: "暂缓至 2027 Q1", at: "12/17 16:20" },
    ],
    messages: [
      { id: "msg-107-1", author: "support", authorName: "陈安", body: "已暂缓，等 Q1 列表交互改版时一起评估快捷键方案。", at: "12/17 16:22" },
    ],
    attachments: [],
  },
  {
    id: "TKT-108",
    projectId: "proj-ticket",
    ticketNumber: "TKT-108",
    title: "工单状态自动同步到外部 Issue",
    description:
      "工单拆分需求并关联 Multica Issue 后，目前需要研发手动回写状态。希望工单状态与负责人变更时自动同步到外部 Issue，并记录同步结果。",
    type: "tech_debt",
    priority: "p2",
    status: "accepted",
    isCore: false,
    acceptanceFeedback: "已确认同步字段与失败重试策略，先覆盖状态和负责人变更，随后在 v1.3.0 验证。",
    source: "developer",
    businessImpact: "状态不同步导致业务方看到的进度与研发系统不一致，增加沟通成本。",
    expectedOutcome: "工单状态或负责人变化后自动同步至关联 Issue，失败时进入重试队列并保留日志。",
    assignee: "周远",
    reporterId: "u-zhouyuan",
    reporterName: "周远",
    reporterEmail: "zhouyuan@example.com",
    dueDate: "2027-01-10",

    expectedLaunchedAt: "2027-01-10",
    estimatedPoints: 3,
    createdAt: "12/17 11:20",
    updatedAt: "12/18 10:10",
    planIds: ["plan-2026-q1"],
    versionId: "ver-130",
    activities: [
      { id: "act-108-1", actor: "周远", action: "submitted", at: "12/17 11:20" },
      { id: "act-108-2", actor: "陈安", action: "accepted", detail: "TKT-108", at: "12/18 10:10" },
    ],
    messages: [
      { id: "msg-108-1", author: "support", authorName: "陈安", body: "已受理，同步范围先覆盖状态、负责人和截止日期三个字段。", at: "12/18 10:12" },
    ],
    attachments: [],
  },
  {
    id: "WEB-201",
    projectId: "proj-web",
    ticketNumber: "WEB-201",
    title: "官网价格页增加套餐对比表",
    description:
      "官网价格页目前只用卡片展示三个套餐，客户反馈难以横向比较功能和额度。希望在价格页增加可切换月付/年付的套餐对比表，并兼容移动端横向滚动。",
    type: "feature",
    priority: "p1",
    status: "in_progress",
    isCore: false,
    acceptanceFeedback: "",
    source: "business",
    businessImpact: "销售反馈客户经常在价格页流失，无法快速看清企业版与专业版差异。",
    expectedOutcome: "价格页展示套餐对比表，支持月付/年付切换，移动端可横向滚动，内容和计费配置保持一致。",
    assignee: "李娜",
    reporterId: "u-linke",
    reporterName: "林可",
    reporterEmail: "linke@example.com",
    dueDate: "2026-12-28",

    expectedLaunchedAt: "2026-12-28",
    estimatedPoints: 5,
    createdAt: "12/11 10:00",
    updatedAt: "12/18 09:50",
    planIds: ["plan-web-12"],
    versionId: "ver-web-200",
    activities: [
      { id: "act-201-1", actor: "林可", action: "submitted", at: "12/11 10:00" },
      { id: "act-201-2", actor: "陈安", action: "accepted", detail: "WEB-201", at: "12/11 14:00" },
      { id: "act-201-3", actor: "林可", action: "planned", detail: "2026 年 12 月内容规划", at: "12/12 09:30" },
      { id: "act-201-4", actor: "李娜", action: "issue_created", detail: "MUL-132", at: "12/17 10:00" },
    ],
    messages: [
      { id: "msg-201-1", author: "support", authorName: "林可", body: "对比表内容已确认，计费字段会直接读取套餐配置，避免两边不一致。", at: "12/12 09:35" },
    ],
    attachments: [{ name: "价格页对比表初稿.png", size: "310 KB" }],
  },
  {
    id: "OPS-301",
    projectId: "proj-ops",
    ticketNumber: "OPS-301",
    title: "运营后台按渠道筛选工单",
    description:
      "运营同学每周需要按来源渠道统计工单量和平均处理时长，目前只能导出全部数据后在表格里手工筛选。希望在运营后台工单列表支持按渠道筛选和汇总统计。",
    type: "feature",
    priority: "p1",
    status: "in_progress",
    isCore: false,
    acceptanceFeedback: "",
    source: "product",
    businessImpact: "渠道运营周报依赖人工整理，约 4 人每周花费 3 小时，数据口径容易不一致。",
    expectedOutcome: "运营后台支持按渠道组合筛选工单，页面展示处理时长汇总，筛选结果可导出。",
    assignee: "周远",
    reporterId: "u-chenan",
    reporterName: "陈安",
    reporterEmail: "chenan@example.com",
    dueDate: "2026-12-29",

    expectedLaunchedAt: "2026-12-29",
    estimatedPoints: 5,
    createdAt: "12/12 16:00",
    updatedAt: "12/18 09:45",
    planIds: [],
    versionId: "ver-ops-210",
    activities: [
      { id: "act-301-1", actor: "陈安", action: "submitted", at: "12/12 16:00" },
      { id: "act-301-2", actor: "陈安", action: "accepted", detail: "OPS-301", at: "12/13 09:20" },
      { id: "act-301-3", actor: "周远", action: "issue_created", detail: "MUL-140", at: "12/18 09:45" },
    ],
    messages: [
      { id: "msg-301-1", author: "support", authorName: "陈安", body: "已确认先支持渠道筛选和平均处理时长统计，导出能力复用现有报表逻辑。", at: "12/13 09:25" },
    ],
    attachments: [],
  },
  {
    id: "TKT-109",
    projectId: "proj-ticket",
    ticketNumber: "TKT-109",
    title: "导入联系人时手机号前导零丢失",
    description:
      "客户从 CSV 导入联系人后，以 0 开头的手机号和座机号码被识别成数字，前导零丢失。\n\n希望导入时保留原始文本格式，并在预览中展示解析结果。",
    type: "bug",
    priority: "p1",
    status: "pending",
    isCore: false,
    acceptanceFeedback: "",
    source: "customer",
    businessImpact: "影响 2 家客户的联系人数据迁移，部分号码无法回拨。",
    expectedOutcome: "CSV 导入时手机号、座机号按文本保留前导零，预览页可核对后再确认导入。",
    assignee: "未分配",
    reporterId: "u-zhaolei",
    reporterName: "赵磊",
    reporterEmail: "zhaolei@example.com",
    dueDate: "2026-12-23",

    expectedLaunchedAt: "2026-12-23",
    estimatedPoints: 2,
    createdAt: "12/19 09:40",
    updatedAt: "12/19 09:40",
    planIds: [],
    activities: [
      { id: "act-109-1", actor: "赵磊", action: "submitted", at: "12/19 09:40" },
    ],
    messages: [],
    attachments: [{ name: "联系人导入样例.csv", size: "18 KB" }],
  },
  {
    id: "TKT-110",
    projectId: "proj-ticket",
    ticketNumber: "TKT-110",
    title: "导出任务支持失败重试与下载校验",
    description:
      "订单导出任务在网络中断时会直接失败，用户只能重新筛选并再次导出。\n\n希望支持从失败节点重试，并在下载前校验文件完整性。",
    type: "improvement",
    priority: "p2",
    status: "accepted",
    isCore: false,
    acceptanceFeedback: "已受理，当前迭代内补充失败重试入口与文件完整性校验，优先覆盖大于 1 万条的导出任务。",
    source: "developer",
    businessImpact: "大数量导出失败后需要重新等待，影响月底对账效率。",
    expectedOutcome: "导出失败支持一键重试，下载前校验文件大小与签名，异常时给出明确提示。",
    assignee: "周远",
    reporterId: "u-zhouyuan",
    reporterName: "周远",
    reporterEmail: "zhouyuan@example.com",
    dueDate: "2026-12-26",

    expectedLaunchedAt: "2026-12-26",
    estimatedPoints: 3,
    createdAt: "12/20 14:10",
    updatedAt: "12/21 10:20",
    planIds: ["plan-2026-12"],
    versionId: "ver-120",
    activities: [
      { id: "act-110-1", actor: "周远", action: "submitted", at: "12/20 14:10" },
      { id: "act-110-2", actor: "陈安", action: "accepted", detail: "TKT-110", at: "12/21 10:20" },
      { id: "act-110-3", actor: "陈安", action: "planned", detail: "2026 年 12 月规划", at: "12/21 10:25" },
    ],
    messages: [
      { id: "msg-110-1", author: "support", authorName: "陈安", body: "已受理，和 TKT-101 的导出任务一起在 v1.2.0 收尾。", at: "12/21 10:24" },
    ],
    attachments: [],
  },
  {
    id: "TKT-111",
    projectId: "proj-ticket",
    ticketNumber: "TKT-111",
    title: "工单通知支持按项目订阅",
    description:
      "目前工单状态变化会通知所有相关成员。项目经理希望只订阅自己负责项目的工单变化，并可按日汇总发送。",
    type: "feature",
    priority: "p2",
    status: "scheduled",
    isCore: false,
    acceptanceFeedback: "已纳入 v1.3.0 自动化协同版本，支持按项目订阅并选择实时通知或每日汇总。",
    source: "product",
    businessImpact: "跨项目成员收到大量无关通知，重要工单的提醒容易被忽略。",
    expectedOutcome: "成员可按项目订阅工单通知，支持实时与每日汇总两种频率，并可随时取消订阅。",
    assignee: "林可",
    reporterId: "u-sunyue",
    reporterName: "孙悦",
    reporterEmail: "sunyue@example.com",
    dueDate: "2027-01-08",

    expectedLaunchedAt: "2027-01-08",
    estimatedPoints: 5,
    createdAt: "12/21 10:05",
    updatedAt: "12/22 09:30",
    planIds: ["plan-2026-q1"],
    versionId: "ver-130",
    activities: [
      { id: "act-111-1", actor: "孙悦", action: "submitted", at: "12/21 10:05" },
      { id: "act-111-2", actor: "陈安", action: "accepted", detail: "TKT-111", at: "12/21 15:00" },
      { id: "act-111-3", actor: "陈安", action: "scheduled", detail: "v1.3.0", at: "12/22 09:30" },
    ],
    messages: [
      { id: "msg-111-1", author: "support", authorName: "陈安", body: "已排入 v1.3.0，通知频率默认跟随成员既有设置。", at: "12/22 09:32" },
    ],
    attachments: [],
  },
  {
    id: "TKT-112",
    projectId: "proj-ticket",
    ticketNumber: "TKT-112",
    title: "升级账单页后历史账单无法下载",
    description:
      "账单页升级后，客户点击历史账单的 PDF 下载链接提示签名已过期。\n\n复现范围：升级前生成的历史账单记录。",
    type: "bug",
    priority: "p0",
    status: "in_progress",
    isCore: true,
    acceptanceFeedback: "",
    source: "customer",
    businessImpact: "客户无法下载历史账单用于报销，影响 5 家正在续约的客户。",
    expectedOutcome: "历史账单下载链接可重新签名并正常下载，新生成账单与历史账单保持一致。",
    assignee: "周远",
    reporterId: "u-liuyang",
    reporterName: "刘洋",
    reporterEmail: "liuyang@customer.example.com",
    dueDate: "2026-12-22",

    expectedLaunchedAt: "2026-12-22",
    estimatedPoints: 3,
    createdAt: "12/22 09:15",
    updatedAt: "12/22 11:05",
    planIds: ["plan-2026-12"],
    versionId: "ver-120",
    activities: [
      { id: "act-112-1", actor: "刘洋", action: "submitted", at: "12/22 09:15" },
      { id: "act-112-2", actor: "陈安", action: "accepted", detail: "TKT-112", at: "12/22 09:30" },
      { id: "act-112-3", actor: "陈安", action: "planned", detail: "2026 年 12 月规划", at: "12/22 09:35" },
      { id: "act-112-4", actor: "周远", action: "issue_created", detail: "MUL-147", at: "12/22 09:45" },
    ],
    messages: [
      { id: "msg-112-1", author: "support", authorName: "陈安", body: "已升级为 P0，优先修复历史账单签名校验并今天回归。", at: "12/22 09:32" },
    ],
    attachments: [{ name: "历史账单下载报错.png", size: "142 KB" }],
  },
  {
    id: "WEB-202",
    projectId: "proj-web",
    ticketNumber: "WEB-202",
    title: "官网客户案例页图片加载缓慢",
    description:
      "客户案例页首屏需要加载多张大尺寸客户 Logo 和案例截图，移动网络下加载超过 8 秒。\n\n希望改为懒加载并补充压缩尺寸。",
    type: "bug",
    priority: "p2",
    status: "accepted",
    isCore: false,
    acceptanceFeedback: "已受理，先对首屏外图片启用懒加载并压缩尺寸，首屏关键图片保持立即加载。",
    source: "product",
    businessImpact: "移动端访客在案例页跳出率升高，销售反馈客户经常打不开案例图片。",
    expectedOutcome: "案例页首屏加载时间降到 3 秒内，首屏外图片按需加载，移动端布局不出现抖动。",
    assignee: "李娜",
    reporterId: "u-linke",
    reporterName: "林可",
    reporterEmail: "linke@example.com",
    dueDate: "2026-12-29",

    expectedLaunchedAt: "2026-12-29",
    estimatedPoints: 2,
    createdAt: "12/21 15:30",
    updatedAt: "12/22 10:40",
    planIds: ["plan-web-12"],
    versionId: "ver-web-200",
    activities: [
      { id: "act-202-1", actor: "林可", action: "submitted", at: "12/21 15:30" },
      { id: "act-202-2", actor: "陈安", action: "accepted", detail: "WEB-202", at: "12/22 10:40" },
    ],
    messages: [
      { id: "msg-202-1", author: "support", authorName: "陈安", body: "已受理，和价格页改版一起在 v2.0.0 验证。", at: "12/22 10:42" },
    ],
    attachments: [],
  },
];

function planItem(planId: string, ticketId: string, priorityOrder: number, commitment: boolean, note?: string): PlanItem {
  return {
    planId,
    ticketId,
    priorityOrder,
    commitment,
    note,
    addedAt: "12/08 15:00",
  };
}

const seedPlans: ProductPlan[] = [
  {
    id: "plan-2026-12",
    projectId: "proj-ticket",
    name: "2026 年 12 月规划",
    planType: "monthly",
    startDate: "2026-12-01",
    endDate: "2026-12-31",
    objective: "打通业务提报与研发执行闭环，完成 v1.2.0 交付。",
    keyResults: [
      { id: "kr-12-1", title: "需求评审 1 个工作日内响应", target: 100, current: 82, unit: "%" },
      { id: "kr-12-2", title: "承诺项按期交付率", target: 90, current: 75, unit: "%" },
      { id: "kr-12-3", title: "版本按计划发布", target: 2, current: 1, unit: "个" },
    ],
    status: "active",
    owner: "陈安",
    items: [
      planItem("plan-2026-12", "TKT-101", 1, true, "重点客户对账场景"),
      planItem("plan-2026-12", "TKT-102", 2, true),
      planItem("plan-2026-12", "TKT-103", 3, true),
      planItem("plan-2026-12", "TKT-104", 4, false),
      planItem("plan-2026-12", "TKT-110", 5, false),
      planItem("plan-2026-12", "TKT-112", 6, true, "线上账单下载故障"),
    ],
  },
  {
    id: "plan-2026-q1",
    projectId: "proj-ticket",
    name: "2027 Q1 规划",
    planType: "quarterly",
    startDate: "2027-01-01",
    endDate: "2027-03-31",
    objective: "提升 SLA 与交付自动化，沉淀版本发布流程。",
    keyResults: [
      { id: "kr-q1-1", title: "需求平均评审时长", target: 4, current: 0, unit: "小时" },
      { id: "kr-q1-2", title: "自动化发布覆盖率", target: 60, current: 0, unit: "%" },
    ],
    status: "draft",
    owner: "陈安",
    items: [
      planItem("plan-2026-q1", "TKT-105", 1, false),
      planItem("plan-2026-q1", "TKT-107", 2, false),
      planItem("plan-2026-q1", "TKT-108", 3, false),
      planItem("plan-2026-q1", "TKT-111", 4, false),
    ],
  },
  {
    id: "plan-web-12",
    projectId: "proj-web",
    name: "2026 年 12 月内容规划",
    planType: "monthly",
    startDate: "2026-12-01",
    endDate: "2026-12-31",
    objective: "配合新版本发布更新官网内容。",
    keyResults: [{ id: "kr-web-1", title: "重点页面更新完成", target: 2, current: 1, unit: "个" }],
    status: "active",
    owner: "林可",
    items: [
      planItem("plan-web-12", "WEB-201", 1, true),
      planItem("plan-web-12", "WEB-202", 2, false),
    ],
  },
];

const seedVersions: ProjectVersion[] = [
  {
    id: "ver-120",
    projectId: "proj-ticket",
    versionNumber: "v1.2.0",
    name: "工单效率增强",
    description: "订单批量导出、Excel 导入修复与客户门户内容更新。",
    startDate: "2026-12-08",
    targetDate: "2026-12-25",
    status: "active",
    owner: "陈安",
    ticketIds: ["TKT-101", "TKT-102", "TKT-104", "TKT-110", "TKT-112"],
    releaseNotes: "新增订单明细批量导出；修复 Excel 导入日期偏移；更新客户门户帮助中心内容。",
  },
  {
    id: "ver-110",
    projectId: "proj-ticket",
    versionNumber: "v1.1.0",
    name: "通知稳定性修复",
    description: "修复移动端工单通知延迟并补充延迟监控。",
    startDate: "2026-11-24",
    targetDate: "2026-12-05",
    releasedAt: "2026-12-05",
    status: "released",
    owner: "陈安",
    ticketIds: ["TKT-103"],
    releaseNotes: "修复移动端工单通知重试队列与推送延迟，补充延迟监控埋点。",
  },
  {
    id: "ver-130",
    projectId: "proj-ticket",
    versionNumber: "v1.3.0",
    name: "自动化协同",
    description: "Webhook 重试、状态同步与列表快捷键。",
    startDate: "2026-12-22",
    targetDate: "2027-01-18",
    status: "planning",
    owner: "陈安",
    ticketIds: ["TKT-105", "TKT-107", "TKT-108", "TKT-111"],
    releaseNotes: "",
  },
  {
    id: "ver-web-200",
    projectId: "proj-web",
    versionNumber: "v2.0.0",
    name: "官网改版",
    description: "价格页对比表与帮助文档搜索优化。",
    startDate: "2026-12-11",
    targetDate: "2027-01-15",
    status: "planning",
    owner: "林可",
    ticketIds: ["WEB-201", "WEB-202"],
    releaseNotes: "",
  },
  {
    id: "ver-ops-210",
    projectId: "proj-ops",
    versionNumber: "v2.1.0",
    name: "渠道运营看板",
    description: "按渠道筛选与统计工单处理时长。",
    startDate: "2026-12-12",
    targetDate: "2027-01-10",
    status: "active",
    owner: "周远",
    ticketIds: ["OPS-301"],
    releaseNotes: "",
  },
];

const seedReleases: Release[] = [
  {
    id: "rel-110-1",
    projectId: "proj-ticket",
    versionId: "ver-110",
    releaseNumber: "v1.1.0",
    environment: "production",
    status: "succeeded",
    releaseNotes: "修复移动端工单通知延迟并上线通知重试队列。",
    approvedBy: "陈安",
    deployedBy: "周远",
    deployedAt: "2026-12-05 18:20",
    deploymentUrl: "https://app.multica.example/tickets",
    resultSummary: "发布成功，核心流程验证通过。",
    createdAt: "2026-12-05 17:30",
  },
  {
    id: "rel-120-stg",
    projectId: "proj-ticket",
    versionId: "ver-120",
    releaseNumber: "v1.2.0-rc.1",
    environment: "staging",
    status: "pending",
    releaseNotes: "订单明细批量导出与 Excel 导入修复预发布验证。",
    approvedBy: "陈安",
    createdAt: "2026-12-18 10:00",
  },
];

function requirementFromSeedIssue(
  id: string,
  ticketId: string,
  projectId: string,
  issueId: string,
  createdAt: string,
  updatedAt = createdAt,
): Requirement {
  const issue = seedIssues.find((item) => item.id === issueId);
  if (!issue) throw new Error(`missing seed issue ${issueId}`);
  return {
    id,
    ticketId,
    projectId,
    title: issue.title,
    description: issue.title,
    assignee: issue.assignee,
    linkedIssues: [issue],
    createdAt,
    updatedAt,
  };
}

// A requirement is a workspace Issue from the ticket's selected project: one
// requirement == one Issue. Tickets without an Issue have no requirements until
// an existing Issue is linked or a new Issue is created from the workbench.
const seedRequirements: Requirement[] = [
  requirementFromSeedIssue("REQ-101-1", "TKT-101", "proj-ticket", "req-118", "12/15 09:00", "12/18 10:00"),
  requirementFromSeedIssue("REQ-101-2", "TKT-101", "proj-ticket", "req-119", "12/15 09:10", "12/17 15:00"),
  requirementFromSeedIssue("REQ-101-3", "TKT-101", "proj-ticket", "req-146", "12/20 16:00", "12/22 10:00"),
  requirementFromSeedIssue("REQ-102-1", "TKT-102", "proj-ticket", "req-121", "12/18 09:20"),
  requirementFromSeedIssue("REQ-103-1", "TKT-103", "proj-ticket", "req-124", "12/03 10:00", "12/05 17:30"),
  requirementFromSeedIssue("REQ-103-2", "TKT-103", "proj-ticket", "req-125", "12/04 09:30", "12/05 17:30"),
  requirementFromSeedIssue("REQ-105-1", "TKT-105", "proj-ticket", "req-129", "12/17 22:00", "12/18 08:15"),
  requirementFromSeedIssue("REQ-108-1", "TKT-108", "proj-ticket", "req-145", "12/17 11:30", "12/18 10:10"),
  requirementFromSeedIssue("REQ-112-1", "TKT-112", "proj-ticket", "req-147", "12/22 09:45", "12/22 11:05"),
  requirementFromSeedIssue("REQ-201-1", "WEB-201", "proj-web", "req-132", "12/17 10:00", "12/17 14:20"),
  requirementFromSeedIssue("REQ-301-1", "OPS-301", "proj-ops", "req-140", "12/18 09:45"),
];


// ---------------------------------------------------------------------------
// Extra seeded test data: 10 plans total and data for every project
// (tickets, workspace issues/requirements, versions and releases).
// ---------------------------------------------------------------------------

seedIssues.push(
  issue({
    id: "req-web-203",
    identifier: "MUL-154",
    title: "帮助中心搜索索引接入",
    projectId: "proj-web",
    projectName: "官网与内容",
    workspaceSlug: "tvc",
    workspaceName: "tvc",
    versionId: "ver-web-210",
    versionName: "v2.1.0",
    status: "in_progress",
    priority: "p1",
    assignee: "Agent · 后端工程",
    run: { status: "running", startedAt: "12/19 10:20", summary: "正在接入文档搜索索引与分词配置" },
    pullRequest: { number: 421, title: "feat(docs): full-text search index", state: "open", ci: "success" },
  }),
  issue({
    id: "req-web-204",
    identifier: "MUL-155",
    title: "案例页移动端图片懒加载",
    projectId: "proj-web",
    projectName: "官网与内容",
    workspaceSlug: "tvc",
    workspaceName: "tvc",
    versionId: "ver-web-210",
    versionName: "v2.1.0",
    status: "todo",
    priority: "p2",
    assignee: "待分配",
  }),
  issue({
    id: "req-ops-302",
    identifier: "MUL-156",
    title: "渠道处理时长聚合查询",
    projectId: "proj-ops",
    projectName: "运营后台",
    workspaceSlug: "tvc-space",
    workspaceName: "tvc-space",
    versionId: "ver-ops-210",
    versionName: "v2.1.0",
    status: "in_progress",
    priority: "p1",
    assignee: "Agent · 后端工程",
    run: { status: "running", startedAt: "12/18 14:00", summary: "聚合 SQL 已提交，补充索引优化" },
    pullRequest: { number: 422, title: "feat(ops): channel duration aggregate", state: "open", ci: "pending" },
  }),
  issue({
    id: "req-ops-303",
    identifier: "MUL-157",
    title: "周报导出任务调度",
    projectId: "proj-ops",
    projectName: "运营后台",
    workspaceSlug: "tvc-space",
    workspaceName: "tvc-space",
    versionId: "ver-ops-200",
    versionName: "v2.0.0",
    status: "done",
    priority: "p2",
    assignee: "Agent · 后端工程",
    run: { status: "succeeded", startedAt: "11/25 09:00", completedAt: "11/25 12:10" },
    pullRequest: { number: 405, title: "feat(ops): weekly report export job", state: "merged", ci: "success" },
  }),
  issue({
    id: "req-ic-401",
    identifier: "IC-101",
    title: "订单协同列表虚拟滚动",
    projectId: "proj-ic",
    projectName: "IC 项目",
    workspaceSlug: "ic",
    workspaceName: "IC",
    versionId: "ver-ic-100",
    versionName: "v1.0.0",
    status: "in_progress",
    priority: "p1",
    assignee: "Agent · 前端工程",
    run: { status: "running", startedAt: "12/12 09:30", summary: "列表虚拟滚动性能优化中" },
    pullRequest: { number: 501, title: "feat(ic): virtualized order list", state: "open", ci: "pending" },
  }),
  issue({
    id: "req-ic-402",
    identifier: "IC-102",
    title: "客户下单审批流节点配置",
    projectId: "proj-ic",
    projectName: "IC 项目",
    workspaceSlug: "ic",
    workspaceName: "IC",
    versionId: "ver-ic-100",
    versionName: "v1.0.0",
    status: "todo",
    priority: "p1",
    assignee: "陈安",
  }),
  issue({
    id: "req-boss-501",
    identifier: "BOSS-201",
    title: "退款规则条件编辑器",
    projectId: "proj-boss",
    projectName: "BOSS 项目",
    workspaceSlug: "boss",
    workspaceName: "BOSS",
    versionId: "ver-boss-200",
    versionName: "v2.0.0",
    status: "in_progress",
    priority: "p1",
    assignee: "Agent · 编码助手",
    run: { status: "running", startedAt: "12/10 10:00", summary: "规则条件编辑器联调中" },
    pullRequest: { number: 451, title: "feat(boss): refund rule editor", state: "open", ci: "success" },
  }),
  issue({
    id: "req-boss-503",
    identifier: "BOSS-202",
    title: "结算报表导出模板",
    projectId: "proj-boss",
    projectName: "BOSS 项目",
    workspaceSlug: "boss",
    workspaceName: "BOSS",
    versionId: "ver-boss-190",
    versionName: "v1.9.0",
    status: "done",
    priority: "p1",
    assignee: "Agent · 编码助手",
    run: { status: "succeeded", startedAt: "11/12 09:00", completedAt: "11/12 11:20" },
    pullRequest: { number: 448, title: "feat(boss): settlement export", state: "merged", ci: "success" },
  }),
  issue({
    id: "req-tvc-601",
    identifier: "TVC-101",
    title: "商城频道首页搭建",
    projectId: "proj-tvcmall",
    projectName: "TVCMALL 项目",
    workspaceSlug: "tvcmall",
    workspaceName: "TVCMALL",
    versionId: "ver-tvc-090",
    versionName: "v0.9.0",
    status: "done",
    priority: "p1",
    assignee: "Agent · 前端工程",
    run: { status: "succeeded", startedAt: "11/08 09:00", completedAt: "11/08 15:30" },
  }),
  issue({
    id: "req-tvc-602",
    identifier: "TVC-102",
    title: "库存同步幂等重试",
    projectId: "proj-tvcmall",
    projectName: "TVCMALL 项目",
    workspaceSlug: "tvcmall",
    workspaceName: "TVCMALL",
    versionId: "ver-tvc-100",
    versionName: "v1.0.0",
    status: "in_progress",
    priority: "p1",
    assignee: "Agent · 缺陷修复",
    role: "fix",
    run: { status: "failed", startedAt: "12/18 16:00", completedAt: "12/18 16:18", summary: "库存回写冲突用例失败，等待重试" },
  }),
  issue({
    id: "req-auto-701",
    identifier: "AUTO-101",
    title: "线索分配规则引擎",
    projectId: "proj-auto-marketing",
    projectName: "auto_marketing 项目",
    workspaceSlug: "auto-marketing",
    workspaceName: "auto_marketing",
    versionId: "ver-auto-100",
    versionName: "v1.0.0",
    status: "in_progress",
    priority: "p1",
    assignee: "Agent · 后端工程",
    run: { status: "running", startedAt: "12/11 11:00", summary: "分配规则引擎调试中" },
    pullRequest: { number: 461, title: "feat(auto): lead assignment rules", state: "open", ci: "pending" },
  }),
  issue({
    id: "req-auto-702",
    identifier: "AUTO-102",
    title: "渠道归因聚合任务",
    projectId: "proj-auto-marketing",
    projectName: "auto_marketing 项目",
    workspaceSlug: "auto-marketing",
    workspaceName: "auto_marketing",
    versionId: "ver-auto-080",
    versionName: "v0.8.0",
    status: "done",
    priority: "p2",
    assignee: "Agent · 数据工程",
    run: { status: "succeeded", startedAt: "11/05 10:00", completedAt: "11/05 14:30" },
  }),
  issue({
    id: "req-erp-801",
    identifier: "ERP-101",
    title: "采购库存联动校验",
    projectId: "proj-erp",
    projectName: "ERP 项目",
    workspaceSlug: "erp",
    workspaceName: "ERP",
    versionId: "ver-erp-100",
    versionName: "v1.0.0",
    status: "in_progress",
    priority: "p1",
    assignee: "Agent · 后端工程",
    run: { status: "running", startedAt: "12/12 14:00", summary: "采购单库存校验逻辑开发中" },
    pullRequest: { number: 471, title: "feat(erp): purchase inventory validation", state: "open", ci: "success" },
  }),
  issue({
    id: "req-erp-803",
    identifier: "ERP-102",
    title: "月结单据导出任务",
    projectId: "proj-erp",
    projectName: "ERP 项目",
    workspaceSlug: "erp",
    workspaceName: "ERP",
    versionId: "ver-erp-090",
    versionName: "v0.9.0",
    status: "done",
    priority: "p2",
    assignee: "Agent · 后端工程",
    run: { status: "succeeded", startedAt: "11/14 09:00", completedAt: "11/14 11:30" },
  }),
);

function extraSeedTicket(input: {
  id: string;
  projectId: string;
  title: string;
  description: string;
  type: TicketType;
  priority: TicketPriority;
  status: TicketStatus;
  source: TicketSource;
  businessImpact: string;
  expectedOutcome: string;
  assignee: string;
  reporterId: string;
  reporterName: string;
  reporterEmail: string;
  dueDate: string;
  estimatedPoints: number;
  createdAt: string;
  updatedAt: string;
  planIds: string[];
  versionId?: string;
  isCore?: boolean;
  acceptanceFeedback?: string;
  actualLaunchedAt?: string;
  expectedLaunchedAt?: string;
}): Ticket {
  const activities: TicketActivity[] = [
    { id: "act-" + input.id + "-1", actor: input.reporterName, action: "submitted", at: input.createdAt },
  ];
  if (input.status !== "pending") {
    activities.push({
      id: "act-" + input.id + "-2",
      actor: "陈安",
      action: "accepted",
      detail: input.id,
      at: input.updatedAt,
    });
  }
  if (input.planIds.length > 0 && input.status !== "pending") {
    activities.push({
      id: "act-" + input.id + "-3",
      actor: "陈安",
      action: "planned",
      detail:
        seedPlans.find((plan) => plan.id === input.planIds[0])?.name ??
        input.planIds[0],
      at: input.updatedAt,
    });
  }
  if (input.status === "launched") {
    activities.push({
      id: "act-" + input.id + "-4",
      actor: input.assignee,
      action: "version_released",
      detail: input.versionId,
      at: input.actualLaunchedAt ?? input.updatedAt,
    });
  }
  return {
    id: input.id,
    projectId: input.projectId,
    ticketNumber: input.id,
    title: input.title,
    description: input.description,
    type: input.type,
    priority: input.priority,
    status: input.status,
    isCore: input.isCore ?? false,
    acceptanceFeedback: input.acceptanceFeedback ?? "",
    actualLaunchedAt: input.actualLaunchedAt,
    expectedLaunchedAt: input.expectedLaunchedAt ?? input.dueDate,
    source: input.source,
    businessImpact: input.businessImpact,
    expectedOutcome: input.expectedOutcome,
    assignee: input.assignee,
    reporterId: input.reporterId,
    reporterName: input.reporterName,
    reporterEmail: input.reporterEmail,
    dueDate: input.dueDate,
    estimatedPoints: input.estimatedPoints,
    createdAt: input.createdAt,
    updatedAt: input.updatedAt,
    planIds: input.planIds,
    versionId: input.versionId,
    activities,
    messages: [],
    attachments: [],
  };
}

seedTickets.push(
  extraSeedTicket({
    id: "WEB-203",
    projectId: "proj-web",
    title: "帮助中心文档全文搜索",
    description: "帮助中心文档数量增加后，客户反馈只能按目录逐个查找。希望支持按标题和正文全文搜索，并高亮匹配关键词。",
    type: "feature",
    priority: "p1",
    status: "accepted",
    source: "product",
    businessImpact: "帮助中心查找效率低，重复咨询量占客服工单约 18%。",
    expectedOutcome: "帮助中心支持全文搜索，结果按相关度排序并高亮关键词。",
    assignee: "林可",
    reporterId: "u-sunyue",
    reporterName: "孙悦",
    reporterEmail: "sunyue@example.com",
    dueDate: "2027-01-22",

    expectedLaunchedAt: "2027-01-22",
    estimatedPoints: 5,
    createdAt: "12/19 10:00",
    updatedAt: "12/20 09:30",
    planIds: ["plan-web-q1"],
    versionId: "ver-web-210",
    acceptanceFeedback: "已受理，先接入文档搜索索引，支持标题与正文检索和关键词高亮。",
  }),
  extraSeedTicket({
    id: "WEB-204",
    projectId: "proj-web",
    title: "案例页移动端图片懒加载",
    description: "移动端访问客户案例页时图片一次性加载过多，首屏加载时间超过 6 秒，需要按视口懒加载并压缩图片尺寸。",
    type: "improvement",
    priority: "p2",
    status: "in_progress",
    source: "business",
    businessImpact: "移动端案例页跳出率升高，销售反馈客户经常打不开案例图片。",
    expectedOutcome: "案例页首屏加载时间降到 3 秒内，首屏外图片按需加载。",
    assignee: "李娜",
    reporterId: "u-linke",
    reporterName: "林可",
    reporterEmail: "linke@example.com",
    dueDate: "2027-01-18",

    expectedLaunchedAt: "2027-01-18",
    estimatedPoints: 2,
    createdAt: "12/20 11:30",
    updatedAt: "12/21 14:00",
    planIds: ["plan-web-q1"],
    versionId: "ver-web-210",
  }),
  extraSeedTicket({
    id: "OPS-302",
    projectId: "proj-ops",
    title: "运营后台工单处理时长报表",
    description: "运营需要按渠道和负责人查看工单平均处理时长及超时占比，目前只能导出手工统计。希望运营后台新增处理时长报表。",
    type: "feature",
    priority: "p1",
    status: "in_progress",
    source: "product",
    businessImpact: "渠道运营周报依赖人工整理，数据口径不一致且耗时长。",
    expectedOutcome: "运营后台按渠道展示处理时长、超时占比，并支持按周期筛选导出。",
    assignee: "周远",
    reporterId: "u-chenan",
    reporterName: "陈安",
    reporterEmail: "chenan@example.com",
    dueDate: "2026-12-29",

    expectedLaunchedAt: "2026-12-29",
    estimatedPoints: 5,
    createdAt: "12/09 10:00",
    updatedAt: "12/18 14:00",
    planIds: ["plan-ops-12"],
    versionId: "ver-ops-210",
    isCore: true,
  }),
  extraSeedTicket({
    id: "OPS-303",
    projectId: "proj-ops",
    title: "渠道运营周报自动生成",
    description: "每周一需要手动汇总各渠道运营数据并生成周报，希望定时任务自动汇总并导出周报文件。",
    type: "feature",
    priority: "p2",
    status: "launched",
    source: "business",
    businessImpact: "运营每周需要花费约 3 小时整理周报，容易遗漏渠道数据。",
    expectedOutcome: "每周定时生成渠道运营周报，支持导出和订阅通知。",
    assignee: "周远",
    reporterId: "u-sunyue",
    reporterName: "孙悦",
    reporterEmail: "sunyue@example.com",
    dueDate: "2026-12-12",

    expectedLaunchedAt: "2026-12-12",
    estimatedPoints: 3,
    createdAt: "11/28 09:30",
    updatedAt: "12/10 17:20",
    planIds: ["plan-ops-12"],
    versionId: "ver-ops-200",
    acceptanceFeedback: "已上线，周报可按渠道自动汇总并导出，数据口径与运营确认一致。",
    actualLaunchedAt: "2026-12-10",
  }),
  extraSeedTicket({
    id: "IC-401",
    projectId: "proj-ic",
    title: "IC 订单协同列表重构",
    description: "IC 客户订单量持续增长，现有订单协同列表滚动卡顿且筛选条件无法保存。希望重构列表交互并支持常用筛选视图。",
    type: "feature",
    priority: "p1",
    status: "in_progress",
    source: "business",
    businessImpact: "订单协同列表加载超过 10 秒，影响运营每日订单跟进效率。",
    expectedOutcome: "订单列表支持虚拟滚动与常用筛选视图，1 万条订单下滚动流畅。",
    assignee: "陈安",
    reporterId: "u-wangmin",
    reporterName: "王敏",
    reporterEmail: "wangmin@example.com",
    dueDate: "2026-12-28",

    expectedLaunchedAt: "2026-12-28",
    estimatedPoints: 5,
    createdAt: "12/05 10:00",
    updatedAt: "12/18 09:30",
    planIds: ["plan-ic-12"],
    versionId: "ver-ic-100",
    isCore: true,
  }),
  extraSeedTicket({
    id: "IC-402",
    projectId: "proj-ic",
    title: "客户下单审批流配置",
    description: "不同客户的下单审批节点不一致，目前需要研发改配置。希望支持按客户配置多级审批节点与审批人。",
    type: "improvement",
    priority: "p1",
    status: "accepted",
    source: "business",
    businessImpact: "客户下单审批依赖人工跟进，大客户订单平均等待超过 1 天。",
    expectedOutcome: "支持按客户配置审批节点、审批人和超时提醒，审批记录可追溯。",
    assignee: "陈安",
    reporterId: "u-sunyue",
    reporterName: "孙悦",
    reporterEmail: "sunyue@example.com",
    dueDate: "2027-01-05",

    expectedLaunchedAt: "2027-01-05",
    estimatedPoints: 5,
    createdAt: "12/12 14:30",
    updatedAt: "12/16 10:20",
    planIds: ["plan-ic-12"],
    versionId: "ver-ic-100",
    acceptanceFeedback: "已受理，按客户维度配置多级审批节点，并记录审批耗时。",
  }),
  extraSeedTicket({
    id: "IC-403",
    projectId: "proj-ic",
    title: "IC 历史订单导入模板兼容",
    description: "客户使用旧模板导入历史订单时，部分列名和日期格式无法识别。希望兼容旧模板并给出明确的错误提示。",
    type: "bug",
    priority: "p2",
    status: "pending",
    source: "customer",
    businessImpact: "影响 2 家客户历史订单迁移，需要人工调整模板后才能导入。",
    expectedOutcome: "自动识别旧版模板列名与日期格式，错误行给出可定位提示。",
    assignee: "未分配",
    reporterId: "u-liuyang",
    reporterName: "刘洋",
    reporterEmail: "liuyang@customer.example.com",
    dueDate: "2026-12-30",

    expectedLaunchedAt: "2026-12-30",
    estimatedPoints: 2,
    createdAt: "12/20 09:40",
    updatedAt: "12/20 09:40",
    planIds: ["plan-ic-12"],
  }),
  extraSeedTicket({
    id: "BOSS-501",
    projectId: "proj-boss",
    title: "BOSS 退款审批规则引擎",
    description: "BOSS 业务退款金额和原因组合较多，目前审批规则写死在代码中。希望支持可视化配置退款审批条件与处理动作。",
    type: "feature",
    priority: "p1",
    status: "in_progress",
    source: "business",
    businessImpact: "退款审批规则调整需要发版，业务等待周期约 1 周。",
    expectedOutcome: "运营可配置退款金额、原因、客户等级等条件组合及对应审批动作。",
    assignee: "林可",
    reporterId: "u-wangmin",
    reporterName: "王敏",
    reporterEmail: "wangmin@example.com",
    dueDate: "2026-12-27",

    expectedLaunchedAt: "2026-12-27",
    estimatedPoints: 8,
    createdAt: "12/04 10:15",
    updatedAt: "12/17 16:00",
    planIds: ["plan-boss-12"],
    versionId: "ver-boss-200",
    isCore: true,
  }),
  extraSeedTicket({
    id: "BOSS-502",
    projectId: "proj-boss",
    title: "BOSS 权限分级与审计日志",
    description: "BOSS 后台角色权限粒度过粗，部分敏感操作缺少审计记录。希望按菜单和操作细分权限并记录操作日志。",
    type: "improvement",
    priority: "p1",
    status: "scheduled",
    source: "product",
    businessImpact: "财务与客服共用角色，敏感操作无法追溯，存在合规风险。",
    expectedOutcome: "支持按菜单和操作配置权限，关键操作记录操作人、时间与变更内容。",
    assignee: "林可",
    reporterId: "u-zhouyuan",
    reporterName: "周远",
    reporterEmail: "zhouyuan@example.com",
    dueDate: "2027-01-12",

    expectedLaunchedAt: "2027-01-12",
    estimatedPoints: 5,
    createdAt: "12/15 11:00",
    updatedAt: "12/18 15:30",
    planIds: ["plan-boss-12"],
    versionId: "ver-boss-200",
    acceptanceFeedback: "已确认权限模型与审计字段，纳入 v2.0.0 排期。",
  }),
  extraSeedTicket({
    id: "BOSS-503",
    projectId: "proj-boss",
    title: "BOSS 结算报表导出",
    description: "财务每月结算需要手动复制 BOSS 报表数据，希望支持按结算周期一键导出并附带对账字段。",
    type: "feature",
    priority: "p1",
    status: "launched",
    source: "business",
    businessImpact: "财务每月结算报表整理耗时 2 天，容易出现金额核对差异。",
    expectedOutcome: "结算报表按周期导出，包含订单、退款与手续费对账字段。",
    assignee: "林可",
    reporterId: "u-wangmin",
    reporterName: "王敏",
    reporterEmail: "wangmin@example.com",
    dueDate: "2026-11-20",

    expectedLaunchedAt: "2026-11-20",
    estimatedPoints: 3,
    createdAt: "11/05 09:20",
    updatedAt: "11/20 17:30",
    planIds: ["plan-boss-12"],
    versionId: "ver-boss-190",
    acceptanceFeedback: "已上线，结算报表可按周期导出并完成财务对账验证。",
    actualLaunchedAt: "2026-11-20",
  }),
  extraSeedTicket({
    id: "TVCMALL-601",
    projectId: "proj-tvcmall",
    title: "TVCMALL 基础商城频道上线",
    description: "TVCMALL 需要上线基础商城频道，展示频道商品卡片、促销标签并适配移动端。",
    type: "feature",
    priority: "p1",
    status: "launched",
    source: "business",
    businessImpact: "新商城频道是季度营收目标的核心入口，需要按期上线。",
    expectedOutcome: "商城频道首页、商品卡片、促销标签与移动端布局上线。",
    assignee: "周远",
    reporterId: "u-sunyue",
    reporterName: "孙悦",
    reporterEmail: "sunyue@example.com",
    dueDate: "2026-11-28",

    expectedLaunchedAt: "2026-11-28",
    estimatedPoints: 8,
    createdAt: "11/10 10:00",
    updatedAt: "11/28 15:20",
    planIds: ["plan-tvcmall-12"],
    versionId: "ver-tvc-090",
    acceptanceFeedback: "频道页面与商品卡片已上线，移动端适配验证通过。",
    actualLaunchedAt: "2026-11-28",
  }),
  extraSeedTicket({
    id: "TVCMALL-602",
    projectId: "proj-tvcmall",
    title: "渠道库存同步与超卖预警",
    description: "多个渠道同时下单时库存回写偶发冲突，导致超卖。希望库存同步增加幂等校验并在低库存时触发预警。",
    type: "bug",
    priority: "p1",
    status: "in_progress",
    source: "customer",
    businessImpact: "渠道库存不同步导致超卖投诉，影响商城履约与客户信任。",
    expectedOutcome: "库存同步支持幂等重试，冲突时进入告警并通知运营，低库存自动预警。",
    assignee: "周远",
    reporterId: "u-linke",
    reporterName: "林可",
    reporterEmail: "linke@example.com",
    dueDate: "2026-12-29",

    expectedLaunchedAt: "2026-12-29",
    estimatedPoints: 5,
    createdAt: "12/08 10:30",
    updatedAt: "12/18 16:00",
    planIds: ["plan-tvcmall-12"],
    versionId: "ver-tvc-100",
    isCore: true,
  }),
  extraSeedTicket({
    id: "AUTO-701",
    projectId: "proj-auto-marketing",
    title: "投放线索自动分配规则",
    description: "各渠道投放线索进入后需要人工分配销售跟进，希望按渠道、地区和线索评分自动分配并支持回收。",
    type: "feature",
    priority: "p1",
    status: "in_progress",
    source: "product",
    businessImpact: "线索平均响应时长超过 2 小时，影响投放转化率。",
    expectedOutcome: "线索按规则自动分配至销售，超时未跟进自动回收并重新分配。",
    assignee: "孙悦",
    reporterId: "u-zhouyuan",
    reporterName: "周远",
    reporterEmail: "zhouyuan@example.com",
    dueDate: "2026-12-30",

    expectedLaunchedAt: "2026-12-30",
    estimatedPoints: 5,
    createdAt: "12/06 09:20",
    updatedAt: "12/18 11:00",
    planIds: ["plan-auto-12"],
    versionId: "ver-auto-100",
    isCore: true,
  }),
  extraSeedTicket({
    id: "AUTO-702",
    projectId: "proj-auto-marketing",
    title: "广告渠道归因报表",
    description: "投放团队需要查看各广告渠道带来的线索、成交与 ROI，希望按日自动汇总渠道归因报表。",
    type: "feature",
    priority: "p2",
    status: "launched",
    source: "business",
    businessImpact: "投放复盘依赖人工汇总，无法及时调整低效渠道预算。",
    expectedOutcome: "每日生成渠道归因报表，展示线索、成交与 ROI 指标。",
    assignee: "孙悦",
    reporterId: "u-chenan",
    reporterName: "陈安",
    reporterEmail: "chenan@example.com",
    dueDate: "2026-11-15",

    expectedLaunchedAt: "2026-11-15",
    estimatedPoints: 3,
    createdAt: "10/28 10:00",
    updatedAt: "11/15 16:10",
    planIds: ["plan-auto-12"],
    versionId: "ver-auto-080",
    acceptanceFeedback: "已上线，渠道归因数据每日自动刷新。",
    actualLaunchedAt: "2026-11-15",
  }),
  extraSeedTicket({
    id: "ERP-801",
    projectId: "proj-erp",
    title: "采购单与库存联动校验",
    description: "采购单审批通过后库存未及时更新，容易出现采购超量。希望采购单保存和审批时联动校验可用库存并提示。",
    type: "feature",
    priority: "p1",
    status: "in_progress",
    source: "product",
    businessImpact: "采购超量与重复下单造成库存积压，占用资金成本。",
    expectedOutcome: "采购单保存与审批时校验可用库存，超量时阻断并给出明细提示。",
    assignee: "周远",
    reporterId: "u-chenan",
    reporterName: "陈安",
    reporterEmail: "chenan@example.com",
    dueDate: "2026-12-29",

    expectedLaunchedAt: "2026-12-29",
    estimatedPoints: 5,
    createdAt: "12/03 09:40",
    updatedAt: "12/18 10:00",
    planIds: ["plan-erp-12"],
    versionId: "ver-erp-100",
    isCore: true,
  }),
  extraSeedTicket({
    id: "ERP-802",
    projectId: "proj-erp",
    title: "ERP 审批单据移动端查看",
    description: "管理层经常在外出时审批 ERP 单据，目前移动端页面适配较差。希望优化审批列表与单据详情移动端展示。",
    type: "improvement",
    priority: "p2",
    status: "pending",
    source: "business",
    businessImpact: "审批人无法及时在手机处理单据，平均审批时长增加半天。",
    expectedOutcome: "审批列表与单据详情支持移动端查看和快捷同意/驳回。",
    assignee: "未分配",
    reporterId: "u-sunyue",
    reporterName: "孙悦",
    reporterEmail: "sunyue@example.com",
    dueDate: "2027-01-08",

    expectedLaunchedAt: "2027-01-08",
    estimatedPoints: 3,
    createdAt: "12/19 14:00",
    updatedAt: "12/19 14:00",
    planIds: ["plan-erp-12"],
  }),
  extraSeedTicket({
    id: "ERP-803",
    projectId: "proj-erp",
    title: "ERP 月结单据批量导出",
    description: "财务月结时需要逐张导出 ERP 单据，希望支持按月结周期批量导出并附带对账汇总。",
    type: "feature",
    priority: "p2",
    status: "launched",
    source: "business",
    businessImpact: "月结导出耗费财务 1 天时间，人工整理容易遗漏单据。",
    expectedOutcome: "按月结周期批量导出单据与汇总表，支持后台异步任务。",
    assignee: "周远",
    reporterId: "u-wangmin",
    reporterName: "王敏",
    reporterEmail: "wangmin@example.com",
    dueDate: "2026-11-25",

    expectedLaunchedAt: "2026-11-25",
    estimatedPoints: 3,
    createdAt: "11/02 11:00",
    updatedAt: "11/25 17:45",
    planIds: ["plan-erp-12"],
    versionId: "ver-erp-090",
    acceptanceFeedback: "已上线，月结单据支持批量导出，财务核对通过。",
    actualLaunchedAt: "2026-11-25",
  }),
);

seedPlans.push(
  {
    id: "plan-web-q1",
    projectId: "proj-web",
    name: "2027 Q1 官网内容规划",
    planType: "quarterly",
    startDate: "2027-01-01",
    endDate: "2027-03-31",
    objective: "升级帮助中心搜索与案例内容体验，支撑官网 v2.1.0 发布。",
    keyResults: [
      { id: "kr-web-q1-1", title: "帮助中心搜索上线", target: 1, current: 0, unit: "个" },
      { id: "kr-web-q1-2", title: "案例页首屏加载达标率", target: 95, current: 0, unit: "%" },
    ],
    status: "draft",
    owner: "林可",
    items: [
      planItem("plan-web-q1", "WEB-203", 1, true, "帮助中心搜索索引"),
      planItem("plan-web-q1", "WEB-204", 2, false),
    ],
  },
  {
    id: "plan-ops-12",
    projectId: "proj-ops",
    name: "2026 年 12 月运营规划",
    planType: "monthly",
    startDate: "2026-12-01",
    endDate: "2026-12-31",
    objective: "完善运营后台渠道分析与周报自动化，提升运营数据时效。",
    keyResults: [
      { id: "kr-ops-1", title: "渠道处理时长报表上线", target: 1, current: 0, unit: "个" },
      { id: "kr-ops-2", title: "周报自动化覆盖渠道", target: 5, current: 5, unit: "个" },
    ],
    status: "active",
    owner: "周远",
    items: [
      planItem("plan-ops-12", "OPS-301", 1, true),
      planItem("plan-ops-12", "OPS-302", 2, true),
      planItem("plan-ops-12", "OPS-303", 3, true),
    ],
  },
  {
    id: "plan-ic-12",
    projectId: "proj-ic",
    name: "2026 年 12 月 IC 规划",
    planType: "monthly",
    startDate: "2026-12-01",
    endDate: "2026-12-31",
    objective: "完成 IC 订单协同首版与客户下单审批流配置。",
    keyResults: [
      { id: "kr-ic-1", title: "订单协同列表性能达标", target: 3, current: 1, unit: "秒" },
      { id: "kr-ic-2", title: "审批流配置覆盖客户", target: 10, current: 4, unit: "家" },
    ],
    status: "active",
    owner: "陈安",
    items: [
      planItem("plan-ic-12", "IC-401", 1, true, "大客户订单协同"),
      planItem("plan-ic-12", "IC-402", 2, true),
      planItem("plan-ic-12", "IC-403", 3, false),
    ],
  },
  {
    id: "plan-boss-12",
    projectId: "proj-boss",
    name: "2026 年 12 月 BOSS 规划",
    planType: "monthly",
    startDate: "2026-12-01",
    endDate: "2026-12-31",
    objective: "交付退款审批规则引擎与权限审计升级。",
    keyResults: [
      { id: "kr-boss-1", title: "退款规则配置化覆盖", target: 90, current: 45, unit: "%" },
      { id: "kr-boss-2", title: "敏感操作审计覆盖率", target: 100, current: 60, unit: "%" },
    ],
    status: "active",
    owner: "林可",
    items: [
      planItem("plan-boss-12", "BOSS-501", 1, true),
      planItem("plan-boss-12", "BOSS-502", 2, true),
      planItem("plan-boss-12", "BOSS-503", 3, true),
    ],
  },
  {
    id: "plan-tvcmall-12",
    projectId: "proj-tvcmall",
    name: "2026 年 12 月 TVCMALL 规划",
    planType: "monthly",
    startDate: "2026-12-01",
    endDate: "2026-12-31",
    objective: "保障商城频道稳定运行，解决渠道库存同步问题。",
    keyResults: [
      { id: "kr-tvc-1", title: "库存同步成功率", target: 99, current: 94, unit: "%" },
      { id: "kr-tvc-2", title: "超卖投诉清零", target: 0, current: 2, unit: "单" },
    ],
    status: "active",
    owner: "周远",
    items: [
      planItem("plan-tvcmall-12", "TVCMALL-601", 1, true),
      planItem("plan-tvcmall-12", "TVCMALL-602", 2, true, "线上超卖修复"),
    ],
  },
  {
    id: "plan-auto-12",
    projectId: "proj-auto-marketing",
    name: "2026 年 12 月 auto_marketing 规划",
    planType: "monthly",
    startDate: "2026-12-01",
    endDate: "2026-12-31",
    objective: "上线线索自动分配规则并沉淀投放归因能力。",
    keyResults: [
      { id: "kr-auto-1", title: "线索平均响应时长", target: 15, current: 42, unit: "分钟" },
      { id: "kr-auto-2", title: "归因报表日更覆盖率", target: 100, current: 100, unit: "%" },
    ],
    status: "approved",
    owner: "孙悦",
    items: [
      planItem("plan-auto-12", "AUTO-701", 1, true),
      planItem("plan-auto-12", "AUTO-702", 2, true),
    ],
  },
  {
    id: "plan-erp-12",
    projectId: "proj-erp",
    name: "2026 年 12 月 ERP 规划",
    planType: "monthly",
    startDate: "2026-12-01",
    endDate: "2026-12-31",
    objective: "推进采购库存联动校验与月结导出优化。",
    keyResults: [
      { id: "kr-erp-1", title: "采购超量拦截覆盖", target: 100, current: 70, unit: "%" },
      { id: "kr-erp-2", title: "月结导出耗时", target: 30, current: 60, unit: "分钟" },
    ],
    status: "active",
    owner: "周远",
    items: [
      planItem("plan-erp-12", "ERP-801", 1, true),
      planItem("plan-erp-12", "ERP-802", 2, false),
      planItem("plan-erp-12", "ERP-803", 3, true),
    ],
  },
);

const existingOps301 = seedTickets.find((ticket) => ticket.id === "OPS-301");
if (existingOps301 && !existingOps301.planIds.includes("plan-ops-12")) {
  existingOps301.planIds.push("plan-ops-12");
}
const existingOpsVersion = seedVersions.find((version) => version.id === "ver-ops-210");
if (existingOpsVersion && !existingOpsVersion.ticketIds.includes("OPS-302")) {
  existingOpsVersion.ticketIds.push("OPS-302");
}

seedVersions.push(
  {
    id: "ver-web-190",
    projectId: "proj-web",
    versionNumber: "v1.9.0",
    name: "帮助中心优化",
    description: "优化帮助中心分类导航与常见问题展示。",
    startDate: "2026-11-01",
    targetDate: "2026-11-28",
    releasedAt: "2026-11-28",
    status: "released",
    owner: "林可",
    ticketIds: [],
    releaseNotes: "优化帮助中心分类导航与常见问题展示。",
  },
  {
    id: "ver-web-210",
    projectId: "proj-web",
    versionNumber: "v2.1.0",
    name: "帮助中心与内容增长",
    description: "帮助中心全文搜索与案例页移动端体验优化。",
    startDate: "2027-01-05",
    targetDate: "2027-02-28",
    status: "planning",
    owner: "林可",
    ticketIds: ["WEB-203", "WEB-204"],
    releaseNotes: "",
  },
  {
    id: "ver-ops-200",
    projectId: "proj-ops",
    versionNumber: "v2.0.0",
    name: "运营周报自动化",
    description: "渠道运营周报自动生成与导出。",
    startDate: "2026-11-10",
    targetDate: "2026-11-30",
    releasedAt: "2026-11-30",
    status: "released",
    owner: "周远",
    ticketIds: ["OPS-303"],
    releaseNotes: "上线渠道运营周报自动生成与导出。",
  },
  {
    id: "ver-ic-090",
    projectId: "proj-ic",
    versionNumber: "v0.9.0",
    name: "IC 基础数据接入",
    description: "完成 IC 客户与商品基础数据接入。",
    startDate: "2026-10-20",
    targetDate: "2026-11-25",
    releasedAt: "2026-11-25",
    status: "released",
    owner: "陈安",
    ticketIds: [],
    releaseNotes: "完成 IC 客户与商品基础数据接入。",
  },
  {
    id: "ver-ic-100",
    projectId: "proj-ic",
    versionNumber: "v1.0.0",
    name: "IC 订单协同首版",
    description: "订单协同列表、客户下单审批流与历史订单导入兼容。",
    startDate: "2026-12-05",
    targetDate: "2027-01-08",
    status: "active",
    owner: "陈安",
    ticketIds: ["IC-401", "IC-402"],
    releaseNotes: "订单协同列表、客户下单审批流与历史订单导入兼容。",
  },
  {
    id: "ver-boss-190",
    projectId: "proj-boss",
    versionNumber: "v1.9.0",
    name: "BOSS 结算报表",
    description: "结算报表导出与对账字段。",
    startDate: "2026-10-25",
    targetDate: "2026-11-20",
    releasedAt: "2026-11-20",
    status: "released",
    owner: "林可",
    ticketIds: ["BOSS-503"],
    releaseNotes: "上线结算报表导出与对账字段。",
  },
  {
    id: "ver-boss-200",
    projectId: "proj-boss",
    versionNumber: "v2.0.0",
    name: "BOSS 审批与权限升级",
    description: "退款审批规则引擎、权限分级与审计日志。",
    startDate: "2026-12-04",
    targetDate: "2027-01-12",
    status: "active",
    owner: "林可",
    ticketIds: ["BOSS-501", "BOSS-502"],
    releaseNotes: "退款审批规则引擎、权限分级与审计日志。",
  },
  {
    id: "ver-tvc-090",
    projectId: "proj-tvcmall",
    versionNumber: "v0.9.0",
    name: "TVCMALL 基础商城",
    description: "商城频道首页、商品卡片与移动端适配。",
    startDate: "2026-10-15",
    targetDate: "2026-11-28",
    releasedAt: "2026-11-28",
    status: "released",
    owner: "周远",
    ticketIds: ["TVCMALL-601"],
    releaseNotes: "完成商城频道首页、商品卡片与移动端适配。",
  },
  {
    id: "ver-tvc-100",
    projectId: "proj-tvcmall",
    versionNumber: "v1.0.0",
    name: "渠道库存稳定版",
    description: "库存同步幂等重试与超卖预警。",
    startDate: "2026-12-01",
    targetDate: "2026-12-30",
    status: "active",
    owner: "周远",
    ticketIds: ["TVCMALL-602"],
    releaseNotes: "库存同步幂等重试与超卖预警。",
  },
  {
    id: "ver-auto-080",
    projectId: "proj-auto-marketing",
    versionNumber: "v0.8.0",
    name: "投放归因基础版",
    description: "广告渠道归因报表。",
    startDate: "2026-10-10",
    targetDate: "2026-11-15",
    releasedAt: "2026-11-15",
    status: "released",
    owner: "孙悦",
    ticketIds: ["AUTO-702"],
    releaseNotes: "上线广告渠道归因报表。",
  },
  {
    id: "ver-auto-100",
    projectId: "proj-auto-marketing",
    versionNumber: "v1.0.0",
    name: "线索自动分配",
    description: "线索自动分配规则引擎与回收机制。",
    startDate: "2026-12-06",
    targetDate: "2027-01-20",
    status: "active",
    owner: "孙悦",
    ticketIds: ["AUTO-701"],
    releaseNotes: "线索自动分配规则引擎与回收机制。",
  },
  {
    id: "ver-erp-090",
    projectId: "proj-erp",
    versionNumber: "v0.9.0",
    name: "ERP 月结优化",
    description: "月结单据批量导出与对账文件优化。",
    startDate: "2026-10-08",
    targetDate: "2026-11-25",
    releasedAt: "2026-11-25",
    status: "released",
    owner: "周远",
    ticketIds: ["ERP-803"],
    releaseNotes: "月结单据批量导出与对账文件优化。",
  },
  {
    id: "ver-erp-100",
    projectId: "proj-erp",
    versionNumber: "v1.0.0",
    name: "ERP 采购库存联动",
    description: "采购单与库存联动校验、移动端审批查看。",
    startDate: "2026-12-03",
    targetDate: "2026-12-30",
    status: "active",
    owner: "周远",
    ticketIds: ["ERP-801", "ERP-802"],
    releaseNotes: "采购单与库存联动校验、移动端审批查看。",
  },
);

function extraSeedRelease(input: {
  id: string;
  projectId: string;
  versionId: string;
  releaseNumber: string;
  environment: ReleaseEnvironment;
  status: ReleaseStatus;
  releaseNotes: string;
  approvedBy?: string;
  deployedBy?: string;
  deployedAt?: string;
  resultSummary?: string;
  createdAt: string;
}): Release {
  return {
    ...input,
    deploymentUrl:
      input.status === "succeeded"
        ? "https://app.multica.example/releases/" + input.versionId
        : undefined,
  };
}

seedReleases.push(
  extraSeedRelease({
    id: "rel-web-190-1",
    projectId: "proj-web",
    versionId: "ver-web-190",
    releaseNumber: "v1.9.0",
    environment: "production",
    status: "succeeded",
    releaseNotes: "优化帮助中心分类导航与常见问题展示。",
    approvedBy: "林可",
    deployedBy: "林可",
    deployedAt: "2026-11-28 17:10",
    resultSummary: "发布成功，帮助中心页面验证通过。",
    createdAt: "2026-11-28 16:30",
  }),
  extraSeedRelease({
    id: "rel-web-210-stg",
    projectId: "proj-web",
    versionId: "ver-web-210",
    releaseNumber: "v2.1.0-rc.1",
    environment: "staging",
    status: "pending",
    releaseNotes: "帮助中心全文搜索与案例页懒加载预发布验证。",
    approvedBy: "林可",
    createdAt: "2026-12-20 11:00",
  }),
  extraSeedRelease({
    id: "rel-ops-200-1",
    projectId: "proj-ops",
    versionId: "ver-ops-200",
    releaseNumber: "v2.0.0",
    environment: "production",
    status: "succeeded",
    releaseNotes: "上线渠道运营周报自动生成与导出。",
    approvedBy: "周远",
    deployedBy: "周远",
    deployedAt: "2026-11-30 16:40",
    resultSummary: "发布成功，周报任务按时生成。",
    createdAt: "2026-11-30 15:50",
  }),
  extraSeedRelease({
    id: "rel-ops-210-stg",
    projectId: "proj-ops",
    versionId: "ver-ops-210",
    releaseNumber: "v2.1.0-rc.1",
    environment: "staging",
    status: "pending",
    releaseNotes: "渠道处理时长报表预发布验证。",
    approvedBy: "周远",
    createdAt: "2026-12-19 10:30",
  }),
  extraSeedRelease({
    id: "rel-ic-090-1",
    projectId: "proj-ic",
    versionId: "ver-ic-090",
    releaseNumber: "v0.9.0",
    environment: "production",
    status: "succeeded",
    releaseNotes: "完成 IC 客户与商品基础数据接入。",
    approvedBy: "陈安",
    deployedBy: "周远",
    deployedAt: "2026-11-25 18:00",
    resultSummary: "发布成功，基础数据同步校验通过。",
    createdAt: "2026-11-25 17:20",
  }),
  extraSeedRelease({
    id: "rel-ic-100-stg",
    projectId: "proj-ic",
    versionId: "ver-ic-100",
    releaseNumber: "v1.0.0-rc.1",
    environment: "staging",
    status: "pending",
    releaseNotes: "订单协同列表与审批流配置预发布验证。",
    approvedBy: "陈安",
    createdAt: "2026-12-20 09:30",
  }),
  extraSeedRelease({
    id: "rel-boss-190-1",
    projectId: "proj-boss",
    versionId: "ver-boss-190",
    releaseNumber: "v1.9.0",
    environment: "production",
    status: "succeeded",
    releaseNotes: "上线结算报表导出与对账字段。",
    approvedBy: "林可",
    deployedBy: "林可",
    deployedAt: "2026-11-20 17:30",
    resultSummary: "发布成功，财务对账验证通过。",
    createdAt: "2026-11-20 16:40",
  }),
  extraSeedRelease({
    id: "rel-boss-200-stg",
    projectId: "proj-boss",
    versionId: "ver-boss-200",
    releaseNumber: "v2.0.0-rc.1",
    environment: "staging",
    status: "pending",
    releaseNotes: "退款审批规则引擎与权限审计预发布验证。",
    approvedBy: "林可",
    createdAt: "2026-12-21 10:00",
  }),
  extraSeedRelease({
    id: "rel-tvc-090-1",
    projectId: "proj-tvcmall",
    versionId: "ver-tvc-090",
    releaseNumber: "v0.9.0",
    environment: "production",
    status: "succeeded",
    releaseNotes: "完成商城频道首页、商品卡片与移动端适配。",
    approvedBy: "周远",
    deployedBy: "周远",
    deployedAt: "2026-11-28 15:20",
    resultSummary: "发布成功，商城频道验证通过。",
    createdAt: "2026-11-28 14:30",
  }),
  extraSeedRelease({
    id: "rel-tvc-100-stg",
    projectId: "proj-tvcmall",
    versionId: "ver-tvc-100",
    releaseNumber: "v1.0.0-rc.1",
    environment: "staging",
    status: "pending",
    releaseNotes: "库存同步幂等重试与超卖预警预发布验证。",
    approvedBy: "周远",
    createdAt: "2026-12-20 14:00",
  }),
  extraSeedRelease({
    id: "rel-auto-080-1",
    projectId: "proj-auto-marketing",
    versionId: "ver-auto-080",
    releaseNumber: "v0.8.0",
    environment: "production",
    status: "succeeded",
    releaseNotes: "上线广告渠道归因报表。",
    approvedBy: "孙悦",
    deployedBy: "孙悦",
    deployedAt: "2026-11-15 16:10",
    resultSummary: "发布成功，归因数据每日刷新。",
    createdAt: "2026-11-15 15:20",
  }),
  extraSeedRelease({
    id: "rel-auto-100-stg",
    projectId: "proj-auto-marketing",
    versionId: "ver-auto-100",
    releaseNumber: "v1.0.0-rc.1",
    environment: "staging",
    status: "pending",
    releaseNotes: "线索自动分配规则引擎预发布验证。",
    approvedBy: "孙悦",
    createdAt: "2026-12-21 09:00",
  }),
  extraSeedRelease({
    id: "rel-erp-090-1",
    projectId: "proj-erp",
    versionId: "ver-erp-090",
    releaseNumber: "v0.9.0",
    environment: "production",
    status: "succeeded",
    releaseNotes: "月结单据批量导出与对账文件优化。",
    approvedBy: "周远",
    deployedBy: "周远",
    deployedAt: "2026-11-25 17:45",
    resultSummary: "发布成功，月结导出任务验证通过。",
    createdAt: "2026-11-25 17:00",
  }),
  extraSeedRelease({
    id: "rel-erp-100-stg",
    projectId: "proj-erp",
    versionId: "ver-erp-100",
    releaseNumber: "v1.0.0-rc.1",
    environment: "staging",
    status: "pending",
    releaseNotes: "采购库存联动校验预发布验证。",
    approvedBy: "周远",
    createdAt: "2026-12-20 16:30",
  }),
);

seedRequirements.push(
  requirementFromSeedIssue("REQ-203-1", "WEB-203", "proj-web", "req-web-203", "12/19 10:30", "12/20 09:40"),
  requirementFromSeedIssue("REQ-204-1", "WEB-204", "proj-web", "req-web-204", "12/21 10:00", "12/21 14:00"),
  requirementFromSeedIssue("REQ-302-1", "OPS-302", "proj-ops", "req-ops-302", "12/10 10:30", "12/18 14:00"),
  requirementFromSeedIssue("REQ-303-1", "OPS-303", "proj-ops", "req-ops-303", "11/28 10:00", "11/25 12:10"),
  requirementFromSeedIssue("REQ-401-1", "IC-401", "proj-ic", "req-ic-401", "12/06 09:00", "12/12 09:30"),
  requirementFromSeedIssue("REQ-402-1", "IC-402", "proj-ic", "req-ic-402", "12/13 10:00", "12/16 10:20"),
  requirementFromSeedIssue("REQ-501-1", "BOSS-501", "proj-boss", "req-boss-501", "12/05 11:00", "12/10 10:00"),
  requirementFromSeedIssue("REQ-503-1", "BOSS-503", "proj-boss", "req-boss-503", "11/06 10:00", "11/12 11:20"),
  requirementFromSeedIssue("REQ-601-1", "TVCMALL-601", "proj-tvcmall", "req-tvc-601", "11/11 10:00", "11/08 15:30"),
  requirementFromSeedIssue("REQ-602-1", "TVCMALL-602", "proj-tvcmall", "req-tvc-602", "12/09 11:00", "12/18 16:00"),
  requirementFromSeedIssue("REQ-701-1", "AUTO-701", "proj-auto-marketing", "req-auto-701", "12/07 09:30", "12/11 11:00"),
  requirementFromSeedIssue("REQ-702-1", "AUTO-702", "proj-auto-marketing", "req-auto-702", "10/29 10:00", "11/05 14:30"),
  requirementFromSeedIssue("REQ-801-1", "ERP-801", "proj-erp", "req-erp-801", "12/04 10:00", "12/12 14:00"),
  requirementFromSeedIssue("REQ-803-1", "ERP-803", "proj-erp", "req-erp-803", "11/03 10:00", "11/14 11:30"),
);

export interface TicketMutationSync {
  onCreateTicket?: (input: CreateTicketInput, ticket: Ticket) => void;
  onUpdateTicket?: (ticket: Ticket, previous: Ticket, patch: Partial<Ticket>) => void;
  onArchiveTicket?: (ticket: Ticket, archived: boolean) => void;
  onSetSubscription?: (ticket: Ticket, subscribed: boolean, memberId?: string) => void;
  onLinkIssues?: (ticket: Ticket, project: Project, requirements: Requirement[], issues: LinkedIssue[]) => void;
  onNewIssue?: (ticket: Ticket, project: Project, result: { requirement: Requirement; issue: LinkedIssue }, input: { title: string; description?: string; versionId?: string; startDev?: boolean; status?: IssueStatus; priority?: TicketPriority; assignee?: string; actor?: string }) => void;
  onRemoveRequirement?: (ticket: Ticket, requirement: Requirement) => void;
  onAddMessage?: (ticket: Ticket, message: TicketMessage) => void;
  onUpdateMessage?: (ticket: Ticket, message: TicketMessage, patch: Partial<Omit<TicketMessage, "id" | "parentId">>) => void;
  onToggleMessageReaction?: (ticket: Ticket, messageId: string, emoji: string, reacted: boolean) => void;
  onRemoveMessage?: (ticket: Ticket, message: TicketMessage) => void;
  onCreatePlan?: (plan: ProductPlan) => void;
  onUpdatePlan?: (plan: ProductPlan, previous: ProductPlan) => void;
  onUpsertPlanItem?: (planId: string, ticketId: string, item: PlanItem) => void;
  onRemovePlanItem?: (planId: string, ticketId: string) => void;
  onReplaceVersionTickets?: (versionId: string, ticketIds: string[]) => void;
  onAssignTicketVersion?: (ticket: Ticket, previousVersionId: string | undefined, versionId: string | undefined) => void;
  onUpdateVersion?: (version: ProjectVersion, previous: ProjectVersion) => void;
  onCreateRelease?: (release: Release) => void;
  onUpdateRelease?: (release: Release, previous: Release) => void;
}

let mutationSync: TicketMutationSync | null = null;

export function setTicketMutationSync(handlers: TicketMutationSync | null): void {
  mutationSync = handlers;
}

export interface TicketDataSnapshot {
  projects: Project[];
  tickets: Ticket[];
  requirements: Requirement[];
  workspaceIssues: LinkedIssue[];
  plans: ProductPlan[];
  versions: ProjectVersion[];
  releases: Release[];
}

export function replaceTicketProjects(nextProjects: Project[]): void {
  projects = nextProjects;
}

/** Replaces the local view-model cache with data loaded from /api/tickets/v1. */
export function replaceTicketDataFromApi(snapshot: TicketDataSnapshot): void {
  projects = snapshot.projects;
  ticketStore.clear();
  for (const ticket of snapshot.tickets) {
    ticketStore.set(ticket.ticketNumber.toUpperCase(), ticket);
  }
  requirementStore.clear();
  for (const requirement of snapshot.requirements) {
    requirementStore.set(requirement.id, requirement);
  }
  workspaceIssueStore.clear();
  for (const issue of snapshot.workspaceIssues) {
    workspaceIssueStore.set(issue.id, issue);
  }
  planStore.clear();
  for (const plan of snapshot.plans) planStore.set(plan.id, plan);
  versionStore.clear();
  for (const version of snapshot.versions) versionStore.set(version.id, version);
  releaseStore.clear();
  for (const release of snapshot.releases) releaseStore.set(release.id, release);
}

export function replaceTicketListFromApi(
  snapshot: Pick<TicketDataSnapshot, "tickets" | "requirements" | "workspaceIssues">,
): void {
  ticketStore.clear();
  for (const ticket of snapshot.tickets) {
    ticketStore.set(ticket.ticketNumber.toUpperCase(), ticket);
  }
  requirementStore.clear();
  for (const requirement of snapshot.requirements) {
    requirementStore.set(requirement.id, requirement);
  }
  workspaceIssueStore.clear();
  for (const issue of snapshot.workspaceIssues) {
    workspaceIssueStore.set(issue.id, issue);
  }
}

const ticketStore = new Map<string, Ticket>(seedTickets.map((ticket) => [ticket.ticketNumber.toUpperCase(), ticket]));
const requirementStore = new Map<string, Requirement>(
  seedRequirements.map((requirement) => [requirement.id, requirement]),
);
// Mock Multica workspace Issues; selecting one or creating a new one from the
// project picker turns it into a ticket requirement.
const workspaceIssueStore = new Map<string, LinkedIssue>(
  seedIssues.map((issue) => [issue.id, issue]),
);
const planStore = new Map<string, ProductPlan>(seedPlans.map((plan) => [plan.id, plan]));
const versionStore = new Map<string, ProjectVersion>(seedVersions.map((version) => [version.id, version]));
const releaseStore = new Map<string, Release>(seedReleases.map((release) => [release.id, release]));

const EMPTY_AGENT_SETTINGS: TicketAgentSettings = {
  workspaceId: "",
  allowlist: [],
  actorUserId: "",
  canManage: false,
  workspaces: [],
  members: [],
  agents: [],
};

export interface TicketSummarySnapshot {
  total: number;
  noProject: number;
  projects: Record<string, number>;
  surveyCount?: number;
  assignedCount?: number;
  submittedCount?: number;
}

let ticketSummary: TicketSummarySnapshot | null = null;

export function getTicketSummary(): TicketSummarySnapshot | null {
  return ticketSummary;
}

export function replaceTicketSummary(summary: TicketSummarySnapshot | null): void {
  ticketSummary = summary;
}

let agentSettings: TicketAgentSettings = { ...EMPTY_AGENT_SETTINGS };

export function getTicketAgentSettings(): TicketAgentSettings {
  return agentSettings;
}

export function replaceTicketAgentSettings(settings: TicketAgentSettings): void {
  agentSettings = settings;
}

export function listProjects(): Project[] {
  return projects;
}

export function findProject(id: string | undefined | null): Project | undefined {
  if (!id) return undefined;
  return projects.find((project) => project.id === id || project.key === id);
}

export function listTickets(): Ticket[] {
  return Array.from(ticketStore.values());
}

export function listRequirements(ticketId?: string): Requirement[] {
  const requirements = Array.from(requirementStore.values());
  return ticketId
    ? requirements.filter((requirement) => requirement.ticketId === ticketId)
    : requirements;
}

export function getRequirementStatus(requirement: Requirement): IssueStatus {
  const issues = requirement.linkedIssues;
  if (issues.length === 0) return requirement.status ?? "todo";
  if (issues.every((issue) => issue.status === "done")) return "done";
  if (issues.every((issue) => issue.status === "cancelled")) return "cancelled";
  if (
    issues.some(
      (issue) =>
        issue.status === "in_progress" ||
        issue.status === "in_review" ||
        issue.status === "done",
    )
  ) {
    return "in_progress";
  }
  return "todo";
}

function nextRequirementId(ticket: Ticket): string {
  const suffix = ticket.ticketNumber.split("-")[1] ?? ticket.id;
  const existing = Array.from(requirementStore.values()).filter(
    (requirement) => requirement.ticketId === ticket.id,
  );
  const maxNumber = existing.reduce((max, requirement) => {
    const last = Number(requirement.id.split("-").pop());
    return Number.isFinite(last) ? Math.max(max, last) : max;
  }, 0);
  return `REQ-${suffix}-${maxNumber + 1}`;
}

function buildRequirement(ticket: Ticket, project: Project, issue: LinkedIssue): Requirement {
  const at = "12/22 12:30";
  return {
    id: nextRequirementId(ticket),
    ticketId: ticket.id,
    projectId: project.id,
    title: issue.title,
    description: issue.title,
    assignee: issue.assignee,
    linkedIssues: [issue],
    createdAt: at,
    updatedAt: at,
  };
}

export function listProjectWorkspaceIssues(
  projectId: string | undefined | null,
): LinkedIssue[] {
  if (!projectId) return [];
  return Array.from(workspaceIssueStore.values()).filter(
    (issue) => issue.projectId === projectId,
  );
}

export function addRequirementFromIssue(
  ticketId: string,
  projectId: string,
  issue: LinkedIssue,
): { requirement?: Requirement; duplicate?: boolean; projectMismatch?: boolean } | undefined {
  const ticket = findMockTicket(ticketId);
  if (!ticket) return undefined;
  const project = findProject(projectId);
  if (!project) return undefined;
  if (issue.projectId !== project.id) return { projectMismatch: true };
  const duplicate = listRequirements(ticket.id).some((requirement) =>
    requirement.linkedIssues.some(
      (item) => item.id === issue.id || item.identifier === issue.identifier,
    ),
  );
  if (duplicate) return { duplicate: true };
  const requirement = buildRequirement(ticket, project, issue);
  requirementStore.set(requirement.id, requirement);
  return { requirement };
}

export function addRequirementsFromIssues(
  ticketId: string,
  projectId: string,
  issues: LinkedIssue[],
): Requirement[] {
  const created: Requirement[] = [];
  for (const issue of issues) {
    const result = addRequirementFromIssue(ticketId, projectId, issue);
    if (result?.requirement) created.push(result.requirement);
  }
  if (created.length > 0) {
    const ticket = findMockTicket(ticketId);
    const project = findProject(projectId);
    if (ticket && project) mutationSync?.onLinkIssues?.(ticket, project, created, issues);
  }
  return created;
}

export function createWorkspaceIssueForTicket(
  ticketId: string,
  projectId: string,
  input: {
    title: string;
    description?: string;
    versionId?: string;
    startDev?: boolean;
    status?: IssueStatus;
    priority?: TicketPriority;
    assignee?: string;
    actor?: string;
  },
): { requirement: Requirement; issue: LinkedIssue } | undefined {
  const ticket = findMockTicket(ticketId);
  if (!ticket) return undefined;
  const project = findProject(projectId);
  if (!project) return undefined;
  const version = findVersion(input.versionId);
  const numbers = Array.from(workspaceIssueStore.values())
    .map((item) => Number(item.identifier.split("-")[1]))
    .filter((value) => Number.isFinite(value));
  const nextNumber = (numbers.length > 0 ? Math.max(...numbers) : 0) + 1;
  const identifier = `MUL-${nextNumber}`;
  const issue: LinkedIssue = {
    id: `req-new-${identifier.toLowerCase()}-${workspaceIssueStore.size + 1}`,
    issueId: `issue-${identifier.toLowerCase()}-${workspaceIssueStore.size + 1}`,
    identifier,
    title: input.title.trim(),
    description: input.description?.trim() || undefined,
    workspaceSlug: project.workspaceSlug,
    workspaceName: project.workspaceName,
    projectId: project.id,
    projectName: project.name,
    versionId: version?.id,
    versionName: version?.versionNumber,
    status: input.status ?? "todo",
    priority: input.priority ?? "p2",
    assignee: input.assignee ?? "未分配",
    role: "development",
    isPrimary: true,
    syncStatus: "synced",
    lastSyncedAt: "12/22 12:30",
  };
  workspaceIssueStore.set(issue.id, issue);
  const requirement = buildRequirement(ticket, project, issue);
  requirementStore.set(requirement.id, requirement);
  if (input.startDev && ["pending", "accepted", "scheduled"].includes(ticket.status)) {
    updateTicket(ticket.id, { status: "in_progress" });
  }
  mutationSync?.onNewIssue?.(ticket, project, { requirement, issue }, input);
  return { requirement, issue };
}

export function attachWorkspaceIssueRequirement(
  ticketId: string,
  projectId: string,
  issue: LinkedIssue,
  options?: { versionId?: string; startDev?: boolean },
): { requirement: Requirement; issue: LinkedIssue } | undefined {
  const ticket = findMockTicket(ticketId);
  const project = findProject(projectId);
  if (!ticket || !project) return undefined;
  const version = findVersion(options?.versionId);
  const linkedIssue: LinkedIssue = {
    ...issue,
    projectId: project.id,
    projectName: project.name,
    versionId: version?.id ?? issue.versionId,
    versionName: version?.versionNumber ?? issue.versionName,
  };
  workspaceIssueStore.set(linkedIssue.id, linkedIssue);
  const result = addRequirementFromIssue(ticket.id, project.id, linkedIssue);
  if (!result?.requirement) return undefined;
  if (options?.startDev && ["pending", "accepted", "scheduled"].includes(ticket.status)) {
    updateTicket(ticket.id, { status: "in_progress" });
  }
  mutationSync?.onLinkIssues?.(ticket, project, [result.requirement], [linkedIssue]);
  return { requirement: result.requirement, issue: linkedIssue };
}

export function removeRequirement(id: string): Requirement | undefined {
  const existing = requirementStore.get(id);
  if (!existing) return undefined;
  requirementStore.delete(id);
  const ticket = findMockTicket(existing.ticketId);
  if (ticket) mutationSync?.onRemoveRequirement?.(ticket, existing);
  return existing;
}

export function listTicketIssues(ticketId: string): LinkedIssue[] {
  return listRequirements(ticketId).flatMap((requirement) => requirement.linkedIssues);
}

export function findMockTicket(idOrNumber: string): Ticket | undefined {
  let decoded = idOrNumber;
  try {
    decoded = decodeURIComponent(idOrNumber);
  } catch {
    decoded = idOrNumber;
  }
  const key = decoded.trim().toUpperCase();
  if (ticketStore.has(key)) return ticketStore.get(key);
  for (const ticket of ticketStore.values()) {
    if (ticket.id.toUpperCase() === key) return ticket;
  }
  return undefined;
}

function nextTicketNumber(projectId?: string): string {
  const key = findProject(projectId)?.key ?? "TKT";
  const numbers = Array.from(ticketStore.values())
    .filter((ticket) => ticket.ticketNumber.startsWith(`${key}-`))
    .map((ticket) => Number(ticket.ticketNumber.split("-")[1]))
    .filter((value) => Number.isFinite(value));
  const next = (numbers.length > 0 ? Math.max(...numbers) : 100) + 1;
  return `${key}-${next}`;
}

export interface CreateTicketInput {
  title: string;
  description: string;
  type: TicketType;
  priority: TicketPriority;
  projectId?: string;
  source: Ticket["source"];
  reporterName: string;
  reporterEmail?: string;
  businessImpact?: string;
  expectedOutcome?: string;
  assignee?: string;
  assigneeType?: "member" | "agent" | "squad" | "none";
  assigneeAgentId?: string;
  assigneeMemberId?: string;
  agentId?: string;
  agentName?: string;
  dueDate?: string;
  estimatedPoints?: number;
  attachments?: { name: string; size: string }[];
  status?: Ticket["status"];
  isCore?: boolean;
  acceptanceFeedback?: string;
  actualLaunchedAt?: string;
  expectedLaunchedAt?: string;
  relatedTicketId?: string;
  actor?: string;
}

export function upsertTicket(ticket: Ticket): void {
  ticketStore.set(ticket.ticketNumber.toUpperCase(), ticket);
}

export function addTicket(input: CreateTicketInput): Ticket {
  const ticketNumber = nextTicketNumber(input.projectId);
  const at = "12/18 12:30";
  const ticket: Ticket = {
    id: ticketNumber,
    projectId: input.projectId,
    ticketNumber,
    title: input.title.trim(),
    description: input.description.trim(),
    type: input.type,
    priority: input.priority,
    status: input.status ?? "pending",
    isCore: input.isCore ?? false,
    acceptanceFeedback: input.acceptanceFeedback ?? "",
    actualLaunchedAt: input.actualLaunchedAt,
    expectedLaunchedAt: input.expectedLaunchedAt,
    source: input.source,
    businessImpact: input.businessImpact?.trim() ?? "",
    expectedOutcome: input.expectedOutcome?.trim() ?? "",
    assignee: input.assignee ?? "未分配",
    assigneeType: input.assigneeType ?? "none",
    assigneeAgentId: input.assigneeAgentId,
    assigneeMemberId: input.assigneeMemberId,
    agentId: input.agentId,
    agentName: input.agentName,
    reporterName: input.reporterName || "匿名提报人",
    reporterEmail: input.reporterEmail,
    dueDate: input.dueDate ?? "2026-12-31",
    estimatedPoints: input.estimatedPoints ?? 0,
    createdAt: at,
    updatedAt: at,
    planIds: [],
    relatedTicketId: input.relatedTicketId,
    activities: [
      {
        id: `act-${ticketNumber}-1`,
        actor: input.reporterName || "访客",
        action: "created_ticket",
        at,
      },
    ],
    messages: [],
    attachments: input.attachments ?? [],
    subscribers: (() => {
      const member = listMembers().find(
        (item) =>
          item.name === input.reporterName ||
          (input.reporterEmail && item.email === input.reporterEmail),
      );
      if (member) {
        return [
          {
            id: member.id,
            name: member.name,
            email: member.email,
            avatarUrl: member.avatarUrl,
          },
        ];
      }
      if (!input.reporterName) return [];
      return [
        {
          id: `reporter:${input.reporterName}`,
          name: input.reporterName,
          email: input.reporterEmail,
        },
      ];
    })(),
    subscribed: true,
  };
  ticketStore.set(ticketNumber.toUpperCase(), ticket);
  mutationSync?.onCreateTicket?.(input, ticket);
  return ticket;
}

export function updateTicket(id: string, patch: Partial<Ticket>): Ticket | undefined {
  const existing = findMockTicket(id);
  if (!existing) return undefined;
  const next: Ticket = {
    ...existing,
    ...patch,
    updatedAt: "12/18 12:30",
  };
  ticketStore.set(existing.ticketNumber.toUpperCase(), next);
  mutationSync?.onUpdateTicket?.(next, existing, patch);
  return next;
}

interface SubscriptionActor {
  id?: string;
  name: string;
  email?: string;
  avatarUrl?: string;
}

/** Toggle a local ticket subscriber (self by default) and sync via API. */
export function setTicketSubscription(
  id: string,
  subscribed: boolean,
  actor: SubscriptionActor,
  target?: SubscriptionActor,
): Ticket | undefined {
  const existing = findMockTicket(id);
  if (!existing) return undefined;
  const subject = target ?? actor;
  const member = listMembers().find(
    (item) =>
      (subject.id ? item.id === subject.id : false) ||
      item.name === subject.name ||
      (subject.email ? item.email === subject.email : false),
  );
  const subjectId = member?.id ?? subject.id ?? `user:${subject.email ?? subject.name}`;
  const matchesSubject = (sub: TicketSubscriber) =>
    sub.id === subjectId ||
    (subject.email ? sub.email === subject.email : false) ||
    (!sub.email && sub.name === subject.name);
  const matchesActor = (sub: TicketSubscriber) =>
    (actor.id ? sub.id === actor.id : false) ||
    sub.name === actor.name ||
    (actor.email ? sub.email === actor.email : false);
  const current = existing.subscribers ?? [];
  let subscribers = current;
  if (subscribed) {
    if (!current.some(matchesSubject)) {
      subscribers = [
        ...current,
        {
          id: subjectId,
          name: member?.name ?? subject.name,
          email: member?.email ?? subject.email,
          avatarUrl: member?.avatarUrl ?? subject.avatarUrl,
        },
      ];
    }
  } else {
    subscribers = current.filter((sub) => !matchesSubject(sub));
  }
  const selfSubscribed = subscribers.some(matchesActor);
  const next = updateTicket(id, { subscribers, subscribed: selfSubscribed });
  if (next) {
    mutationSync?.onSetSubscription?.(
      next,
      subscribed,
      target ? subjectId : undefined,
    );
  }
  return next;
}

export function setTicketArchived(
  id: string,
  archived: boolean,
  memberId?: string,
): Ticket | undefined {
  const existing = findMockTicket(id);
  if (!existing) return undefined;
  if (Boolean(existing.archivedAt) === archived) return existing;
  const updated = updateTicket(id, {
    archivedAt: archived ? new Date().toISOString() : undefined,
  });
  if (updated) {
    if (ticketSummary) {
      const delta = archived ? -1 : 1;
      ticketSummary = {
        ...ticketSummary,
        total: Math.max(0, ticketSummary.total + delta),
        noProject: updated.projectId
          ? ticketSummary.noProject
          : Math.max(0, ticketSummary.noProject + delta),
        projects: updated.projectId
          ? {
              ...ticketSummary.projects,
              [updated.projectId]: Math.max(
                0,
                (ticketSummary.projects[updated.projectId] ?? 0) + delta,
              ),
            }
          : ticketSummary.projects,
        assignedCount:
          memberId && updated.assigneeMemberId === memberId
            ? Math.max(0, (ticketSummary.assignedCount ?? 0) + delta)
            : ticketSummary.assignedCount,
        submittedCount:
          memberId && updated.reporterId === memberId
            ? Math.max(0, (ticketSummary.submittedCount ?? 0) + delta)
            : ticketSummary.submittedCount,
      };
    }
    mutationSync?.onArchiveTicket?.(updated, archived);
  }
  return updated;
}

export function appendTicketEvent(id: string, event: Omit<TicketActivity, "id" | "at"> & { at?: string }): Ticket | undefined {
  const existing = findMockTicket(id);
  if (!existing) return undefined;
  const nextEvent: TicketActivity = {
    id: `act-${Date.now()}-${existing.activities.length}`,
    at: event.at ?? new Date().toISOString(),
    actor: event.actor,
    action: event.action,
    detail: event.detail,
    meta: event.meta,
  };
  return updateTicket(id, { activities: [...existing.activities, nextEvent] });
}

/** Applies a server timeline snapshot without echoing mutations back to the API. */
export function replaceTicketTimeline(
  id: string,
  messages: TicketMessage[],
  activities: TicketActivity[],
): Ticket | undefined {
  const existing = findMockTicket(id);
  if (!existing) return undefined;
  const next: Ticket = { ...existing, messages, activities };
  ticketStore.set(existing.ticketNumber.toUpperCase(), next);
  return next;
}

/** Applies a streamed agent reply delta locally without a PATCH round-trip. */
export function applyTicketMessageDelta(
  ticketId: string,
  messageId: string,
  body: string,
): Ticket | undefined {
  const existing = findMockTicket(ticketId);
  if (!existing) return undefined;
  const target = existing.messages.find((message) => message.id === messageId);
  if (!target) return undefined;
  if (target.body === body) return existing;
  const messages = existing.messages.map((message) =>
    message.id === messageId ? { ...message, body } : message,
  );
  const next: Ticket = { ...existing, messages };
  ticketStore.set(existing.ticketNumber.toUpperCase(), next);
  return next;
}

export function addTicketMessage(id: string, message: Omit<TicketMessage, "id">): Ticket | undefined {
  const existing = findMockTicket(id);
  if (!existing) return undefined;
  const next: TicketMessage = {
    ...message,
    id: `msg-${Date.now()}-${existing.messages.length + Math.random().toString(36).slice(2, 5)}`,
  };
  const updated = updateTicket(id, { messages: [...existing.messages, next] });
  mutationSync?.onAddMessage?.(updated ?? existing, next);
  return updated;
}

export function updateTicketMessage(
  ticketId: string,
  messageId: string,
  patch: Partial<Omit<TicketMessage, "id" | "parentId">>,
): Ticket | undefined {
  const existing = findMockTicket(ticketId);
  if (!existing) return undefined;
  const target = existing.messages.find((message) => message.id === messageId);
  if (!target) return undefined;
  const updated = updateTicket(ticketId, {
    messages: existing.messages.map((message) =>
      message.id === messageId ? { ...message, ...patch } : message,
    ),
  });
  mutationSync?.onUpdateMessage?.(updated ?? existing, { ...target, ...patch }, patch);
  return updated;
}

export function removeTicketMessage(ticketId: string, messageId: string): Ticket | undefined {
  const existing = findMockTicket(ticketId);
  if (!existing) return undefined;
  const removed = new Set([messageId]);
  let changed = true;
  while (changed) {
    changed = false;
    for (const message of existing.messages) {
      if (message.parentId && removed.has(message.parentId) && !removed.has(message.id)) {
        removed.add(message.id);
        changed = true;
      }
    }
  }
  const target = existing.messages.find((message) => message.id === messageId);
  const updated = updateTicket(ticketId, {
    messages: existing.messages.filter((message) => !removed.has(message.id)),
  });
  if (target) mutationSync?.onRemoveMessage?.(updated ?? existing, target);
  return updated;
}

export function toggleTicketMessageReaction(
  ticketId: string,
  messageId: string,
  emoji: string,
): Ticket | undefined {
  const existing = findMockTicket(ticketId);
  if (!existing) return undefined;
  const target = existing.messages.find((message) => message.id === messageId);
  if (!target) return undefined;
  const reactions = [...(target.reactions ?? [])];
  const index = reactions.findIndex((reaction) => reaction.emoji === emoji);
  if (index === -1) {
    reactions.push({ emoji, count: 1, reacted: true });
  } else {
    const current = reactions[index]!;
    const nextCount = Math.max(0, current.count + (current.reacted ? -1 : 1));
    if (nextCount === 0) reactions.splice(index, 1);
    else reactions[index] = { ...current, count: nextCount, reacted: !current.reacted };
  }
  const nextReacted = reactions.some(
    (reaction) => reaction.emoji === emoji && reaction.reacted,
  );
  const updated = updateTicketMessage(ticketId, messageId, { reactions });
  if (updated) {
    mutationSync?.onToggleMessageReaction?.(
      updated,
      messageId,
      emoji,
      nextReacted,
    );
  }
  return updated;
}

export function listPlans(projectId?: string): ProductPlan[] {
  const plans = Array.from(planStore.values());
  return projectId ? plans.filter((plan) => plan.projectId === projectId) : plans;
}

export function findPlan(id: string | undefined | null): ProductPlan | undefined {
  if (!id) return undefined;
  return planStore.get(id);
}

export interface CreatePlanInput {
  name: string;
  projectId: string;
  planType: ProductPlan["planType"];
  startDate: string;
  endDate: string;
  objective: string;
  owner: string;
  status?: ProductPlan["status"];
}

export function createPlan(input: CreatePlanInput): ProductPlan {
  const plan: ProductPlan = {
    id: `plan-${Date.now()}-${planStore.size + 1}`,
    projectId: input.projectId,
    name: input.name.trim(),
    planType: input.planType,
    startDate: input.startDate,
    endDate: input.endDate,
    objective: input.objective.trim(),
    keyResults: [],
    status: input.status ?? "draft",
    owner: input.owner,
    items: [],
  };
  planStore.set(plan.id, plan);
  mutationSync?.onCreatePlan?.(plan);
  return plan;
}

export function updatePlan(id: string, updater: (plan: ProductPlan) => ProductPlan): ProductPlan | undefined {
  const existing = planStore.get(id);
  if (!existing) return undefined;
  const next = updater(existing);
  planStore.set(id, next);
  mutationSync?.onUpdatePlan?.(next, existing);
  return next;
}

export function addPlanItem(planId: string, ticketId: string, commitment = false): ProductPlan | undefined {
  const existing = planStore.get(planId);
  if (existing?.items.some((item) => item.ticketId === ticketId)) return existing;
  const ticket = findMockTicket(ticketId);
  const order = (existing?.items.reduce((max, item) => Math.max(max, item.priorityOrder), 0) ?? 0) + 1;
  const item: PlanItem = { planId, ticketId, priorityOrder: order, commitment, addedAt: "12/18 12:30" };
  if (ticket) {
    updateTicket(ticket.id, {
      planIds: ticket.planIds.includes(planId) ? ticket.planIds : [...ticket.planIds, planId],
    });
  }
  const next = existing ? { ...existing, items: [...existing.items, item] } : undefined;
  if (next) planStore.set(planId, next);
  if (next) mutationSync?.onUpsertPlanItem?.(planId, ticketId, item);
  return next;
}

export function removePlanItem(planId: string, ticketId: string): ProductPlan | undefined {
  const ticket = findMockTicket(ticketId);
  if (ticket) {
    updateTicket(ticket.id, { planIds: ticket.planIds.filter((id) => id !== planId) });
  }
  const next = updatePlan(planId, (plan) => ({
    ...plan,
    items: plan.items.filter((item) => item.ticketId !== ticketId),
  }));
  mutationSync?.onRemovePlanItem?.(planId, ticketId);
  return next;
}

export function updatePlanItem(
  planId: string,
  ticketId: string,
  patch: Partial<Pick<PlanItem, "commitment" | "priorityOrder" | "note">>,
): ProductPlan | undefined {
  const next = updatePlan(planId, (plan) => ({
    ...plan,
    items: plan.items.map((item) =>
      item.ticketId === ticketId ? { ...item, ...patch } : item,
    ),
  }));
  const item = next?.items.find((entry) => entry.ticketId === ticketId);
  if (item) mutationSync?.onUpsertPlanItem?.(planId, ticketId, item);
  return next;
}
export function listVersions(projectId?: string): ProjectVersion[] {
  const versions = Array.from(versionStore.values());
  return projectId ? versions.filter((version) => version.projectId === projectId) : versions;
}

export function findVersion(id: string | undefined | null): ProjectVersion | undefined {
  if (!id) return undefined;
  return versionStore.get(id);
}

export function updateVersion(id: string, updater: (version: ProjectVersion) => ProjectVersion): ProjectVersion | undefined {
  const existing = versionStore.get(id);
  if (!existing) return undefined;
  const next = updater(existing);
  versionStore.set(id, next);
  mutationSync?.onUpdateVersion?.(next, existing);
  return next;
}

export function updateVersionTickets(versionId: string, ticketIds: string[]): ProjectVersion | undefined {
  const version = updateVersion(versionId, (current) => ({ ...current, ticketIds }));
  for (const ticket of ticketStore.values()) {
    const inVersion = ticketIds.includes(ticket.id);
    if (inVersion && ticket.versionId !== versionId) {
      updateTicket(ticket.id, { versionId });
    } else if (!inVersion && ticket.versionId === versionId) {
      updateTicket(ticket.id, { versionId: undefined });
    }
  }
  mutationSync?.onReplaceVersionTickets?.(versionId, ticketIds);
  return version;
}

export function assignTicketVersion(ticketId: string, versionId: string | undefined): Ticket | undefined {
  const ticket = findMockTicket(ticketId);
  if (!ticket) return undefined;
  if (ticket.versionId && ticket.versionId !== versionId) {
    updateVersionTickets(
      ticket.versionId,
      (findVersion(ticket.versionId)?.ticketIds ?? []).filter((id) => id !== ticket.id),
    );
  }
  if (versionId) {
    updateVersionTickets(versionId, [
      ...(findVersion(versionId)?.ticketIds ?? []).filter((id) => id !== ticket.id),
      ticket.id,
    ]);
  }
  const updated = updateTicket(ticket.id, { versionId });
  mutationSync?.onAssignTicketVersion?.(updated ?? ticket, ticket.versionId, versionId);
  return updated;
}

export function listReleases(versionId?: string): Release[] {
  const releases = Array.from(releaseStore.values());
  return versionId ? releases.filter((release) => release.versionId === versionId) : releases;
}

export function addRelease(input: Omit<Release, "id" | "createdAt">): Release {
  const release: Release = {
    ...input,
    id: `rel-${input.versionId}-${releaseStore.size + 1}`,
    createdAt: "12/18 12:30",
  };
  releaseStore.set(release.id, release);
  mutationSync?.onCreateRelease?.(release);
  return release;
}

export function updateRelease(id: string, patch: Partial<Release>): Release | undefined {
  const existing = releaseStore.get(id);
  if (!existing) return undefined;
  const next = { ...existing, ...patch };
  releaseStore.set(id, next);
  mutationSync?.onUpdateRelease?.(next, existing);
  return next;
}

export function listExecutionIssues(projectId?: string): Array<{ ticket: Ticket; issue: LinkedIssue }> {
  const rows: Array<{ ticket: Ticket; issue: LinkedIssue }> = [];
  for (const requirement of requirementStore.values()) {
    const ticket = findMockTicket(requirement.ticketId);
    if (!ticket) continue;
    for (const linked of requirement.linkedIssues) {
      if (!projectId || linked.projectId === projectId) {
        rows.push({ ticket, issue: linked });
      }
    }
  }
  return rows;
}
