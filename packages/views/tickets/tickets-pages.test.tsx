import type { ReactNode } from "react";
import { addDaysDateOnly, formatDateOnly } from "@multica/core/issues/date";
import { LocaleAdapterProvider } from "@multica/core/i18n/react";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithI18n } from "../test/i18n";
import { NavigationProvider, type NavigationAdapter } from "../navigation";
import { TicketsWorkbenchPage } from "./tickets-workbench-page";
import { TicketSurveyPage } from "./ticket-survey-page";
import { ApiClient, setApiInstance } from "@multica/core/api";
import { resetSurveyInboxCache } from "./survey-inbox";
import { TicketsTasksPage } from "./tickets-tasks-page";
import { TicketsSurveysPage } from "./tickets-surveys-page";
import { TicketsDashboardPage } from "./tickets-dashboard-page";
import { TicketsPlanningPage } from "./tickets-planning-page";
import { TicketsPermissionsPage } from "./tickets-permissions-page";
import { TicketsVersionsPage } from "./tickets-versions-page";
import { TicketDetailPage } from "./ticket-detail-page";
import { CreateTicketDialog } from "./components/create-ticket-dialog";
import { TicketsSettingsPage } from "./tickets-settings-page";
import { replaceTicketAgentSettings, updateTicket } from "./mock-data";
import { ticketApi } from "./api";
import {
  findMemberByEmail,
  setCurrentTicketMemberId,
  updateMemberProjects,
} from "./permissions-data";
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

function pageTree(ui: ReactNode, navigation: NavigationAdapter, queryClient: QueryClient) {
  return (
    <QueryClientProvider client={queryClient}>
      <LocaleAdapterProvider
        adapter={{
          getUserChoice: () => null,
          getSystemPreferences: () => [],
          persist: () => {},
        }}
      >
        <NavigationProvider value={navigation}>{ui}</NavigationProvider>
      </LocaleAdapterProvider>
    </QueryClientProvider>
  );
}

function renderPage(
  ui: ReactNode,
  pathname: string,
  search = "",
  navigation = makeNavigation(pathname, search),
) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return renderWithI18n(pageTree(ui, navigation, queryClient));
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
    const enterIssues = screen.getByRole("link", { name: "Enter Issues" });
    expect(enterIssues).toHaveAttribute("href", "/issues");
    expect(enterIssues).toHaveAttribute("target", "_blank");
    expect(enterIssues).toHaveAttribute("rel", "noopener noreferrer");
  });

  it("moves the inbox above views and lists survey messages in the sidebar", async () => {
    resetSurveyInboxCache();
    const surveys = [
      {
        id: "followup-1",
        token: "token-1",
        title: "Boost 需求满意度问卷",
        ticket_id: "ticket-1",
        ticket_number: "TKT-414",
        ticket_title: "测试工单",
        created_at: new Date(Date.now() - 2 * 86_400_000).toISOString(),
        completed: false,
      },
      {
        id: "followup-completed",
        token: "token-completed",
        title: "已完成的历史问卷",
        ticket_id: "ticket-2",
        ticket_number: "TKT-415",
        ticket_title: "历史工单",
        created_at: new Date(Date.now() - 3 * 86_400_000).toISOString(),
        completed: true,
      },
    ];
    setApiInstance(new ApiClient(""));
    const requestSpy = vi
      .spyOn(ApiClient.prototype, "request")
      .mockImplementation(async (path: string) => {
        if (path === "/api/tickets/v1/surveys") return { items: surveys };
        return [] as unknown;
      });
    try {
      renderPage(<TicketsWorkbenchPage />, "/tickets");
      const row = await screen.findByRole("link", {
        name: /Boost 需求满意度问卷/,
      });
      expect(row).toHaveAttribute("href", "/tickets/surveys/token-1");
      expect(screen.queryByText("已完成的历史问卷")).not.toBeInTheDocument();
      expect(screen.getByRole("link", { name: "Survey info" })).toHaveAttribute(
        "href",
        "/tickets/surveys",
      );
      const sections = Array.from(
        document.querySelectorAll('[data-mc="panel-section"]'),
      );
      const labels = sections.map((section) =>
        section.querySelector("h3")?.textContent?.trim(),
      );
      expect(labels.indexOf("Inbox")).toBeGreaterThanOrEqual(0);
      expect(labels.indexOf("Inbox")).toBeLessThan(labels.indexOf("Views"));
      const inboxSection = sections[labels.indexOf("Inbox")] as HTMLElement;
      expect(
        within(inboxSection).getByText("Boost 需求满意度问卷"),
      ).toBeInTheDocument();
      expect(
        within(inboxSection).queryByRole("link", { name: "Inbox" }),
      ).not.toBeInTheDocument();
      expect(
        within(inboxSection).getByText("Inbox").closest("a"),
      ).toBeNull();
    } finally {
      requestSpy.mockRestore();
      resetSurveyInboxCache();
    }
  });

  it("lists survey records and answers on the survey info page", async () => {
    resetSurveyInboxCache();
    setApiInstance(new ApiClient(""));
    const requestSpy = vi
      .spyOn(ApiClient.prototype, "request")
      .mockImplementation(async (path: string) => {
        if (path === "/api/tickets/v1/survey-records/followup-2/archive") {
          return { status: "archived" };
        }
        if (path === "/api/tickets/v1/survey-records") {
          return {
            items: [
              {
                id: "followup-1",
                ticket_id: "ticket-1",
                ticket_number: "TKT-791",
                ticket_title: "IC 项目图片查重",
                owner_name: "杨驹",
                submitter_name: "宋琛琛",
                status: "collected",
                created_at: "2026-12-28T11:11:31Z",
                completed: true,
                q04_resolution: "resolved",
                q05_value: "above",
                q06_value_detail: "节省了大量时间",
                q07_experience: 5,
                q08_optimization: "yes",
                q09_suggestion: "增加导出",
              },
              {
                id: "followup-2",
                ticket_id: "ticket-2",
                ticket_number: "TKT-710",
                ticket_title: "用户管理 404 修复",
                owner_name: "",
                submitter_name: "占飞",
                status: "collecting",
                created_at: "2026-12-28T10:00:00Z",
                completed: false,
                q04_resolution: "",
                q05_value: "",
                q06_value_detail: "",
                q07_experience: 0,
                q08_optimization: "",
                q09_suggestion: "",
              },
            ],
          };
        }
        if (path === "/api/tickets/v1/surveys") return { items: [] };
        return [] as unknown;
      });
    try {
      renderPage(<TicketsSurveysPage />, "/tickets/surveys");
      expect(
        await screen.findByRole("heading", { name: "Survey info" }),
      ).toBeInTheDocument();
      expect(await screen.findByText("TKT-791")).toBeInTheDocument();
      expect(screen.getByText("IC 项目图片查重")).toBeInTheDocument();
      expect(screen.getByText("杨驹")).toBeInTheDocument();
      expect(screen.getByText("Submitter")).toBeInTheDocument();
      expect(screen.getByText("宋琛琛")).toBeInTheDocument();
      expect(screen.getByText("占飞")).toBeInTheDocument();
      expect(screen.queryByText("Survey ID")).not.toBeInTheDocument();
      expect(screen.getByText("Fully resolved")).toBeInTheDocument();
      expect(screen.getByText("Above expectations")).toBeInTheDocument();
      expect(screen.getByText("节省了…")).toBeInTheDocument();
      expect(screen.getByTitle("节省了大量时间")).toBeInTheDocument();
      expect(screen.getByText("5 / 5")).toBeInTheDocument();
      expect(screen.getByText("增加导…")).toBeInTheDocument();
      expect(screen.getByTitle("增加导出")).toBeInTheDocument();
      expect(screen.getByText("TKT-710")).toBeInTheDocument();
      const collectingRow = screen.getByText("TKT-710").closest("tr") as HTMLElement;
      expect(within(collectingRow).getByText("Collecting")).toBeInTheDocument();
      expect(
        within(collectingRow).queryByText("Not answered"),
      ).not.toBeInTheDocument();

      const collectedRow = screen.getByText("TKT-791").closest("tr") as HTMLElement;
      fireEvent.click(within(collectedRow).getByRole("button", { name: "View" }));
      const detailDialog = await screen.findByRole("dialog");
      expect(within(detailDialog).getByText("Survey details")).toBeInTheDocument();
      expect(within(detailDialog).getByText("宋琛琛")).toBeInTheDocument();
      expect(within(detailDialog).getByText("杨驹")).toBeInTheDocument();
      expect(within(detailDialog).getByText("Fully resolved")).toBeInTheDocument();
      expect(within(detailDialog).getByText("Above expectations")).toBeInTheDocument();
      expect(within(detailDialog).getByText("节省了大量时间")).toBeInTheDocument();
      expect(within(detailDialog).getByText("增加导出")).toBeInTheDocument();
      fireEvent.click(
        within(detailDialog).getAllByRole("button", { name: "Close" })[0]!,
      );
      await waitFor(() => {
        expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      });

      fireEvent.click(screen.getByRole("button", { name: "Filter" }));
      expect(
        await screen.findByRole("textbox", {
          name: "Filter by field or value...",
        }),
      ).toBeInTheDocument();
      fireEvent.click(
        await screen.findByRole("menuitem", { name: /^Survey status/ }),
      );
      expect(
        await screen.findByRole("menuitemcheckbox", { name: /Collecting/ }),
      ).toBeInTheDocument();
      expect(
        screen.getByRole("menuitemcheckbox", { name: /Collected/ }),
      ).toBeInTheDocument();
      expect(
        screen.getByRole("menuitemcheckbox", { name: /Archived/ }),
      ).toBeInTheDocument();
      fireEvent.click(screen.getByRole("menuitemcheckbox", { name: /Collecting/ }));
      expect(screen.getByText("TKT-710")).toBeInTheDocument();
      expect(screen.queryByText("TKT-791")).not.toBeInTheDocument();
      fireEvent.click(
        screen.getByRole("button", { name: "Remove Survey status filter" }),
      );
      expect(screen.getByText("TKT-791")).toBeInTheDocument();

      const pendingRow = screen.getByText("TKT-710").closest("tr") as HTMLElement;
      fireEvent.click(within(pendingRow).getByRole("button", { name: "Archive" }));
      await waitFor(() => {
        const archivedRow = screen.getByText("TKT-710").closest("tr") as HTMLElement;
        expect(within(archivedRow).getByText("Archived")).toBeInTheDocument();
      });
    } finally {
      requestSpy.mockRestore();
      resetSurveyInboxCache();
    }
  });

  it("paginates survey info records", async () => {
    resetSurveyInboxCache();
    setApiInstance(new ApiClient(""));
    const items = Array.from({ length: 25 }, (_, index) => ({
      id: `followup-${index + 1}`,
      ticket_id: `ticket-${index + 1}`,
      ticket_number: `TKT-${700 + index}`,
      ticket_title: `需求 ${index + 1}`,
      owner_name: "杨驹",
      submitter_name: "宋琛琛",
      status: "collected",
      created_at: "2026-12-28T10:00:00Z",
      completed: true,
      q04_resolution: "resolved",
      q05_value: "expected",
      q06_value_detail: "",
      q07_experience: 4,
      q08_optimization: "no",
      q09_suggestion: "",
    }));
    const requestSpy = vi
      .spyOn(ApiClient.prototype, "request")
      .mockImplementation(async (path: string) => {
        if (path === "/api/tickets/v1/survey-records") return { items };
        if (path === "/api/tickets/v1/surveys") return { items: [] };
        return [] as unknown;
      });
    try {
      renderPage(<TicketsSurveysPage />, "/tickets/surveys");
      expect(await screen.findByText("TKT-700")).toBeInTheDocument();
      expect(screen.getByText("TKT-719")).toBeInTheDocument();
      expect(screen.queryByText("TKT-720")).not.toBeInTheDocument();
      expect(screen.getByText("25 surveys")).toBeInTheDocument();
      expect(screen.getByText("Page 1 of 2")).toBeInTheDocument();
      expect(
        screen.queryByRole("combobox", { name: "Per page" }),
      ).not.toBeInTheDocument();

      fireEvent.click(screen.getByRole("button", { name: "Next page" }));
      expect(screen.getByText("TKT-720")).toBeInTheDocument();
      expect(screen.queryByText("TKT-700")).not.toBeInTheDocument();
      expect(screen.getByText("Page 2 of 2")).toBeInTheDocument();

      fireEvent.click(screen.getByRole("button", { name: "Previous page" }));
      expect(screen.getByText("TKT-700")).toBeInTheDocument();
      expect(screen.getByText("Page 1 of 2")).toBeInTheDocument();
    } finally {
      requestSpy.mockRestore();
      resetSurveyInboxCache();
    }
  });

  it("renders a survey inside the ticket workbench", async () => {
    resetSurveyInboxCache();
    setApiInstance(new ApiClient(""));
    const requestSpy = vi
      .spyOn(ApiClient.prototype, "request")
      .mockImplementation(async (path: string) => {
        if (path === "/api/tickets/v1/surveys") {
          return {
            items: [
              {
                id: "followup-1",
                token: "token-1",
                title: "上线回访问卷",
                ticket_id: "ticket-1",
                ticket_number: "TKT-414",
                ticket_title: "测试工单",
                created_at: "2026-12-28T10:00:00Z",
                completed: false,
              },
            ],
          };
        }
        return [] as unknown;
      });
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({
          followup_id: "followup-1",
          ticket_id: "ticket-1",
          ticket_number: "TKT-414",
          ticket_title: "测试工单",
          tbp_name: "",
          template_version: "v1",
          expires_at: "2027-01-27T00:00:00Z",
          status: "pending",
          completed_at: null,
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );
    try {
      renderPage(
        <TicketSurveyPage token="token-1" />,
        "/tickets/surveys/token-1",
      );
      expect(
        await screen.findByRole("heading", { name: "需求满意度填写表单" }),
      ).toBeInTheDocument();
      expect(screen.getByText("TKT-414")).toBeInTheDocument();
      const row = await screen.findByRole("link", { name: /上线回访问卷/ });
      expect(row).toHaveAttribute("href", "/tickets/surveys/token-1");
      expect(row).toHaveAttribute("aria-current", "page");
    } finally {
      fetchSpy.mockRestore();
      requestSpy.mockRestore();
      resetSurveyInboxCache();
    }
  });

  it("uses the cached view before the remote preference resolves", () => {
    const key = "tickets.view.u-linke.tickets:all";
    window.localStorage.setItem(key, JSON.stringify({ viewMode: "board" }));
    try {
      renderPage(<TicketsWorkbenchPage />, "/tickets");
      expect(document.querySelector("[data-board-scroller]")).toBeInTheDocument();
    } finally {
      window.localStorage.removeItem(key);
    }
  });

  it("applies the target scope's cached view immediately when switching scopes", () => {
    const allKey = "tickets.view.u-linke.tickets:all";
    const mineKey = "tickets.view.u-linke.tickets:mine";
    window.localStorage.setItem(allKey, JSON.stringify({ viewMode: "board" }));
    window.localStorage.setItem(mineKey, JSON.stringify({ viewMode: "list" }));
    setApiInstance(new ApiClient(""));
    const requestSpy = vi
      .spyOn(ApiClient.prototype, "request")
      .mockImplementation(() => new Promise(() => {}));
    try {
      const queryClient = new QueryClient({
        defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
      });
      const { rerender } = renderWithI18n(
        pageTree(
          <TicketsWorkbenchPage />,
          makeNavigation("/tickets", "scope=mine"),
          queryClient,
        ),
      );
      expect(document.querySelector('[data-mc="issue-group-header"]')).toBeInTheDocument();
      expect(document.querySelector("[data-board-scroller]")).toBeNull();
      rerender(
        pageTree(<TicketsWorkbenchPage />, makeNavigation("/tickets"), queryClient),
      );
      expect(document.querySelector("[data-board-scroller]")).toBeInTheDocument();
    } finally {
      requestSpy.mockRestore();
      window.localStorage.removeItem(allKey);
      window.localStorage.removeItem(mineKey);
    }
  });

  it("opens the create dialog from the rail shortcut without navigating", async () => {
    renderPage(<TicketsWorkbenchPage />, "/tickets");
    const rail = document.querySelector('[data-mc="app-rail"]') as HTMLElement;
    const submit = within(rail).getByRole("button", { name: "Submit a ticket" });
    expect(submit).toBeInTheDocument();
    fireEvent.click(submit);
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(screen.getByRole("dialog")).toHaveAttribute("data-expanded", "true");
    expect(
      screen.getByRole("textbox", { name: "Describe the ticket in one sentence" }),
    ).toBeInTheDocument();
    await waitFor(() => {
      const description =
        screen.getByRole("textbox", { name: "Description" }).textContent ?? "";
      expect(description).toContain("Business background & problem to solve");
      expect(description).toContain("Expected value");
    });
  });

  it("opens the Issues-style ticket search palette from the rail", async () => {
    const navigation = makeNavigation("/tickets");
    renderPage(<TicketsWorkbenchPage />, "/tickets", "", navigation);
    const rail = document.querySelector('[data-mc="app-rail"]') as HTMLElement;
    fireEvent.click(within(rail).getByRole("button", { name: "Search tickets" }));

    const dialog = await screen.findByRole("dialog");
    const input = within(dialog).getByPlaceholderText(
      "Search tickets, or type a command...",
    );
    expect(input).toBeInTheDocument();
    expect(dialog).toHaveTextContent("Recent");
    expect(dialog).toHaveTextContent("TKT-");

    const user = userEvent.setup();
    await user.type(input, "TKT-101");
    const item = await within(dialog).findByRole("option", { name: /TKT-101/ });
    expect(item).toBeInTheDocument();
    await user.keyboard("{Enter}");
    await waitFor(() => {
      expect(navigation.push).toHaveBeenCalledWith("/tickets/TKT-101");
    });
  });

  it("supports command prefix and restricted search actions", async () => {
    setCurrentTicketMemberId("u-wutong");
    try {
      const navigation = makeNavigation("/tickets", "scope=submitted");
      renderPage(<TicketsWorkbenchPage />, "/tickets", "scope=submitted", navigation);
      const rail = document.querySelector('[data-mc="app-rail"]') as HTMLElement;
      fireEvent.click(within(rail).getByRole("button", { name: "Search tickets" }));
      const dialog = await screen.findByRole("dialog");
      const input = within(dialog).getByPlaceholderText(
        "Search tickets, or type a command...",
      );
      const user = userEvent.setup();
      await user.type(input, ">");
      // Viewers lack submit_ticket: no create command and no rail shortcut.
      expect(within(dialog).queryByText("New ticket")).not.toBeInTheDocument();
      expect(within(dialog).getByText("Submitted by me")).toBeInTheDocument();
      expect(within(dialog).queryByText("All tickets")).not.toBeInTheDocument();
      expect(
        within(rail).queryByRole("button", { name: "Submit a ticket" }),
      ).not.toBeInTheDocument();
    } finally {
      setCurrentTicketMemberId(null);
    }
  });

  it("lets business role members submit tickets from the restricted view", () => {
    setCurrentTicketMemberId("u-liuyang");
    try {
      renderPage(<TicketsWorkbenchPage />, "/tickets", "scope=submitted");
      const rail = document.querySelector('[data-mc="app-rail"]') as HTMLElement;
      const submit = within(rail).getByRole("button", { name: "Submit a ticket" });
      fireEvent.click(submit);
      expect(screen.getByRole("dialog")).toBeInTheDocument();
    } finally {
      setCurrentTicketMemberId(null);
    }
  });

  it("shows the shared account menu from the ticket rail", () => {
    renderPage(<TicketsWorkbenchPage />, "/tickets");
    const rail = document.querySelector('[data-mc="app-rail"]') as HTMLElement;
    fireEvent.click(within(rail).getByRole("button", { name: "Account" }));
    expect(screen.getByRole("menuitem", { name: "Sign out" })).toBeInTheDocument();
    expect(screen.queryByRole("menuitem", { name: "Profile" })).not.toBeInTheDocument();
    expect(screen.queryByRole("menuitem", { name: "Theme" })).not.toBeInTheDocument();
    expect(screen.queryByRole("menuitem", { name: "Documentation" })).not.toBeInTheDocument();
  });

  it("adds Issues-style task shortcuts above Projects in the sidebar", async () => {
    renderPage(<TicketsWorkbenchPage />, "/tickets");
    const sidebar = document.querySelector('[data-mc="sidebar"]') as HTMLElement;
    expect(sidebar).toBeInTheDocument();
    const tasksHeading = await within(sidebar).findByRole("heading", { name: "Tasks" });
    const projectsHeading = within(sidebar).getByRole("heading", { name: "Projects" });
    expect(
      tasksHeading.compareDocumentPosition(projectsHeading) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    const allTasks = await within(sidebar).findByRole("link", { name: "All tasks" });
    expect(allTasks).toHaveAttribute("href", "/tickets/tasks");
    expect(within(sidebar).getByRole("link", { name: "My tasks" })).toHaveAttribute(
      "href",
      "/tickets/tasks?view=my_work",
    );
    expect(within(sidebar).getByRole("link", { name: "Working" })).toHaveAttribute(
      "href",
      "/tickets/tasks?view=working",
    );
    expect(within(sidebar).getByRole("link", { name: "Subscribed" })).toHaveAttribute(
      "href",
      "/tickets/tasks?view=subscribed",
    );
    expect(within(sidebar).queryByRole("link", { name: "All views" })).not.toBeInTheDocument();
  });

  it("renders all ticket tasks in Issues-style board and list views", async () => {
    const { container } = renderPage(<TicketsTasksPage />, "/tickets/tasks");
    expect(screen.getByRole("heading", { name: "All tasks" })).toBeInTheDocument();
    expect(container.querySelectorAll('[data-mc="board-column"]')).toHaveLength(5);
    expect(screen.getAllByText("导出 API：流式生成订单明细").length).toBeGreaterThan(0);
    const card = container.querySelector('[data-mc="task-board-card"]') as HTMLAnchorElement;
    expect(card).toBeTruthy();
    expect(card.getAttribute("href")).toMatch(/^\/tickets\/tasks\//);
    expect(
      container.querySelectorAll('[data-mc="task-plan-chip"]').length,
    ).toBeGreaterThan(0);
    expect(screen.getAllByText("2026 年 12 月规划").length).toBeGreaterThan(0);

    fireEvent.click(screen.getByRole("button", { name: "Display" }));
    expect(await screen.findByText("Card properties")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "List" }));
    expect(container.querySelector('[data-mc="board-column"]')).toBeNull();
    expect(container.querySelector('[data-mc="issue-row"]')).toBeTruthy();
    expect(screen.getAllByText("导出 API：流式生成订单明细").length).toBeGreaterThan(0);
  });

  it("opens todo task cards in the Issues-style side preview", async () => {
    const navigation = makeNavigation("/tickets/tasks");
    const { container } = renderPage(
      <TicketsTasksPage />,
      "/tickets/tasks",
      "",
      navigation,
    );
    const todoCard = container.querySelector(
      '[data-mc="task-board-card"][data-status="todo"]',
    ) as HTMLAnchorElement;
    expect(todoCard).toBeTruthy();
    expect(todoCard.getAttribute("href")).toMatch(/^\/tickets\/tasks\//);

    fireEvent.click(todoCard);
    expect(navigation.push).not.toHaveBeenCalled();
    const preview = await screen.findByTestId("task-preview");
    expect(preview).toHaveAttribute("role", "dialog");
    expect(preview).toHaveAttribute("aria-label", "Issue preview");

    fireEvent.click(
      within(preview).getByRole("button", { name: "Close preview" }),
    );
    await waitFor(() =>
      expect(screen.queryByTestId("task-preview")).toBeNull(),
    );

    const inProgressCard = container.querySelector(
      '[data-mc="task-board-card"][data-status="in_progress"]',
    ) as HTMLAnchorElement;
    expect(inProgressCard).toBeTruthy();
    fireEvent.click(inProgressCard);
    expect(navigation.push).toHaveBeenCalledWith(
      expect.stringMatching(/^\/tickets\/tasks\//),
    );
    expect(screen.queryByTestId("task-preview")).toBeNull();
  });

  it("shows task display settings like the ticket table", async () => {
    const { container } = renderPage(<TicketsTasksPage />, "/tickets/tasks");
    fireEvent.click(screen.getByRole("button", { name: "Display" }));
    expect(await screen.findByText("Card properties")).toBeInTheDocument();
    expect(screen.getByText("Group by")).toBeInTheDocument();
    expect(screen.getByText("Sort by")).toBeInTheDocument();
    expect(screen.getByText("Show linked issues")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Board" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Table" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Swimlane" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Table" }));
    expect(container.querySelector("table")).toBeTruthy();
    expect(screen.getByRole("columnheader", { name: "Status" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Swimlane" }));
    expect(container.querySelector('[data-mc="issue-group-header"]')).toBeTruthy();

    // Hide a board column and toggle a card property.
    fireEvent.click(screen.getByRole("button", { name: "Board" }));
    fireEvent.click(screen.getByRole("button", { name: "In review" }));
    expect(
      container.querySelector('[data-mc="board-column"][data-status="in_review"]'),
    ).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Priority" }));
    expect(
      container.querySelector('[data-mc="task-board-card"] svg[data-priority]'),
    ).toBeNull();
  });

  it("filters tasks with the Issues-style filter menu", async () => {
    const { container } = renderPage(<TicketsTasksPage />, "/tickets/tasks");
    fireEvent.click(screen.getByRole("button", { name: "Filter" }));
    const search = await screen.findByRole("textbox", {
      name: "Filter by field or value...",
    });
    expect(
      await screen.findByRole("menuitem", { name: /^Status/ }),
    ).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: /^Priority/ })).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: /^Assignee/ })).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: /^Role$/ })).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: /^Project$/ })).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: /^Version$/ })).toBeInTheDocument();
    expect(
      screen.getByRole("menuitem", { name: /^Product plan$/ }),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("menuitem", { name: /^Status/ }));
    fireEvent.click(
      await screen.findByRole("menuitemcheckbox", { name: /In progress/ }),
    );
    expect(
      container.querySelectorAll('[data-mc="task-board-card"][data-status="todo"]')
        .length,
    ).toBe(0);
    expect(
      container.querySelectorAll(
        '[data-mc="task-board-card"][data-status="in_progress"]',
      ).length,
    ).toBeGreaterThan(0);

    fireEvent.click(screen.getByRole("menuitemradio", { name: "is not" }));
    expect(
      container.querySelectorAll(
        '[data-mc="task-board-card"][data-status="in_progress"]',
      ).length,
    ).toBe(0);
    expect(
      container.querySelectorAll('[data-mc="task-board-card"][data-status="todo"]')
        .length,
    ).toBeGreaterThan(0);

    fireEvent.click(screen.getByRole("button", { name: "Remove Status filter" }));
    expect(
      container.querySelectorAll(
        '[data-mc="task-board-card"][data-status="in_progress"]',
      ).length,
    ).toBeGreaterThan(0);

    fireEvent.change(search, { target: { value: "in progress" } });
    expect(
      await screen.findByRole("menuitemcheckbox", {
        name: /Status\s*is\s*In progress/,
      }),
    ).toBeInTheDocument();
  });

  it("supports advanced task filters", async () => {
    renderPage(<TicketsTasksPage />, "/tickets/tasks");
    fireEvent.click(screen.getByRole("button", { name: "Filter" }));
    fireEvent.click(
      await screen.findByRole("menuitem", { name: /Switch to advanced filter/ }),
    );
    const panel = await screen.findByTestId("advanced-filter-panel");
    expect(panel).toHaveTextContent("Advanced filter");
    fireEvent.click(screen.getByRole("button", { name: /^Add condition$/ }));
    fireEvent.click(await screen.findByRole("menuitem", { name: /^Status/ }));
    fireEvent.click(screen.getByRole("button", { name: "Values" }));
    fireEvent.click(await screen.findByRole("menuitemcheckbox", { name: /Todo/ }));
    expect(document.querySelectorAll('[data-mc="task-board-card"]').length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole("button", { name: "Switch to simple filter" }));
    expect(screen.queryByTestId("advanced-filter-panel")).not.toBeInTheDocument();
  });

  it("renders the ticket dashboard and pipeline", () => {
    renderPage(<TicketsDashboardPage />, "/tickets/dashboard");
    expect(screen.getAllByRole("heading", { name: "Overview" }).length).toBeGreaterThan(0);
    expect(screen.getByText("Delivery pipeline")).toBeInTheDocument();
    expect(screen.getAllByText("Pending acceptance").length).toBeGreaterThan(0);
  });

  it("shows enter issues only to owner, admin, product and developer roles", () => {
    setCurrentTicketMemberId("u-liuyang");
    try {
      const business = renderPage(
        <TicketsWorkbenchPage />,
        "/tickets",
        "scope=submitted",
      );
      const rail = document.querySelector('[data-mc="app-rail"]') as HTMLElement;
      expect(within(rail).queryByRole("link", { name: "Enter Issues" })).not.toBeInTheDocument();
      business.unmount();

      setCurrentTicketMemberId("u-sunyue");
      renderPage(<TicketsWorkbenchPage />, "/tickets");
      const productRail = document.querySelector('[data-mc="app-rail"]') as HTMLElement;
      const link = within(productRail).getByRole("link", { name: "Enter Issues" });
      expect(link).toHaveAttribute("target", "_blank");
    } finally {
      setCurrentTicketMemberId(null);
    }
  });

  it("restricts viewer and business roles to tickets > submitted by me", () => {
    setCurrentTicketMemberId("u-wutong");
    try {
      renderPage(<TicketsWorkbenchPage />, "/tickets", "scope=submitted");
      const rail = document.querySelector('[data-mc="app-rail"]') as HTMLElement;
      const sidebar = document.querySelector('[data-mc="sidebar"]') as HTMLElement;
      expect(within(rail).getByRole("link", { name: "Tickets" })).toHaveAttribute(
        "href",
        "/tickets?scope=submitted",
      );
      expect(within(rail).queryByRole("link", { name: "Overview" })).not.toBeInTheDocument();
      expect(within(rail).queryByRole("link", { name: "Planning" })).not.toBeInTheDocument();
      expect(within(rail).queryByRole("link", { name: "Versions" })).not.toBeInTheDocument();
      expect(within(rail).queryByRole("link", { name: "Permissions" })).not.toBeInTheDocument();
      expect(within(rail).queryByRole("link", { name: "Settings" })).not.toBeInTheDocument();
      expect(within(rail).queryByRole("link", { name: "Enter Issues" })).not.toBeInTheDocument();
      expect(within(sidebar).getByRole("link", { name: "Submitted by me" })).toHaveAttribute(
        "href",
        "/tickets?scope=submitted",
      );
      expect(within(sidebar).queryByRole("link", { name: "All tickets" })).not.toBeInTheDocument();
      expect(within(sidebar).queryByRole("link", { name: "Assigned to me" })).not.toBeInTheDocument();
      expect(within(sidebar).queryByRole("link", { name: "All tasks" })).not.toBeInTheDocument();
    } finally {
      setCurrentTicketMemberId(null);
    }
  });

  it("redirects restricted roles to their submitted tickets view", () => {
    setCurrentTicketMemberId("u-liuyang");
    try {
      const navigation = makeNavigation("/tickets");
      renderPage(<TicketsWorkbenchPage />, "/tickets", "", navigation);
      expect(navigation.replace).toHaveBeenCalledWith(
        "/tickets?scope=submitted",
      );
    } finally {
      setCurrentTicketMemberId(null);
    }
  });

  it("hides the permissions menu from non-admin ticket roles", () => {
    setCurrentTicketMemberId("u-wutong");
    const viewer = renderPage(<TicketsWorkbenchPage />, "/tickets");
    const rail = document.querySelector('[data-mc="app-rail"]') as HTMLElement;
    expect(within(rail).queryByRole("link", { name: "Permissions" })).not.toBeInTheDocument();
    viewer.unmount();

    setCurrentTicketMemberId(null);
    const admin = renderPage(<TicketsWorkbenchPage />, "/tickets");
    const adminRail = document.querySelector('[data-mc="app-rail"]') as HTMLElement;
    expect(within(adminRail).getByRole("link", { name: "Permissions" })).toBeInTheDocument();
    admin.unmount();
  });

  it("does not render the permissions page for non-admin ticket roles", () => {
    setCurrentTicketMemberId("u-wutong");
    try {
      renderPage(<TicketsPermissionsPage />, "/tickets/permissions");
      expect(screen.queryByText("Members")).not.toBeInTheDocument();
      expect(screen.queryByText("陈安")).not.toBeInTheDocument();
    } finally {
      setCurrentTicketMemberId(null);
    }
  });

  it("renders the permissions members list", () => {
    renderPage(<TicketsPermissionsPage />, "/tickets/permissions");
    expect(screen.getAllByText("Permissions").length).toBeGreaterThan(0);
    expect(screen.getByText("陈安")).toBeInTheDocument();
    expect(screen.getByText("Owner")).toBeInTheDocument();
  });

  it("lets product managers choose their responsible projects", async () => {
    renderPage(<TicketsPermissionsPage />, "/tickets/permissions");
    try {
      const row = screen.getByText("李娜").closest("div.grid") as HTMLElement;
      fireEvent.click(within(row).getByRole("button", { name: "More" }));
      fireEvent.click(
        await screen.findByRole("menuitem", {
          name: "Manage responsible projects",
        }),
      );
      const dialog = await screen.findByRole("dialog");
      const bound = within(dialog).getByRole("checkbox", {
        name: /^官网与内容/,
      });
      const unbound = within(dialog).getByRole("checkbox", {
        name: /^工单平台/,
      });
      expect(bound).toBeChecked();
      expect(bound).not.toBeDisabled();
      expect(unbound).not.toBeChecked();
      fireEvent.click(unbound);
      expect(
        within(dialog).getByRole("checkbox", { name: /^工单平台/ }),
      ).toBeChecked();
      fireEvent.click(
        within(dialog).getByRole("button", { name: "Save access" }),
      );
      await waitFor(() => {
        expect(findMemberByEmail("lina@example.com")?.projectIds).toEqual([
          "proj-web",
          "proj-ticket",
        ]);
      });
    } finally {
      updateMemberProjects("u-lina", ["proj-web"]);
    }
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
    const detail = document.querySelector('[data-mc="issue-detail"]') as HTMLElement;
    expect(within(detail).getByText("Tasks")).toBeInTheDocument();
    expect(screen.getAllByText("导出 API：流式生成订单明细").length).toBeGreaterThan(0);
    expect(screen.getAllByText("MUL-146").length).toBeGreaterThan(0);
    expect(
      detail.querySelector('a[href^="/tickets/tasks/"]'),
    ).toBeTruthy();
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

  it("renders the Issues-style quick-jump minimap for the ticket detail", () => {
    const { container } = renderPage(
      <TicketDetailPage ticketId="TKT-101" />,
      "/tickets/TKT-101",
    );
    const minimap = container.querySelector("[data-thread-minimap]");
    expect(minimap).not.toBeNull();
    const labels = Array.from(minimap!.querySelectorAll("nav button")).map((button) =>
      button.getAttribute("aria-label"),
    );
    expect(labels[0]).toBe("Issue description");
    expect(labels).toContain("Tasks");
    expect(
      labels.some(
        (label) => label && label !== "Issue description" && label !== "Tasks",
      ),
    ).toBe(true);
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

  it("shows actual launch time in properties and hides delivery sections for launched tickets", () => {
    const { container } = renderPage(
      <TicketDetailPage ticketId="TKT-103" />,
      "/tickets/TKT-103",
    );
    const detail = container.querySelector('[data-mc="issue-detail"]') as HTMLElement;
    for (const section of ["workflow", "execution", "intake"]) {
      expect(
        detail.querySelector(`[data-ticket-sidebar-section="${section}"]`),
      ).toBeNull();
    }
    const properties = detail.querySelector(
      '[data-ticket-sidebar-section="properties"]',
    ) as HTMLElement;
    expect(
      within(properties).getByText("Actual launch time"),
    ).toBeInTheDocument();
    expect(within(properties).getAllByText(/2026/).length).toBeGreaterThan(0);
  });

  it("offers creating an online fix ticket from a launched ticket", async () => {
    renderPage(<TicketDetailPage ticketId="TKT-103" />, "/tickets/TKT-103");
    const moreButtons = screen.getAllByRole("button", { name: "More" });
    fireEvent.click(moreButtons[0]!);
    fireEvent.click(await screen.findByRole("menuitem", { name: "Relations" }));
    fireEvent.click(
      await screen.findByRole("menuitem", { name: "Create online fix ticket" }),
    );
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

  it("changes status from the status property without a workflow module and customizes sidebar sections", () => {
    window.localStorage.clear();
    renderPage(<TicketDetailPage ticketId="TKT-106" />, "/tickets/TKT-106");
    expect(
      screen.queryByRole("button", { name: "Accept request" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Defer / decline" }),
    ).not.toBeInTheDocument();
    expect(screen.getAllByText("Pending acceptance").length).toBeGreaterThan(0);
    expect(screen.queryByText("Acceptance criteria")).not.toBeInTheDocument();
    const detail = document.querySelector('[data-mc="issue-detail"]') as HTMLElement;
    expect(within(detail).queryByText("Workflow")).not.toBeInTheDocument();
    expect(within(detail).queryByText("Tasks")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Add task" }),
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Customize sidebar" }));
    expect(screen.getByText("Sidebar")).toBeInTheDocument();
    expect(screen.getByText("Always shown")).toBeInTheDocument();
    const reporterSwitch = screen.getByRole("switch", { name: "Submission info" });
    expect(reporterSwitch).toBeChecked();
    fireEvent.click(reporterSwitch);
    expect(screen.getByText("1 sections hidden")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Reset" }));
    expect(screen.getByRole("switch", { name: "Submission info" })).toBeChecked();
    window.localStorage.clear();
  });

  it("asks for a reason when deferring a pending ticket from the status property", async () => {
    renderPage(<TicketDetailPage ticketId="TKT-106" />, "/tickets/TKT-106");
    fireEvent.click(
      screen.getByRole("button", { name: /Pending acceptance/ }),
    );
    fireEvent.click(
      await screen.findByRole("menuitem", { name: "Deferred / declined" }),
    );
    const dialog = await screen.findByRole("dialog");
    const reason = within(dialog).getByRole("textbox", { name: "Reason" });
    expect(
      within(dialog).getByRole("button", { name: "Confirm defer" }),
    ).toBeDisabled();
    fireEvent.change(reason, { target: { value: "暂缓原因测试" } });
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Confirm defer" }),
    );
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );
    expect(
      screen.getAllByText("Deferred / declined").length,
    ).toBeGreaterThan(0);
    expect(screen.getByText("暂缓原因测试")).toBeInTheDocument();
    updateTicket("TKT-106", { status: "pending", acceptanceFeedback: "" });
  });

  it("hides planning, intake and execution sections for pending tickets", () => {
    const { container } = renderPage(
      <TicketDetailPage ticketId="TKT-106" />,
      "/tickets/TKT-106",
    );
    const detail = container.querySelector('[data-mc="issue-detail"]') as HTMLElement;
    for (const section of ["planning", "execution", "intake"]) {
      expect(
        detail.querySelector(`[data-ticket-sidebar-section="${section}"]`),
      ).toBeNull();
    }
    const properties = detail.querySelector(
      '[data-ticket-sidebar-section="properties"]',
    ) as HTMLElement;
    expect(properties).not.toBeNull();
    expect(
      within(properties).getByRole("switch", { name: "Core requirement" }),
    ).toBeInTheDocument();
    expect(
      within(detail).getByRole("button", { name: /Submission info/ }),
    ).toHaveAttribute("aria-expanded", "false");
  });

  it("hides workflow, intake and execution sections for scheduled tickets", () => {
    const { container } = renderPage(
      <TicketDetailPage ticketId="TKT-105" />,
      "/tickets/TKT-105",
    );
    const detail = container.querySelector('[data-mc="issue-detail"]') as HTMLElement;
    for (const section of ["workflow", "execution", "intake"]) {
      expect(
        detail.querySelector(`[data-ticket-sidebar-section="${section}"]`),
      ).toBeNull();
    }
    const planning = detail.querySelector(
      '[data-ticket-sidebar-section="properties"]',
    ) as HTMLElement;
    expect(planning).not.toBeNull();
    expect(
      within(detail).getByRole("button", { name: /2027 Q1 规划/ }),
    ).toBeInTheDocument();
  });

  it("hides workflow, intake and execution sections for in-progress tickets", () => {
    const { container } = renderPage(
      <TicketDetailPage ticketId="TKT-101" />,
      "/tickets/TKT-101",
    );
    const detail = container.querySelector('[data-mc="issue-detail"]') as HTMLElement;
    for (const section of ["workflow", "execution", "intake"]) {
      expect(
        detail.querySelector(`[data-ticket-sidebar-section="${section}"]`),
      ).toBeNull();
    }
    expect(
      detail.querySelector('[data-ticket-sidebar-section="properties"]'),
    ).not.toBeNull();
  });

  it("asks for a launch date when marking an in-progress ticket as launched", async () => {
    renderPage(
      <TicketDetailPage ticketId="TKT-101" />,
      "/tickets/TKT-101",
    );
    fireEvent.click(screen.getByRole("button", { name: /In delivery/ }));
    fireEvent.click(
      await screen.findByRole("menuitem", { name: "Launched" }),
    );
    const dialog = await screen.findByRole("dialog");
    expect(
      within(dialog).getByRole("button", { name: "Actual launch time" }),
    ).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: "Confirm" }));
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );
    expect(
      screen.getAllByText("Launched").length,
    ).toBeGreaterThan(0);
    updateTicket("TKT-101", {
      status: "in_progress",
      actualLaunchedAt: undefined,
    });
  });

  it("manages plan selection from the planning property dialog for accepted tickets", async () => {
    const { container } = renderPage(
      <TicketDetailPage ticketId="TKT-104" />,
      "/tickets/TKT-104",
    );
    const detail = container.querySelector('[data-mc="issue-detail"]') as HTMLElement;
    for (const section of ["workflow", "planning", "execution", "intake"]) {
      expect(
        detail.querySelector(`[data-ticket-sidebar-section="${section}"]`),
      ).toBeNull();
    }
    fireEvent.click(
      within(detail).getByRole("button", { name: /2026 年 12 月规划/ }),
    );
    const dialog = await screen.findByRole("dialog");
    expect(
      within(dialog).getByRole("heading", { name: "Select plan" }),
    ).toBeInTheDocument();
    expect(
      within(dialog).getAllByText("2026 年 12 月规划").length,
    ).toBeGreaterThan(0);
    expect(
      within(dialog).getByPlaceholderText("Search plans..."),
    ).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: "Done" }));
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );
    expect(
      within(detail).queryByRole("button", { name: "Schedule" }),
    ).not.toBeInTheDocument();
    expect(within(detail).getAllByText("Accepted").length).toBeGreaterThan(0);
    expect(within(detail).queryByText("Workflow")).not.toBeInTheDocument();
  });

  it("hides agent, project and version from ticket detail properties", () => {
    renderPage(<TicketDetailPage ticketId="TKT-106" />, "/tickets/TKT-106");
    const detail = document.querySelector('[data-mc="issue-detail"]') as HTMLElement;
    expect(within(detail).queryByText("Agent")).not.toBeInTheDocument();
    expect(within(detail).queryByText("Project")).not.toBeInTheDocument();
    expect(within(detail).queryByText("Version")).not.toBeInTheDocument();
    expect(within(detail).queryByText("Points")).not.toBeInTheDocument();
  });

  it("hides the agent chat dock for business role except pending collection", () => {
    setCurrentTicketMemberId("u-liuyang");
    try {
      const active = renderPage(
        <TicketDetailPage ticketId="TKT-101" />,
        "/tickets/TKT-101",
      );
      expect(
        screen.queryByRole("button", { name: "Open chat" }),
      ).not.toBeInTheDocument();
      active.unmount();

      renderPage(
        <TicketDetailPage ticketId="TKT-106" />,
        "/tickets/TKT-106",
      );
      expect(
        screen.getByRole("button", { name: "Open chat" }),
      ).toBeInTheDocument();
    } finally {
      setCurrentTicketMemberId(null);
    }
  });

  it("hides internal delivery modules from business role ticket detail", () => {
    setCurrentTicketMemberId("u-liuyang");
    try {
      const { container } = renderPage(
        <TicketDetailPage ticketId="TKT-101" />,
        "/tickets/TKT-101",
      );
      expect(container.querySelector("#ticket-tasks-section")).toBeNull();
      const detail = container.querySelector(
        '[data-mc="issue-detail"]',
      ) as HTMLElement;
      for (const section of ["workflow", "planning", "execution", "reporter"]) {
        expect(
          detail.querySelector(`[data-ticket-sidebar-section="${section}"]`),
        ).toBeNull();
      }
      const properties = detail.querySelector(
        '[data-ticket-sidebar-section="properties"]',
      ) as HTMLElement;
      expect(within(properties).getByText("Product plan")).toBeInTheDocument();
      expect(
        within(properties).getByText("2026 年 12 月规划"),
      ).toBeInTheDocument();
    } finally {
      setCurrentTicketMemberId(null);
    }
  });

  it("only lets the reporter edit pending ticket content", () => {
    // Non-reporter cannot edit TKT-106 even though it is still pending.
    const nonReporter = renderPage(
      <TicketDetailPage ticketId="TKT-106" />,
      "/tickets/TKT-106",
    );
    expect(
      document.querySelector('[data-mc="issue-title"] [contenteditable="true"]'),
    ).toBeNull();
    nonReporter.unmount();

    // The reporter (孙悦 / u-sunyue) can edit content while pending.
    setCurrentTicketMemberId("u-sunyue");
    try {
      const reporter = renderPage(
        <TicketDetailPage ticketId="TKT-106" />,
        "/tickets/TKT-106",
      );
      expect(
        document.querySelector('[data-mc="issue-title"] [contenteditable="true"]'),
      ).not.toBeNull();
      reporter.unmount();
    } finally {
      setCurrentTicketMemberId(null);
    }

    // Once accepted/in progress, even the reporter is locked out.
    setCurrentTicketMemberId("u-wangmin");
    try {
      const locked = renderPage(
        <TicketDetailPage ticketId="TKT-101" />,
        "/tickets/TKT-101",
      );
      expect(
        document.querySelector('[data-mc="issue-title"] [contenteditable="true"]'),
      ).toBeNull();
      locked.unmount();
    } finally {
      setCurrentTicketMemberId(null);
    }
  });

  it("filters the ticket board by project from the URL", () => {
    renderPage(<TicketsWorkbenchPage />, "/tickets", "project=proj-web");
    expect(screen.getByText("官网价格页增加套餐对比表")).toBeInTheDocument();
    expect(screen.queryByText("订单明细批量导出与异步下载")).not.toBeInTheDocument();
  });

  it("filters tickets with the Issues-style simple filter menu", async () => {
    renderPage(<TicketsWorkbenchPage />, "/tickets");
    expect(screen.getByText("订单明细批量导出与异步下载")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Filter" }));
    const search = await screen.findByRole("textbox", {
      name: "Filter by field or value...",
    });
    expect(await screen.findByRole("menuitem", { name: /^Status/ })).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: /^Priority/ })).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: /^Type/ })).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: /^Source/ })).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: /^Assignee/ })).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: /^Agent/ })).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: /^Reporter/ })).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: /^Project$/ })).toBeInTheDocument();
    expect(
      screen.getByRole("menuitem", { name: /^Expected launch time$/ }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("menuitem", { name: /^Due date$/ })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("menuitem", { name: /^Status/ }));
    fireEvent.click(await screen.findByRole("menuitemcheckbox", { name: /Accepted/ }));
    expect(screen.getByText("帮助中心文档全文搜索")).toBeInTheDocument();
    expect(screen.queryByText("订单明细批量导出与异步下载")).not.toBeInTheDocument();
    expect(
      screen.getByRole("menuitem", { name: /^Status/ }),
    ).toHaveTextContent("Accepted");

    fireEvent.click(screen.getByRole("menuitemradio", { name: "is not" }));
    expect(screen.getByText("订单明细批量导出与异步下载")).toBeInTheDocument();
    expect(screen.queryByText("帮助中心文档全文搜索")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Remove Status filter" }));
    expect(screen.getByText("帮助中心文档全文搜索")).toBeInTheDocument();

    fireEvent.change(search, { target: { value: "accepted" } });
    fireEvent.click(
      await screen.findByRole("menuitemcheckbox", {
        name: /Status\s*is\s*Accepted/,
      }),
    );
    expect(screen.queryByText("订单明细批量导出与异步下载")).not.toBeInTheDocument();
  });

  it("supports Issues-style advanced ticket filters and switching back to simple", async () => {
    renderPage(<TicketsWorkbenchPage />, "/tickets");
    fireEvent.click(screen.getByRole("button", { name: "Filter" }));
    fireEvent.click(
      await screen.findByRole("menuitem", { name: /Switch to advanced filter/ }),
    );
    const panel = await screen.findByTestId("advanced-filter-panel");
    expect(panel).toHaveTextContent("Advanced filter");

    fireEvent.click(screen.getByRole("button", { name: /^Add condition$/ }));
    fireEvent.click(await screen.findByRole("menuitem", { name: /^Priority/ }));
    fireEvent.click(screen.getByRole("button", { name: "Values" }));
    fireEvent.click(await screen.findByRole("menuitemcheckbox", { name: /P0/ }));

    await waitFor(() => {
      expect(screen.queryByText("订单明细批量导出与异步下载")).not.toBeInTheDocument();
    });
    expect(screen.getByText("导入 Excel 时日期列出现时区偏移")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Switch to simple filter" }));
    expect(screen.queryByTestId("advanced-filter-panel")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /1 filter/ })).toBeInTheDocument();
  });

  it("opens the Multica-style display settings and switches to table view", () => {
    renderPage(<TicketsWorkbenchPage />, "/tickets");
    fireEvent.click(screen.getByRole("button", { name: "Display" }));
    expect(screen.getAllByText("Board").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Table").length).toBeGreaterThan(0);
    expect(screen.getByText("Card properties")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Table" }));
    const table = screen.getByRole("table");
    expect(table).toBeInTheDocument();
    expect(within(table).getByText("Planning")).toBeInTheDocument();
    expect(within(table).queryByText("Project")).not.toBeInTheDocument();
    const headers = within(table)
      .getAllByRole("columnheader")
      .map((header) => header.textContent?.trim());
    expect(headers.indexOf("Reporter")).toBeGreaterThan(-1);
    expect(headers.indexOf("Reporter")).toBeLessThan(headers.indexOf("Assignee"));
    expect(headers).toContain("Expected launch time");
    const firstRow = within(table)
      .getByText("订单明细批量导出与异步下载")
      .closest("tr") as HTMLElement;
    expect(within(firstRow).getByText("王敏")).toBeInTheDocument();
    const typeSource = table.querySelector('[data-mc="ticket-type-source"]') as HTMLElement;
    expect(typeSource).toBeInTheDocument();
    expect(
      within(typeSource).getByText(/^(Feature|Bug|Improvement|Tech debt|Research|Task)$/),
    ).toBeInTheDocument();
    expect(
      within(typeSource).getByText(/^(Business|Product|Developer|Customer|System)$/),
    ).toBeInTheDocument();
  });

  it("lets the reporter choose a project when creating a ticket", async () => {
    renderPage(<TicketsWorkbenchPage />, "/tickets");
    fireEvent.click(screen.getByRole("button", { name: "New ticket" }));
    const dialog = screen.getByRole("dialog");
    expect(
      within(dialog).queryByRole("button", { name: /^Assignee/ }),
    ).not.toBeInTheDocument();
    expect(
      within(dialog).queryByRole("button", { name: /^Agent/ }),
    ).not.toBeInTheDocument();
    fireEvent.click(
      within(dialog).getByRole("button", { name: /Project.*No project/ }),
    );
    fireEvent.click(await screen.findByRole("menuitem", { name: /IC 项目/ }));
    expect(
      within(dialog).getByRole("button", { name: /Project.*IC 项目/ }),
    ).toBeInTheDocument();
  });

  it("opens the create dialog in manual mode and switches to requirement collection chat", async () => {
    const getSessionSpy = vi
      .spyOn(ticketApi, "getOrCreateCollectionSession")
      .mockResolvedValue({
        configured: true,
        session: {
          id: "collection-1",
          member_id: "m-1",
          agent_id: "agent-1",
          workspace_id: "ws-1",
          actor_user_id: "user-1",
          chat_session_id: "chat-1",
          status: "active",
          created_at: "2026-12-25T10:00:00Z",
          updated_at: "2026-12-25T10:00:00Z",
        },
        agent: {
          id: "agent-1",
          name: "需求收集专家",
          description: "收集并澄清需求",
        },
        items: [],
      });
    replaceTicketAgentSettings({
      workspaceId: "ws-1",
      workspaceName: "tvc_v0",
      allowlist: ["agent-1", "agent-2"],
      defaultAgentId: "agent-1",
      requirementCollectorAgentId: "agent-1",
      actorUserId: "user-1",
      canManage: true,
      workspaces: [{ id: "ws-1", name: "tvc_v0", slug: "tvc-v0" }],
      members: [],
      agents: [
        { id: "agent-1", name: "需求澄清专家" },
        { id: "agent-2", name: "业务咖" },
      ],
    });
    try {
      renderPage(<TicketsWorkbenchPage />, "/tickets");
      fireEvent.click(screen.getByRole("button", { name: "New ticket" }));
      const dialog = screen.getByRole("dialog");
      expect(dialog).toBeInTheDocument();
      expect(
        screen.getByRole("textbox", { name: "Describe the ticket in one sentence" }),
      ).toBeInTheDocument();
      expect(
        within(dialog).getByRole("button", { name: /Project.*No project/ }),
      ).toBeInTheDocument();
      expect(
        within(dialog).queryByRole("button", { name: /^Assignee/ }),
      ).not.toBeInTheDocument();
      expect(
        within(dialog).queryByRole("button", { name: /^Agent/ }),
      ).not.toBeInTheDocument();
      expect(within(dialog).queryByText("Version")).not.toBeInTheDocument();
      expect(
        within(dialog).getByRole("button", { name: /Switch to Agent/i }),
      ).toBeInTheDocument();
      expect(
        within(dialog).getByRole("button", { name: /Create ticket/ }),
      ).toBeInTheDocument();

      fireEvent.click(
        within(dialog).getByRole("button", { name: /Switch to Agent/i }),
      );
      expect(
        within(dialog).getAllByText("Create with agent").length,
      ).toBeGreaterThan(0);
      await waitFor(() => expect(getSessionSpy).toHaveBeenCalledTimes(1));
      expect(within(dialog).queryByText("Created by")).not.toBeInTheDocument();
      expect(
        await within(dialog).findByRole("textbox", {
          name: /Describe your requirement/i,
        }),
      ).toBeInTheDocument();
      expect(
        within(dialog).getByText(/requirement collector agent will help clarify/i),
      ).toBeInTheDocument();
      fireEvent.click(
        within(dialog).getByRole("button", { name: /Switch to Manual/i }),
      );
      expect(
        within(dialog).getAllByText("Create manually").length,
      ).toBeGreaterThan(0);
      expect(
        within(dialog).getByRole("textbox", { name: "Describe the ticket in one sentence" }),
      ).toBeInTheDocument();
    } finally {
      getSessionSpy.mockRestore();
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

  it("collects requirements and creates the ticket automatically when the agent confirms", async () => {
    const sessionDto = {
      id: "collection-1",
      member_id: "m-1",
      agent_id: "agent-1",
      workspace_id: "ws-1",
      actor_user_id: "user-1",
      chat_session_id: "chat-1",
      status: "active",
      created_at: "2026-12-25T10:00:00Z",
      updated_at: "2026-12-25T10:00:00Z",
    };
    const agentDto = {
      id: "agent-1",
      name: "需求收集专家",
      description: "收集并澄清需求",
    };
    const getSessionSpy = vi
      .spyOn(ticketApi, "getOrCreateCollectionSession")
      .mockResolvedValue({
        configured: true,
        session: sessionDto,
        agent: agentDto,
        items: [],
      });
    const postSpy = vi
      .spyOn(ticketApi, "postCollectionMessage")
      .mockImplementation(async (_sessionId, body) => ({
        configured: true,
        session: {
          ...sessionDto,
          status: "committed",
          ticket_id: "ticket-1",
        },
        agent: agentDto,
        items: [
          {
            id: "cm-1",
            session_id: "collection-1",
            author_type: "member",
            author_name: "林可",
            body: body.body,
            status: "complete",
            created_at: "2026-12-25T10:01:00Z",
            updated_at: "2026-12-25T10:01:00Z",
          },
          {
            id: "cm-2",
            session_id: "collection-1",
            author_type: "agent",
            author_agent_id: "agent-1",
            author_name: "需求收集专家",
            body: "标题：优化工单列表导出\n\n核心诉求：支持筛选后批量导出",
            status: "complete",
            created_at: "2026-12-25T10:02:00Z",
            updated_at: "2026-12-25T10:02:00Z",
          },
        ],
      }));
    const createdDto = {
      id: "ticket-1",
      ticket_number: "TKT-501",
      title: "优化工单列表导出",
      description: "标题：优化工单列表导出",
      type: "feature",
      priority: "p2",
      status: "pending",
      source: "business",
      business_impact: "",
      expected_outcome: "",
      is_core: false,
      acceptance_feedback: "",
      assignee_type: "none",
      assignee_name: "",
      reporter_name: "林可",
      estimated_points: 0,
      created_by_member_id: "m-1",
      updated_by_member_id: "m-1",
      revision: 1,
      created_at: "2026-12-25T10:03:00Z",
      updated_at: "2026-12-25T10:03:00Z",
      project_ids: [],
      available_transitions: ["accepted"],
    };
    const getTicketSpy = vi
      .spyOn(ticketApi, "getTicket")
      .mockResolvedValue(createdDto);
    const onCreated = vi.fn();
    const onOpenChange = vi.fn();
    try {
      renderPage(
        <CreateTicketDialog
          open
          defaults={{ title: "优化工单列表导出" }}
          onOpenChange={onOpenChange}
          onCreated={onCreated}
        />,
        "/tickets",
      );
      const dialog = screen.getByRole("dialog");
      expect(
        within(dialog).getByRole("textbox", {
          name: "Describe the ticket in one sentence",
        }),
      ).toHaveTextContent("优化工单列表导出");
      fireEvent.click(
        within(dialog).getByRole("button", { name: /Switch to Agent/i }),
      );
      await waitFor(() => expect(getSessionSpy).toHaveBeenCalledTimes(1));
      await waitFor(() =>
        expect(postSpy).toHaveBeenCalledWith("collection-1", {
          body: "优化工单列表导出",
        }),
      );
      expect(
        within(dialog).queryByRole("button", {
          name: /Confirm and create ticket/i,
        }),
      ).not.toBeInTheDocument();
      await waitFor(() =>
        expect(getTicketSpy).toHaveBeenCalledWith("ticket-1"),
      );
      await waitFor(() =>
        expect(onCreated).toHaveBeenCalledWith(
          expect.objectContaining({
            id: "ticket-1",
            ticketNumber: "TKT-501",
          }),
        ),
      );
      expect(onOpenChange).not.toHaveBeenCalled();
      expect(
        await within(dialog).findByText("TKT-501 created"),
      ).toBeInTheDocument();
      expect(
        within(dialog).getByText(/标题：优化工单列表导出/),
      ).toBeInTheDocument();
      expect(
        dialog.querySelector('[data-mc="ticket-collection-composer"]'),
      ).toBeTruthy();
      expect(
        within(dialog).getByRole("textbox", { name: /Describe your requirement/i }),
      ).toBeInTheDocument();
    } finally {
      getSessionSpy.mockRestore();
      postSpy.mockRestore();
      getTicketSpy.mockRestore();
    }
  });

  it("sends a quick reply tag directly from the collection composer", async () => {
    const sessionDto = {
      id: "collection-1",
      member_id: "m-1",
      agent_id: "agent-1",
      workspace_id: "ws-1",
      actor_user_id: "user-1",
      chat_session_id: "chat-1",
      status: "active",
      created_at: "2026-12-25T10:00:00Z",
      updated_at: "2026-12-25T10:00:00Z",
    };
    const state = {
      configured: true,
      session: sessionDto,
      agent: { id: "agent-1", name: "Collector" },
      items: [
        {
          id: "cm-1",
          session_id: "collection-1",
          author_type: "agent",
          author_agent_id: "agent-1",
          author_name: "Collector",
          body: "璇峰洖澶嶇户缁彁渚涗俊鎭嵆鍙?",
          status: "complete",
          created_at: "2026-12-25T10:00:00Z",
          updated_at: "2026-12-25T10:00:00Z",
        },
      ],
    };
    const getSessionSpy = vi
      .spyOn(ticketApi, "getOrCreateCollectionSession")
      .mockResolvedValue(state);
    const postSpy = vi
      .spyOn(ticketApi, "postCollectionMessage")
      .mockResolvedValue(state);
    try {
      renderPage(<CreateTicketDialog open onOpenChange={vi.fn()} />, "/tickets");
      const dialog = screen.getByRole("dialog");
      fireEvent.click(
        within(dialog).getByRole("button", { name: /Switch to Agent/i }),
      );
      await waitFor(() =>
        expect(
          dialog.querySelector('[data-mc="ticket-collection-quick-reply"]'),
        ).toBeTruthy(),
      );
      const quickReply = dialog.querySelector(
        '[data-mc="ticket-collection-quick-reply"]',
      ) as HTMLButtonElement;
      const quickReplyText = quickReply.textContent?.trim() ?? "";
      fireEvent.click(quickReply);
      await waitFor(() =>
        expect(postSpy).toHaveBeenCalledWith("collection-1", {
          body: quickReplyText,
        }),
      );
      expect(dialog.querySelector("[data-mc=\"ticket-collection-form\"]")).toBeNull();
    } finally {
      getSessionSpy.mockRestore();
      postSpy.mockRestore();
    }
  });
  it("sends quick reply tags directly from the collection composer", async () => {
    const sessionDto = {
      id: "collection-1",
      member_id: "m-1",
      agent_id: "agent-1",
      workspace_id: "ws-1",
      actor_user_id: "user-1",
      chat_session_id: "chat-1",
      status: "active",
      created_at: "2026-12-25T10:00:00Z",
      updated_at: "2026-12-25T10:00:00Z",
    };
    const agentDto = { id: "agent-1", name: "需求收集专家" };
    const existingState = {
      configured: true,
      session: sessionDto,
      agent: agentDto,
      items: [
        {
          id: "cm-1",
          session_id: "collection-1",
          author_type: "agent",
          author_agent_id: "agent-1",
          body: "信息已整理完毕，请回复「确认创建」即可提交工单。",
          status: "complete",
          created_at: "2026-12-25T10:00:00Z",
          updated_at: "2026-12-25T10:00:00Z",
        },
      ],
    };
    const getSessionSpy = vi
      .spyOn(ticketApi, "getOrCreateCollectionSession")
      .mockResolvedValue(existingState);
    const postSpy = vi
      .spyOn(ticketApi, "postCollectionMessage")
      .mockResolvedValue(existingState);
    try {
      renderPage(<CreateTicketDialog open onOpenChange={vi.fn()} />, "/tickets");
      const dialog = screen.getByRole("dialog");
      fireEvent.click(
        within(dialog).getByRole("button", { name: /Switch to Agent/i }),
      );
      const quickReply = await within(dialog).findByRole("button", {
        name: "跳过",
      });
      expect(
        within(dialog).getByRole("button", { name: "确认创建" }),
      ).toBeInTheDocument();
      expect(
        within(dialog).getByRole("button", { name: "修改之前信息" }),
      ).toBeInTheDocument();
      fireEvent.click(quickReply);
      await waitFor(() =>
        expect(postSpy).toHaveBeenCalledWith("collection-1", {
          body: "跳过",
        }),
      );
    } finally {
      getSessionSpy.mockRestore();
      postSpy.mockRestore();
    }
  });
});

describe("ticket create dialog", () => {
  it("defaults the expected launch time to two weeks from today", () => {
    renderPage(<TicketsWorkbenchPage />, "/tickets");
    fireEvent.click(screen.getByRole("button", { name: "New ticket" }));
    const dialog = screen.getByRole("dialog");
    const expected = addDaysDateOnly(14);
    const label = formatDateOnly(
      expected,
      { year: "numeric", month: "short", day: "numeric" },
      "en",
    );
    expect(
      within(dialog).getByRole("button", {
        name: new RegExp(label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")),
      }),
    ).toBeInTheDocument();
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
    expect(description.textContent).not.toContain(
      "Business background & problem to solve",
    );

    fireEvent.click(screen.getByRole("button", { name: "Expand" }));
    expect(
      screen.queryByRole("textbox", { name: "Expected outcome" }),
    ).not.toBeInTheDocument();
    expect(screen.queryByText("Expected outcome")).not.toBeInTheDocument();
    await waitFor(() => {
      const text = screen.getByRole("textbox", { name: "Description" }).textContent ?? "";
      expect(text).toContain("Business background & problem to solve");
      expect(text).toContain("Expected value");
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
      default_agent_id: "agent-1",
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
      const { container } = renderPage(
        <TicketDetailPage ticketId="TKT-101" />,
        "/tickets/TKT-101",
      );
      expect(container.querySelector('[data-mc="ticket-discussion"]')).toBeNull();
      expect(screen.queryByText("这里有个疑问")).not.toBeInTheDocument();

      const launcher = screen.getByRole("button", { name: "Open chat" });
      expect(launcher).toHaveAttribute("aria-expanded", "false");
      fireEvent.click(launcher);

      const chatWindow = await screen.findByRole("region", { name: "Chat" });
      await waitFor(() => {
        expect(within(chatWindow).getByText("这里有个疑问")).toBeInTheDocument();
      });
      expect(screen.getByRole("button", { name: "Close chat" })).toBeInTheDocument();
      expect(chatWindow).toHaveAttribute("data-expanded", "true");
      expect(screen.getByRole("button", { name: "Restore chat" })).toBeInTheDocument();
      expect(
        screen.queryByRole("combobox", { name: "Invite agent" }),
      ).not.toBeInTheDocument();
    } finally {
      getSpy.mockRestore();
      postSpy.mockRestore();
    }
  });

  it("uses the configured default agent without showing an agent selector", async () => {
    const response = {
      items: [],
      agents: [
        { id: "agent-1", name: "需求澄清专家" },
        { id: "agent-2", name: "工单审核员" },
      ],
      default_agent_id: "agent-2",
      configured: true,
    };
    const getSpy = vi
      .spyOn(ticketApi, "getDiscussion")
      .mockResolvedValue(response);
    const postSpy = vi
      .spyOn(ticketApi, "postDiscussionMessage")
      .mockResolvedValue(response);
    try {
      renderPage(
        <TicketDetailPage ticketId="TKT-101" />,
        "/tickets/TKT-101",
      );
      fireEvent.click(screen.getByRole("button", { name: "Open chat" }));
      await screen.findByRole("region", { name: "Chat" });
      await waitFor(() => {
        expect(
          screen.queryByRole("combobox", { name: "Invite agent" }),
        ).not.toBeInTheDocument();
      });
    } finally {
      getSpy.mockRestore();
      postSpy.mockRestore();
    }
  });

  it("renders streamed partial text for a pending agent reply", async () => {
    const getSpy = vi.spyOn(ticketApi, "getDiscussion").mockResolvedValue({
      items: [
        {
          id: "dm-1",
          ticket_id: "TKT-101",
          author_type: "member",
          author_name: "刘德华",
          body: "你是谁？",
          status: "complete",
          created_at: "2026-12-24T10:00:00Z",
          updated_at: "2026-12-24T10:00:00Z",
        },
        {
          id: "dm-2",
          ticket_id: "TKT-101",
          author_type: "agent",
          author_agent_id: "agent-1",
          author_name: "需求澄清专家",
          body: "正在流式输出的回答",
          status: "pending",
          created_at: "2026-12-24T10:00:01Z",
          updated_at: "2026-12-24T10:00:02Z",
        },
      ],
      agents: [{ id: "agent-1", name: "需求澄清专家" }],
      configured: true,
    });
    try {
      renderPage(<TicketDetailPage ticketId="TKT-101" />, "/tickets/TKT-101");
      fireEvent.click(screen.getByRole("button", { name: "Open chat" }));
      const chatWindow = await screen.findByRole("region", { name: "Chat" });
      await waitFor(() => {
        expect(within(chatWindow).getByText("正在流式输出的回答")).toBeInTheDocument();
      });
      expect(within(chatWindow).queryByText("Thinking...")).not.toBeInTheDocument();
    } finally {
      getSpy.mockRestore();
    }
  });

  it("opens the discussion scrolled to the newest message", async () => {
    const getSpy = vi.spyOn(ticketApi, "getDiscussion").mockResolvedValue({
      items: [
        {
          id: "dm-1",
          ticket_id: "TKT-101",
          author_type: "member",
          body: "请查看这张工单并开始处理。",
          status: "complete",
          created_at: "2026-12-24T10:00:00Z",
          updated_at: "2026-12-24T10:00:00Z",
        },
        {
          id: "dm-2",
          ticket_id: "TKT-101",
          author_type: "agent",
          author_agent_id: "agent-1",
          body: "最新一条回复",
          status: "complete",
          created_at: "2026-12-24T10:00:01Z",
          updated_at: "2026-12-24T10:00:01Z",
        },
      ],
      agents: [{ id: "agent-1", name: "需求澄清专家" }],
      configured: true,
    });
    const scrollTops = new WeakMap<Element, number>();
    const scrollHeightDescriptor = Object.getOwnPropertyDescriptor(
      Element.prototype,
      "scrollHeight",
    );
    const clientHeightDescriptor = Object.getOwnPropertyDescriptor(
      Element.prototype,
      "clientHeight",
    );
    const scrollTopDescriptor = Object.getOwnPropertyDescriptor(
      Element.prototype,
      "scrollTop",
    );
    const isDiscussionScroll = (el: Element) =>
      (el as HTMLElement).hasAttribute?.("data-discussion-scroll");
    Object.defineProperty(Element.prototype, "scrollHeight", {
      configurable: true,
      get(this: Element) {
        return isDiscussionScroll(this) ? 1200 : 0;
      },
    });
    Object.defineProperty(Element.prototype, "clientHeight", {
      configurable: true,
      get(this: Element) {
        return isDiscussionScroll(this) ? 400 : 0;
      },
    });
    Object.defineProperty(Element.prototype, "scrollTop", {
      configurable: true,
      get(this: Element) {
        return scrollTops.get(this) ?? 0;
      },
      set(this: Element, value: number) {
        const max = isDiscussionScroll(this) ? 800 : 0;
        scrollTops.set(this, Math.max(0, Math.min(value, max)));
      },
    });
    try {
      renderPage(<TicketDetailPage ticketId="TKT-101" />, "/tickets/TKT-101");
      fireEvent.click(screen.getByRole("button", { name: "Open chat" }));
      const chatWindow = await screen.findByRole("region", { name: "Chat" });
      await waitFor(() => {
        expect(within(chatWindow).getByText("最新一条回复")).toBeInTheDocument();
      });
      const scroll = chatWindow.querySelector(
        "[data-discussion-scroll]",
      ) as HTMLElement;
      await waitFor(() => {
        expect(scroll.scrollTop).toBe(800);
      });
    } finally {
      getSpy.mockRestore();
      if (scrollHeightDescriptor) {
        Object.defineProperty(Element.prototype, "scrollHeight", scrollHeightDescriptor);
      }
      if (clientHeightDescriptor) {
        Object.defineProperty(Element.prototype, "clientHeight", clientHeightDescriptor);
      }
      if (scrollTopDescriptor) {
        Object.defineProperty(Element.prototype, "scrollTop", scrollTopDescriptor);
      }
    }
  });

  it("shows the conversation outline minimap for a multi-turn discussion", async () => {
    const message = (
      id: string,
      authorType: "member" | "agent",
      body: string,
      minute: number,
    ) => ({
      id,
      ticket_id: "TKT-101",
      author_type: authorType,
      body,
      status: "complete" as const,
      created_at: `2026-12-24T10:0${minute}:00Z`,
      updated_at: `2026-12-24T10:0${minute}:00Z`,
    });
    const getSpy = vi.spyOn(ticketApi, "getDiscussion").mockResolvedValue({
      items: [
        message("dm-1", "member", "第一轮问题", 0),
        message("dm-2", "agent", "第一轮回答", 1),
        message("dm-3", "member", "第二轮问题", 2),
        message("dm-4", "agent", "第二轮回答", 3),
        message("dm-5", "member", "第三轮问题", 4),
      ],
      agents: [{ id: "agent-1", name: "需求澄清专家" }],
      configured: true,
    });
    try {
      renderPage(<TicketDetailPage ticketId="TKT-101" />, "/tickets/TKT-101");
      fireEvent.click(screen.getByRole("button", { name: "Open chat" }));
      const chatWindow = await screen.findByRole("region", { name: "Chat" });
      await waitFor(() => {
        expect(
          chatWindow.querySelector('[data-slot="chat-turn-minimap"]'),
        ).not.toBeNull();
      });
      const minimap = chatWindow.querySelector(
        '[data-slot="chat-turn-minimap"]',
      ) as HTMLElement;
      expect(minimap.className).toContain("flex");
      expect(chatWindow.querySelector('[data-turn-anchor="dm-3"]')).not.toBeNull();

      const secondTurn = within(chatWindow).getByRole("button", {
        name: "2. 第二轮问题",
      });
      fireEvent.focus(secondTurn);
      expect(
        within(chatWindow).getByText("Conversation · 3 turns"),
      ).toBeInTheDocument();
      fireEvent.click(secondTurn);
    } finally {
      getSpy.mockRestore();
    }
  });
});

describe("ticket settings page", () => {
  it("shows agent runtime first and requirements second under settings", () => {
    renderPage(<TicketsSettingsPage />, "/tickets/settings");
    const sidebar = document.querySelector('[data-mc="sidebar"]') as HTMLElement;
    const runtime = within(sidebar).getByRole("link", { name: "Agent runtime" });
    const requirements = within(sidebar).getByRole("link", {
      name: "Requirements",
    });
    expect(runtime).toHaveAttribute("href", "/tickets/settings?tab=runtime");
    expect(runtime).toHaveAttribute("aria-current", "page");
    expect(requirements).toHaveAttribute(
      "href",
      "/tickets/settings?tab=requirements",
    );
    expect(requirements).not.toHaveAttribute("aria-current", "page");
    expect(within(sidebar).getAllByText("Settings").length).toBeGreaterThan(0);
    const rail = document.querySelector('[data-mc="app-rail"]') as HTMLElement;
    const railSettings = within(rail).getByRole("link", { name: "Settings" });
    expect(railSettings).toHaveAttribute("aria-current", "page");
    expect(railSettings.className).toContain("size-8");
    expect(railSettings.className).not.toContain("size-12");
    expect(
      screen.getByRole("heading", { name: "Agent runtime" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("combobox", { name: "Ticket agent" }),
    ).not.toBeInTheDocument();
  });

  it("refreshes agent settings and owner permission from the API on mount", async () => {
    replaceTicketAgentSettings({
      workspaceId: "",
      allowlist: [],
      actorUserId: "",
      canManage: false,
      workspaces: [],
      members: [],
      agents: [],
    });
    const getSpy = vi.spyOn(ticketApi, "getAgentSettings").mockResolvedValue({
      workspace_id: "ws-1",
      workspace_name: "tvc_v0",
      allowlist: ["agent-1"],
      default_agent_id: "agent-1",
      requirement_collector_agent_id: "agent-1",
      actor_user_id: "user-1",
      actor_name: "Alfred",
      actor_email: "alfred@example.com",
      can_manage: true,
      workspaces: [{ id: "ws-1", name: "tvc_v0", slug: "tvc-v0" }],
      members: [{ user_id: "user-1", name: "Alfred", email: "alfred@example.com" }],
      agents: [{ id: "agent-1", name: "需求澄清专家" }],
    });
    try {
      renderPage(<TicketsSettingsPage />, "/tickets/settings");
      expect(
        await screen.findByRole("button", { name: "Save" }),
      ).toBeInTheDocument();
      expect(
        screen.queryByText(
          "Only ticket owners or admins can change agent settings.",
        ),
      ).not.toBeInTheDocument();
      expect(await screen.findByText("需求澄清专家")).toBeInTheDocument();
    } finally {
      getSpy.mockRestore();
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
        {
          id: "agent-1",
          name: "需求澄清专家",
          description: "需求澄清",
          avatarUrl: "/api/agent-avatars/v1/585.png",
        },
        { id: "agent-2", name: "业务咖", description: "业务分析" },
      ],
    });
    const updateSpy = vi
      .spyOn(ticketApi, "updateAgentSettings")
      .mockResolvedValue(dto);
    try {
      renderPage(<TicketsSettingsPage />, "/tickets/settings");
      expect(
        screen.getByRole("heading", { name: "Agent runtime" }),
      ).toBeInTheDocument();
      expect(screen.getByText("需求澄清专家")).toBeInTheDocument();
      expect(
        document.querySelector(
          'img[src="/api/agent-avatars/v1/585.png"]',
        ),
      ).toBeInTheDocument();
      expect(screen.queryByText("agent-1")).not.toBeInTheDocument();
      expect(screen.queryByText("agent-2")).not.toBeInTheDocument();
      const save = screen.getByRole("button", { name: "Save" });
      expect(save).toBeDisabled();
      fireEvent.click(screen.getByText("业务咖"));
      expect(save).toBeEnabled();
      fireEvent.click(save);
      await waitFor(() => {
        expect(updateSpy).toHaveBeenCalledWith({
          workspace_id: "ws-1",
          allowlist: ["agent-1", "agent-2"],
          default_agent_id: "",
          requirement_collector_agent_id: "",
          actor_user_id: "user-1",
        });
      });
    } finally {
      updateSpy.mockRestore();
    }
  });

  it("selects and saves a default ticket agent", async () => {
    const initial = {
      workspaceId: "ws-1",
      workspaceName: "tvc_v0",
      allowlist: ["agent-1", "agent-2"],
      actorUserId: "user-1",
      actorName: "Alfred",
      actorEmail: "alfred@example.com",
      canManage: true,
      workspaces: [{ id: "ws-1", name: "tvc_v0", slug: "tvc-v0" }],
      members: [
        { userId: "user-1", name: "Alfred", email: "alfred@example.com" },
      ],
      agents: [
        { id: "agent-1", name: "需求澄清专家", description: "需求澄清" },
        {
          id: "agent-2",
          name: "业务咖",
          description: "业务分析",
          avatarUrl: "/api/agent-avatars/v1/586.png",
        },
      ],
    };
    replaceTicketAgentSettings(initial);
    const dto = {
      workspace_id: "ws-1",
      workspace_name: "tvc_v0",
      allowlist: ["agent-1", "agent-2"],
      default_agent_id: "agent-2",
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
    const updateSpy = vi
      .spyOn(ticketApi, "updateAgentSettings")
      .mockResolvedValue(dto);
    try {
      renderPage(<TicketsSettingsPage />, "/tickets/settings", "tab=requirements");
      expect(
        screen.getByRole("heading", { name: "Requirements" }),
      ).toBeInTheDocument();
      const save = screen.getByRole("button", { name: "Save" });
      expect(save).toBeDisabled();
      const user = userEvent.setup();
      await user.click(
        screen.getByRole("combobox", { name: "Ticket agent" }),
      );
      const option = await screen.findByRole("option", { name: "业务咖" });
      expect(
        option.querySelector('img[src="/api/agent-avatars/v1/586.png"]'),
      ).toBeInTheDocument();
      await user.click(option);
      expect(save).toBeEnabled();
      fireEvent.click(save);
      await waitFor(() => {
        expect(updateSpy).toHaveBeenCalledWith({
          workspace_id: "ws-1",
          allowlist: ["agent-1", "agent-2"],
          default_agent_id: "agent-2",
          requirement_collector_agent_id: "",
          actor_user_id: "user-1",
        });
      });
    } finally {
      updateSpy.mockRestore();
    }
  });

  it("selects and saves a single requirement collector agent", async () => {
    const initial = {
      workspaceId: "ws-1",
      workspaceName: "tvc_v0",
      allowlist: ["agent-1", "agent-2"],
      defaultAgentId: "agent-1",
      actorUserId: "user-1",
      actorName: "Alfred",
      actorEmail: "alfred@example.com",
      canManage: true,
      workspaces: [{ id: "ws-1", name: "tvc_v0", slug: "tvc-v0" }],
      members: [
        { userId: "user-1", name: "Alfred", email: "alfred@example.com" },
      ],
      agents: [
        { id: "agent-1", name: "需求澄清专家", description: "需求澄清" },
        { id: "agent-2", name: "业务咖", description: "业务分析" },
      ],
    };
    replaceTicketAgentSettings(initial);
    const dto = {
      workspace_id: "ws-1",
      workspace_name: "tvc_v0",
      allowlist: ["agent-1", "agent-2"],
      default_agent_id: "agent-1",
      requirement_collector_agent_id: "agent-2",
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
    const updateSpy = vi
      .spyOn(ticketApi, "updateAgentSettings")
      .mockResolvedValue(dto);
    try {
      renderPage(<TicketsSettingsPage />, "/tickets/settings", "tab=requirements");
      const save = screen.getByRole("button", { name: "Save" });
      expect(save).toBeDisabled();
      const user = userEvent.setup();
      await user.click(
        screen.getByRole("combobox", { name: "Requirement collector agent" }),
      );
      const option = await screen.findByRole("option", { name: "业务咖" });
      await user.click(option);
      expect(
        screen.getByRole("combobox", { name: "Requirement collector agent" }),
      ).toHaveTextContent("业务咖");
      expect(save).toBeEnabled();
      fireEvent.click(save);
      await waitFor(() => {
        expect(updateSpy).toHaveBeenCalledWith({
          workspace_id: "ws-1",
          allowlist: ["agent-1", "agent-2"],
          default_agent_id: "agent-1",
          requirement_collector_agent_id: "agent-2",
          actor_user_id: "user-1",
        });
      });
    } finally {
      updateSpy.mockRestore();
    }
  });
});
