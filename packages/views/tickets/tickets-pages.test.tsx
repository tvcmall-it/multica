import type { ReactNode } from "react";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithI18n } from "../test/i18n";
import { NavigationProvider, type NavigationAdapter } from "../navigation";
import { TicketsWorkbenchPage } from "./tickets-workbench-page";
import { TicketsDashboardPage } from "./tickets-dashboard-page";
import { TicketsPlanningPage } from "./tickets-planning-page";
import { TicketsPermissionsPage } from "./tickets-permissions-page";
import { TicketsVersionsPage } from "./tickets-versions-page";
import { TicketDetailPage } from "./ticket-detail-page";
import { TicketsSettingsPage } from "./tickets-settings-page";
import { replaceTicketAgentSettings } from "./mock-data";
import { ticketApi } from "./api";
import { TicketActivityRow } from "./components/ticket-activity-timeline";

const auth = vi.hoisted(() => ({
  user: { id: "u-linke", name: "林可", email: "linke@example.com" } as const,
}));

vi.mock("@multica/core/auth", () => ({
  useAuthStore: (selector: (state: { user: typeof auth.user; isLoading: boolean }) => unknown) =>
    selector({ user: auth.user, isLoading: false }),
}));

vi.mock("@multica/ui/components/common/tooltip-hint", () => ({
  TooltipHint: ({ children }: { children: ReactNode }) => <>{children}</>,
}));

function makeNavigation(pathname: string, search = ""): NavigationAdapter {
  return {
    pathname,
    searchParams: new URLSearchParams(search),
    hash: "",
    push: vi.fn(),
    replace: vi.fn(),
    back: vi.fn(),
    getShareableUrl: (path: string) => `http://localhost${path}`,
  };
}

function renderPage(ui: ReactNode, pathname: string, search = "") {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return renderWithI18n(
    <QueryClientProvider client={queryClient}>
      <NavigationProvider value={makeNavigation(pathname, search)}>{ui}</NavigationProvider>
    </QueryClientProvider>,
  );
}

describe("ticket workbench pages", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("renders the issues-style ticket board", () => {
    renderPage(<TicketsWorkbenchPage />, "/tickets");
    expect(screen.getByRole("heading", { name: "All tickets" })).toBeInTheDocument();
    expect(screen.getByText("订单明细批量导出与异步下载")).toBeInTheDocument();
    expect(screen.getByText("TKT-101")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Enter Issues" })).toHaveAttribute(
      "href",
      "/issues",
    );
  });

  it("renders the ticket dashboard and pipeline", () => {
    renderPage(<TicketsDashboardPage />, "/tickets/dashboard");
    expect(screen.getAllByRole("heading", { name: "Overview" }).length).toBeGreaterThan(0);
    expect(screen.getByText("Delivery pipeline")).toBeInTheDocument();
    expect(screen.getAllByText("Pending acceptance").length).toBeGreaterThan(0);
  });

  it("renders the permissions members list", () => {
    renderPage(<TicketsPermissionsPage />, "/tickets/permissions");
    expect(screen.getAllByText("Permissions").length).toBeGreaterThan(0);
    expect(screen.getByText("陈安")).toBeInTheDocument();
    expect(screen.getByText("Owner")).toBeInTheDocument();
  });

  it("renders the role permissions matrix", () => {
    renderPage(<TicketsPermissionsPage />, "/tickets/permissions", "tab=roles");
    expect(screen.getByText("Save changes")).toBeInTheDocument();
    expect(screen.getByText("View tickets")).toBeInTheDocument();
    expect(screen.getByText("Manage role permissions")).toBeInTheDocument();
    expect(screen.getAllByText("Business lead").length).toBeGreaterThan(0);
    expect(screen.getByText("Data scope & project binding")).toBeInTheDocument();
    expect(screen.getByText("Own + team tickets")).toBeInTheDocument();
    expect(screen.getByText("Own tickets only")).toBeInTheDocument();
  });

  it("opens the Multica-style create plan dialog", () => {
    renderPage(<TicketsPlanningPage />, "/tickets/planning");
    fireEvent.click(screen.getAllByRole("button", { name: "New plan" })[0]!);
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Plan name" })).toBeInTheDocument();
    expect(screen.getAllByText("Create plan").length).toBeGreaterThan(0);
    expect(screen.getByText("Dec 1")).toBeInTheDocument();
    expect(screen.getByText("Dec 31")).toBeInTheDocument();
  });

  it("defaults plan owner to the current user and restricts owner choices by role", () => {
    renderPage(<TicketsPlanningPage />, "/tickets/planning");
    fireEvent.click(screen.getAllByRole("button", { name: "New plan" })[0]!);
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getAllByText(/Owner|负责人/).length).toBeGreaterThan(0);
    expect(within(dialog).getAllByText(/林可/).length).toBeGreaterThan(0);
    fireEvent.click(within(dialog).getByRole("button", { name: /Owner.*林可|负责人.*林可/ }));
    expect(screen.getByRole("menuitem", { name: /陈安/ })).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: /孙悦/ })).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: /李娜/ })).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: /周远/ })).toBeInTheDocument();
    expect(screen.queryByRole("menuitem", { name: /王敏/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("menuitem", { name: /刘洋/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("menuitem", { name: /吴桐/ })).not.toBeInTheDocument();
    expect(document.querySelector('svg[data-status="plan-type:monthly"]')).toBeTruthy();
    expect(document.querySelector('svg[data-status="plan:draft"]')).toBeTruthy();
  });

  it("renders product planning with committed progress", () => {
    renderPage(<TicketsPlanningPage />, "/tickets/planning");
    expect(screen.getAllByText("2026 年 12 月规划").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Committed").length).toBeGreaterThan(0);
  });

  it("renders versions with release history", () => {
    renderPage(<TicketsVersionsPage />, "/tickets/versions");
    expect(screen.getAllByText("v1.2.0").length).toBeGreaterThan(0);
    expect(screen.getByText("v1.1.0")).toBeInTheDocument();
    expect(screen.getByText("Releases")).toBeInTheDocument();
  });

  it("renders a ticket detail with linked issues and sidebar", () => {
    renderPage(<TicketDetailPage ticketId="TKT-101" />, "/tickets/TKT-101");
    expect(document.querySelector('[data-slot="resizable-handle"]')).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Pinned comments" })).toBeInTheDocument();
    expect(screen.getAllByText("Pinned")).toHaveLength(1);
    expect(screen.getAllByText("订单明细批量导出与异步下载").length).toBeGreaterThan(0);
    expect(screen.getAllByText("MUL-118").length).toBeGreaterThan(0);
    expect(screen.getByText("Tasks")).toBeInTheDocument();
    expect(screen.getAllByText("导出 API：流式生成订单明细").length).toBeGreaterThan(0);
    expect(screen.getAllByText("MUL-146").length).toBeGreaterThan(0);
    fireEvent.click(screen.getAllByRole("button", { name: "Add task" })[0]!);
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getAllByText("Select a project").length).toBeGreaterThan(0);
    expect(within(dialog).getByText(/Task of TKT-101/)).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: /工单平台/ }));
    expect(within(dialog).getAllByText("Create manually").length).toBeGreaterThan(0);
    expect(
      within(dialog).getByRole("textbox", { name: "Issue title" }),
    ).toBeInTheDocument();
    expect(within(dialog).getByText("No priority")).toBeInTheDocument();
    fireEvent.click(
      within(dialog).getByRole("button", { name: "More options" }),
    );
    fireEvent.click(screen.getByText("Choose from existing tasks"));
    expect(
      within(screen.getByRole("dialog")).getByText("MUL-130"),
    ).toBeInTheDocument();
  });

  it("folds consecutive ticket activities into an expandable summary", () => {
    renderPage(<TicketDetailPage ticketId="TKT-101" />, "/tickets/TKT-101");
    const summary = screen.getByRole("button", { name: /3 activities/ });
    expect(summary).toHaveAttribute("aria-expanded", "false");
    const group = summary.closest("[data-ticket-process-group]") as HTMLElement;
    expect(within(group).queryByText(/created issue/)).not.toBeInTheDocument();

    fireEvent.click(summary);
    expect(summary).toHaveAttribute("aria-expanded", "true");
    expect(within(group).getAllByText(/created issue/).length).toBeGreaterThan(0);
    expect(within(group).getByText("MUL-118")).toBeInTheDocument();
  });

  it("matches Issues timeline tab counts and shows comment rows in Activity", () => {
    renderPage(<TicketDetailPage ticketId="TKT-101" />, "/tickets/TKT-101");
    expect(screen.getByRole("tab", { name: /Comments\s*3/ })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: /Activity\s*11/ })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("tab", { name: /Activity/ }));
    expect(document.querySelector("[data-activity-stream]")).toBeInTheDocument();
    expect(
      screen.getByRole("button", {
        name: /commented: 好的，另外希望导出文件里带上订单渠道和下单时间字段。/,
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", {
        name: /replied: 已同步给研发，导出文件会包含渠道和下单时间字段。/,
      }),
    ).toBeInTheDocument();

    fireEvent.click(
      screen.getByRole("button", {
        name: /commented: 好的，另外希望导出文件里带上订单渠道和下单时间字段。/,
      }),
    );
    expect(screen.getByRole("tab", { name: /^All$/ })).toHaveAttribute(
      "aria-selected",
      "true",
    );
  });

  it("formats field-change activities with Issues wording", () => {
    const at = "2026-12-01T10:00:00Z";
    const { rerender } = renderWithI18n(
      <TicketActivityRow
        activity={{
          id: "a1",
          actor: "陈安",
          action: "field_changed",
          at,
          meta: { fields: ["due_date"], values: { due_date: "2026-12-28" } },
        }}
        ticketPriority="p2"
      />,
    );
    expect(screen.getByText("set due date to Dec 28")).toBeInTheDocument();

    rerender(
      <TicketActivityRow
        activity={{
          id: "a2",
          actor: "陈安",
          action: "field_changed",
          at,
          meta: { fields: ["description"] },
        }}
        ticketPriority="p2"
      />,
    );
    expect(screen.getByText("updated the description")).toBeInTheDocument();
  });

  it("shows subscriber avatars and toggles subscription like Issues", () => {
    renderPage(<TicketDetailPage ticketId="TKT-101" />, "/tickets/TKT-101");
    expect(screen.getByTitle("陈安")).toBeInTheDocument();
    expect(screen.getByTitle("林可")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Unsubscribe" }));
    expect(screen.getByRole("button", { name: "Subscribe" })).toBeInTheDocument();
    expect(screen.queryByTitle("林可")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Subscribe" }));
    expect(screen.getByRole("button", { name: "Unsubscribe" })).toBeInTheDocument();
    expect(screen.getByTitle("林可")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Manage subscribers" }));
    const popover = document.querySelector(
      '[data-slot="popover-content"]',
    ) as HTMLElement;
    expect(popover).toBeInTheDocument();
    expect(within(popover).getByRole("textbox", { name: "Search members..." })).toBeInTheDocument();
    expect(within(popover).getByRole("button", { name: /周远/ })).toBeInTheDocument();
    expect(screen.queryByTitle("周远")).not.toBeInTheDocument();
    fireEvent.click(within(popover).getByRole("button", { name: /周远/ }));
    expect(screen.getByTitle("周远")).toBeInTheDocument();
    fireEvent.click(within(popover).getByRole("button", { name: /周远/ }));
    expect(screen.queryByTitle("周远")).not.toBeInTheDocument();
  });

  it("switches between manual and agent Issue creation modes", () => {
    renderPage(<TicketDetailPage ticketId="TKT-101" />, "/tickets/TKT-101");
    fireEvent.click(screen.getAllByRole("button", { name: "Add task" })[0]!);
    const dialog = screen.getByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: /工单平台/ }));
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Switch to Agent" }),
    );
    expect(
      within(dialog).getAllByText("Create with agent").length,
    ).toBeGreaterThan(0);
    expect(within(dialog).getByText("Created by")).toBeInTheDocument();
    expect(
      within(dialog).getByRole("textbox", { name: /Tell the agent what to do/ }),
    ).toBeInTheDocument();
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Switch to Manual" }),
    );
    expect(
      within(dialog).getAllByText("Create manually").length,
    ).toBeGreaterThan(0);
  });

  it("offers creating an online fix ticket from a launched ticket", () => {
    renderPage(<TicketDetailPage ticketId="TKT-103" />, "/tickets/TKT-103");
    fireEvent.click(screen.getByRole("button", { name: "Create online fix ticket" }));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText(/Related ticket · TKT-103/)).toBeInTheDocument();
    expect(within(dialog).getAllByText(/Online fix/).length).toBeGreaterThan(0);
  });

  it("unpins a pinned ticket comment from its comment menu", () => {
    renderPage(<TicketDetailPage ticketId="TKT-101" />, "/tickets/TKT-101");
    expect(screen.getByRole("region", { name: "Pinned comments" })).toBeInTheDocument();
    const moreButtons = screen.getAllByRole("button", { name: "More" });
    fireEvent.click(moreButtons[1]!);
    fireEvent.click(screen.getByText("Unpin"));
    expect(
      screen.queryByRole("region", { name: "Pinned comments" }),
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getAllByRole("button", { name: "More" })[1]!);
    fireEvent.click(screen.getByText("Pin"));
    expect(screen.getByRole("region", { name: "Pinned comments" })).toBeInTheDocument();
  });

  it("exposes Multica-style comment actions on ticket comments", () => {
    renderPage(<TicketDetailPage ticketId="TKT-101" />, "/tickets/TKT-101");
    const moreButtons = screen.getAllByRole("button", { name: "More" });
    expect(moreButtons.length).toBeGreaterThan(1);
    fireEvent.click(moreButtons[1]!);
    expect(screen.getByText("Reply")).toBeInTheDocument();
    expect(screen.getByText("Add reaction")).toBeInTheDocument();
    expect(screen.getByText("Edit")).toBeInTheDocument();
    expect(screen.getByText("Unpin")).toBeInTheDocument();
    expect(screen.getByText("Create task from comment")).toBeInTheDocument();
    expect(screen.getByText("Copy link")).toBeInTheDocument();
    expect(screen.getByText("Delete")).toBeInTheDocument();
  });

  it("shows the ticket actions menu in the detail header", () => {
    renderPage(<TicketDetailPage ticketId="TKT-101" />, "/tickets/TKT-101");
    const moreButtons = screen.getAllByRole("button", { name: "More" });
    fireEvent.click(moreButtons[0]!);
    expect(screen.getByText("Rename ticket")).toBeInTheDocument();
    expect(screen.getByText("Open in new tab")).toBeInTheDocument();
    expect(screen.getByText("Pin to sidebar")).toBeInTheDocument();
    expect(screen.getByText("Locate in sidebar")).toBeInTheDocument();
    expect(screen.getByText("Copy link")).toBeInTheDocument();
    expect(screen.getByText("Copy title as link")).toBeInTheDocument();
    expect(screen.getByText("Copy ticket number")).toBeInTheDocument();
    expect(screen.getByText("Relations")).toBeInTheDocument();
  });

  it("moves the review status into the sidebar and customizes sidebar sections", () => {
    window.localStorage.clear();
    renderPage(<TicketDetailPage ticketId="TKT-106" />, "/tickets/TKT-106");
    expect(
      screen.getAllByText("This ticket is waiting for ITBP acceptance").length,
    ).toBeGreaterThan(0);
    expect(screen.queryByText("Acceptance criteria")).not.toBeInTheDocument();
    expect(screen.queryByText("Tasks")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Add task" }),
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Customize sidebar" }));
    expect(screen.getByText("Sidebar")).toBeInTheDocument();
    expect(screen.getByText("Always shown")).toBeInTheDocument();
    const reporterSwitch = screen.getByRole("switch", { name: "Reporter" });
    expect(reporterSwitch).toBeChecked();
    fireEvent.click(reporterSwitch);
    expect(screen.getByText("1 sections hidden")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Reset" }));
    expect(screen.getByRole("switch", { name: "Reporter" })).toBeChecked();
    window.localStorage.clear();
  });

  it("filters the ticket board by project from the URL", () => {
    renderPage(<TicketsWorkbenchPage />, "/tickets", "project=proj-web");
    expect(screen.getByText("官网价格页增加套餐对比表")).toBeInTheDocument();
    expect(screen.queryByText("订单明细批量导出与异步下载")).not.toBeInTheDocument();
  });

  it("opens the Multica-style display settings and switches to table view", () => {
    renderPage(<TicketsWorkbenchPage />, "/tickets");
    fireEvent.click(screen.getByRole("button", { name: "Display" }));
    expect(screen.getAllByText("Board").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Table").length).toBeGreaterThan(0);
    expect(screen.getByText("Card properties")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Table" }));
    expect(screen.getByRole("table")).toBeInTheDocument();
  });

  it("uses the unified member picker for ticket assignee with role filtering", () => {
    renderPage(<TicketsWorkbenchPage />, "/tickets");
    fireEvent.click(screen.getByRole("button", { name: "New ticket" }));
    const dialog = screen.getByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: /Assignee.*Unassigned/ }));
    expect(screen.getByRole("menuitem", { name: /Unassigned/ })).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: /陈安/ })).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: /孙悦/ })).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: /周远/ })).toBeInTheDocument();
    expect(screen.queryByRole("menuitem", { name: /王敏/ })).not.toBeInTheDocument();
  });

  it("opens the create dialog in manual mode without a switch-to-agent button", () => {
    renderPage(<TicketsWorkbenchPage />, "/tickets");
    fireEvent.click(screen.getByRole("button", { name: "New ticket" }));
    const dialog = screen.getByRole("dialog");
    expect(dialog).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Ticket title" })).toBeInTheDocument();
    expect(within(dialog).queryByText("No project")).not.toBeInTheDocument();
    expect(within(dialog).queryByText("Project")).not.toBeInTheDocument();
    expect(within(dialog).queryByText("Version")).not.toBeInTheDocument();
    expect(
      within(dialog).queryByRole("button", { name: /Switch to agent/ }),
    ).not.toBeInTheDocument();
    expect(
      within(dialog).getByRole("button", { name: /Create ticket/ }),
    ).toBeInTheDocument();
  });
});

describe("ticket create dialog", () => {
  it("offers configured agents in the create-ticket assignee picker", () => {
    replaceTicketAgentSettings({
      workspaceId: "ws-1",
      workspaceName: "tvc_v0",
      allowlist: ["agent-1"],
      actorUserId: "user-1",
      canManage: true,
      workspaces: [{ id: "ws-1", name: "tvc_v0", slug: "tvc-v0" }],
      members: [],
      agents: [{ id: "agent-1", name: "需求澄清专家" }],
    });
    try {
      renderPage(<TicketsWorkbenchPage />, "/tickets");
      fireEvent.click(screen.getByRole("button", { name: "New ticket" }));
      const dialog = screen.getByRole("dialog");
      fireEvent.click(within(dialog).getByRole("button", { name: /Assignee.*Unassigned/ }));
      expect(screen.getByRole("menuitem", { name: /需求澄清专家/ })).toBeInTheDocument();
      fireEvent.click(screen.getByRole("menuitem", { name: /需求澄清专家/ }));
      expect(
        within(dialog).getByRole("button", { name: /Assignee.*需求澄清专家/ }),
      ).toBeInTheDocument();
    } finally {
      replaceTicketAgentSettings({
        workspaceId: "",
        allowlist: [],
        actorUserId: "",
        canManage: false,
        workspaces: [],
        members: [],
        agents: [],
      });
    }
  });

  it("defaults to the business source and offers other sources", () => {
    renderPage(<TicketsWorkbenchPage />, "/tickets");
    fireEvent.click(screen.getByRole("button", { name: "New ticket" }));
    const dialog = screen.getByRole("dialog");
    expect(
      within(dialog).getByRole("button", { name: /Source.*Business/ }),
    ).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: /Source.*Business/ }));
    expect(screen.getByRole("menuitem", { name: /^Product$/ })).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: /^Developer$/ })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("menuitem", { name: /^Product$/ }));
    expect(
      within(dialog).getByRole("button", { name: /Source.*Product/ }),
    ).toBeInTheDocument();
  });

  it("couples available ticket types to the selected source", () => {
    renderPage(<TicketsWorkbenchPage />, "/tickets");
    fireEvent.click(screen.getByRole("button", { name: "New ticket" }));
    const dialog = screen.getByRole("dialog");

    expect(within(dialog).getByRole("button", { name: /Type.*Feature/ })).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: /Type/ }));
    expect(screen.getByRole("menuitem", { name: /^Feature$/ })).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: /^Bug$/ })).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: /^Improvement$/ })).toBeInTheDocument();
    expect(screen.queryByRole("menuitem", { name: /^Tech debt$/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("menuitem", { name: /^Research$/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("menuitem", { name: /^Task$/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("menuitem", { name: /^Improvement$/ }));

    // Compatible type survives a source change; incompatible type resets to the
    // new source's default.
    fireEvent.click(within(dialog).getByRole("button", { name: /Source.*Business/ }));
    fireEvent.click(screen.getByRole("menuitem", { name: /^Product$/ }));
    expect(within(dialog).getByRole("button", { name: /Type.*Improvement/ })).toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole("button", { name: /Source.*Product/ }));
    fireEvent.click(screen.getByRole("menuitem", { name: /^Developer$/ }));
    expect(within(dialog).getByRole("button", { name: /Type.*Tech debt/ })).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: /Type/ }));
    expect(screen.getByRole("menuitem", { name: /^Tech debt$/ })).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: /^Bug$/ })).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: /^Research$/ })).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: /^Task$/ })).toBeInTheDocument();
    expect(screen.queryByRole("menuitem", { name: /^Feature$/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("menuitem", { name: /^Improvement$/ })).not.toBeInTheDocument();
  });

  it("removes the expected outcome field and inserts a description template when expanded", async () => {
    renderPage(<TicketsWorkbenchPage />, "/tickets");
    fireEvent.click(screen.getByRole("button", { name: "New ticket" }));
    expect(
      screen.queryByRole("textbox", { name: "Expected outcome" }),
    ).not.toBeInTheDocument();
    const description = screen.getByRole("textbox", { name: "Description" });
    expect(description.textContent).not.toContain("Background & pain points");

    fireEvent.click(screen.getByRole("button", { name: "Expand" }));
    expect(
      screen.queryByRole("textbox", { name: "Expected outcome" }),
    ).not.toBeInTheDocument();
    expect(screen.queryByText("Expected outcome")).not.toBeInTheDocument();
    await waitFor(() => {
      const text = screen.getByRole("textbox", { name: "Description" }).textContent ?? "";
      expect(text).toContain("Background & pain points");
      expect(text).toContain("Expected outcome");
      expect(text).not.toContain("Acceptance criteria");
      expect(text).not.toContain("What is the current process");
    });
  });
});


describe("ticket discussion thread", () => {
  it("loads discussion messages and can invite an agent", async () => {
    const getSpy = vi.spyOn(ticketApi, "getDiscussion").mockResolvedValue({
      items: [
        {
          id: "dm-1",
          ticket_id: "TKT-101",
          author_type: "member",
          author_name: "林可",
          body: "这里有个疑问",
          status: "complete",
          created_at: "2026-12-23T10:00:00Z",
          updated_at: "2026-12-23T10:00:00Z",
        },
      ],
      agents: [{ id: "agent-1", name: "需求澄清专家" }],
      configured: true,
    });
    const postSpy = vi.spyOn(ticketApi, "postDiscussionMessage").mockResolvedValue({
      items: [
        {
          id: "dm-1",
          ticket_id: "TKT-101",
          author_type: "member",
          author_name: "林可",
          body: "这里有个疑问",
          status: "complete",
          created_at: "2026-12-23T10:00:00Z",
          updated_at: "2026-12-23T10:00:00Z",
        },
        {
          id: "dm-2",
          ticket_id: "TKT-101",
          author_type: "member",
          author_name: "林可",
          body: "帮我澄清",
          status: "complete",
          created_at: "2026-12-23T10:01:00Z",
          updated_at: "2026-12-23T10:01:00Z",
        },
        {
          id: "dm-3",
          ticket_id: "TKT-101",
          author_type: "agent",
          author_agent_id: "agent-1",
          author_name: "需求澄清专家",
          body: "",
          status: "pending",
          created_at: "2026-12-23T10:01:00Z",
          updated_at: "2026-12-23T10:01:00Z",
        },
      ],
      agents: [{ id: "agent-1", name: "需求澄清专家" }],
      configured: true,
    });
    try {
      renderPage(<TicketDetailPage ticketId="TKT-101" />, "/tickets/TKT-101");
      await waitFor(() => {
        expect(screen.getByText("这里有个疑问")).toBeInTheDocument();
      });
      fireEvent.change(
        screen.getByRole("combobox", { name: "Invite agent" }),
        { target: { value: "agent-1" } },
      );
      fireEvent.change(
        screen.getByRole("textbox", { name: "Write a discussion message..." }),
        { target: { value: "帮我澄清" } },
      );
      fireEvent.click(screen.getByRole("button", { name: "Send" }));
      await waitFor(() => {
        expect(postSpy).toHaveBeenCalledWith("TKT-101", {
          body: "帮我澄清",
          agent_id: "agent-1",
        });
      });
      expect(screen.getByText("Thinking...")).toBeInTheDocument();
    } finally {
      getSpy.mockRestore();
      postSpy.mockRestore();
    }
  });
});

describe("ticket settings page", () => {
  it("loads agent workspace settings and saves the allowlist", async () => {
    const dto = {
      workspace_id: "ws-1",
      workspace_name: "tvc_v0",
      allowlist: ["agent-1", "agent-2"],
      actor_user_id: "user-1",
      actor_name: "Alfred",
      actor_email: "alfred@example.com",
      can_manage: true,
      workspaces: [{ id: "ws-1", name: "tvc_v0", slug: "tvc-v0" }],
      members: [{ user_id: "user-1", name: "Alfred", email: "alfred@example.com" }],
      agents: [
        { id: "agent-1", name: "需求澄清专家", description: "需求澄清" },
        { id: "agent-2", name: "业务咖", description: "业务分析" },
      ],
    };
    replaceTicketAgentSettings({
      workspaceId: "ws-1",
      workspaceName: "tvc_v0",
      allowlist: ["agent-1"],
      actorUserId: "user-1",
      actorName: "Alfred",
      actorEmail: "alfred@example.com",
      canManage: true,
      workspaces: dto.workspaces,
      members: [
        { userId: "user-1", name: "Alfred", email: "alfred@example.com" },
      ],
      agents: [
        { id: "agent-1", name: "需求澄清专家", description: "需求澄清" },
        { id: "agent-2", name: "业务咖", description: "业务分析" },
      ],
    });
    const updateSpy = vi
      .spyOn(ticketApi, "updateAgentSettings")
      .mockResolvedValue(dto);
    try {
      renderPage(<TicketsSettingsPage />, "/tickets/settings");
      expect(
        screen.getAllByText("Ticket agent settings").length,
      ).toBeGreaterThan(0);
      expect(screen.getByText("需求澄清专家")).toBeInTheDocument();
      const save = screen.getByRole("button", { name: "Save" });
      expect(save).toBeDisabled();
      fireEvent.click(screen.getByText("业务咖"));
      expect(save).toBeEnabled();
      fireEvent.click(save);
      await waitFor(() => {
        expect(updateSpy).toHaveBeenCalledWith({
          workspace_id: "ws-1",
          allowlist: ["agent-1", "agent-2"],
          actor_user_id: "user-1",
        });
      });
    } finally {
      updateSpy.mockRestore();
    }
  });
});
