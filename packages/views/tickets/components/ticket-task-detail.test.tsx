import type { ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { WorkspaceSlugProvider } from "@multica/core/paths";
import { NavigationProvider, type NavigationAdapter } from "../../navigation";
import { renderWithI18n } from "../../test/i18n";
import { TicketTaskDetail } from "./ticket-task-detail";

const mocks = vi.hoisted(() => {
  const todoEntry = {
    id: "status-todo",
    workspace_id: "ws-1",
    key: "todo",
    name: "Todo",
    description: "",
    category: "unstarted",
    color: "#999999",
    is_system: true,
    position: 1,
    archived_at: null,
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
  };
  const inProgressEntry = {
    ...todoEntry,
    id: "status-in-progress",
    key: "in_progress",
    name: "In Progress",
    category: "started",
    position: 2,
  };
  const doneEntry = {
    ...todoEntry,
    id: "status-done",
    key: "done",
    name: "Done",
    category: "done",
    position: 3,
  };
  const statuses = [todoEntry, inProgressEntry, doneEntry];
  const issue = {
    id: "issue-1",
    workspace_id: "ws-1",
    number: 3,
    identifier: "TVCV-3",
    title: "Checkout regression",
    description: "Fix **checkout** flow",
    status: "in_progress",
    status_category: "started",
    priority: "high",
    assignee_type: "agent",
    assignee_id: "agent-1",
    creator_type: "member",
    creator_id: "u-1",
    parent_issue_id: null,
    project_id: "p-1",
    position: 0,
    stage: null,
    start_date: null,
    due_date: "2026-12-25",
    metadata: {},
    properties: {},
    labels: [],
    created_at: "2026-12-20T10:00:00Z",
    updated_at: "2026-12-24T10:00:00Z",
    revision: 1,
  };
  return {
    issue,
    statuses,
    updateIssue: vi.fn().mockResolvedValue(issue),
    createComment: vi.fn().mockResolvedValue({ id: "comment-new" }),
    timeline: [
      {
        type: "comment",
        id: "comment-1",
        actor_type: "member",
        actor_id: "u-1",
        actor_name: "Alice",
        content: "Please retest checkout.",
        comment_type: "comment",
        created_at: "2026-12-24T10:00:00Z",
        attachments: [],
      },
      {
        type: "activity",
        id: "activity-1",
        actor_type: "agent",
        actor_id: "agent-1",
        actor_name: "需求澄清专家",
        action: "status_changed",
        details: { from: "todo", to: "in_progress" },
        created_at: "2026-12-24T10:05:00Z",
      },
    ],
    children: [
      {
        id: "child-1",
        identifier: "TVCV-2",
        title: "Fix user info endpoint",
        status: "todo",
        priority: "high",
        assignee_type: null,
        assignee_id: null,
        parent_issue_id: "issue-1",
        project_id: "p-1",
        stage: null,
      },
    ],
    tasks: [
      {
        id: "task-1",
        agent_id: "agent-1",
        status: "completed",
        created_at: "2026-12-24T10:00:00Z",
      },
    ],
    members: [
      {
        id: "member-1",
        workspace_id: "ws-1",
        user_id: "u-1",
        role: "member",
        created_at: "2026-01-01T00:00:00Z",
        name: "Alice",
        email: "alice@example.com",
        avatar_url: null,
      },
    ],
    agents: [
      {
        id: "agent-1",
        workspace_id: "ws-1",
        name: "需求澄清专家",
        avatar_url: null,
        archived_at: null,
      },
    ],
    projects: [{ id: "p-1", title: "Auto Marketing" }],
    ticket: {
      id: "ticket-1",
      ticketNumber: "TKT-269",
      title: "User info endpoint returns 404",
    },
  };
});

vi.mock("@multica/core/auth", () => ({
  useAuthStore: (
    selector: (state: {
      user: { id: string; name: string; email: string };
      isLoading: boolean;
    }) => unknown,
  ) =>
    selector({
      user: { id: "u-1", name: "Alice", email: "alice@example.com" },
      isLoading: false,
    }),
}));

vi.mock("@multica/core/hooks", () => ({
  useWorkspaceId: () => "ws-1",
}));

vi.mock("@multica/core/issues", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@multica/core/issues")>();
  return {
    ...actual,
    useCanonicalIssue: () => ({
      canonicalId: mocks.issue.id,
      issue: mocks.issue,
      isResolving: false,
      notFound: false,
      loadFailed: false,
      isRetrying: false,
      retry: vi.fn(),
      hasLoaded: true,
    }),
    useIssueRealtimeFallbackPolling: () => {},
    useUpdateIssue: () => ({
      mutateAsync: mocks.updateIssue,
      isPending: false,
    }),
    useCreateComment: () => ({
      mutateAsync: mocks.createComment,
      isPending: false,
    }),
    issueTimelineOptions: () => ({
      queryKey: ["test-task-timeline"],
      queryFn: async () => mocks.timeline,
    }),
    issueTasksOptions: () => ({
      queryKey: ["test-task-runs"],
      queryFn: async () => mocks.tasks,
    }),
    childIssuesOptions: () => ({
      queryKey: ["test-task-children"],
      queryFn: async () => mocks.children,
    }),
    issueAttachmentsOptions: () => ({
      queryKey: ["test-task-attachments"],
      queryFn: async () => [],
    }),
  };
});

vi.mock("@multica/core/issue-statuses", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@multica/core/issue-statuses")>();
  const byKey = new Map(mocks.statuses.map((entry) => [entry.key, entry]));
  const catalog = {
    statuses: mocks.statuses,
    activeStatuses: mocks.statuses,
    categoryOf: (key: string) => byKey.get(key)?.category ?? "unstarted",
    labelOf: (key: string) => byKey.get(key)?.name ?? key,
    entryOf: (key: string) => byKey.get(key),
    colorOf: () => null,
    iconOf: () => null,
    inCategory: () => [],
    isParked: () => false,
    isLoaded: true,
    isPending: false,
    isError: false,
    retry: () => {},
    hasCustomStatuses: false,
  };
  return { ...actual, useIssueStatuses: () => catalog };
});

vi.mock("@multica/core/issue-workflows/hooks", () => ({
  useProjectWithWorkflow: () => ({
    project: mocks.projects[0],
    workflow: null,
    defaultWorkflow: null,
  }),
}));

vi.mock("@multica/core/projects/queries", () => ({
  projectListOptions: () => ({
    queryKey: ["test-projects"],
    queryFn: async () => mocks.projects,
  }),
}));

vi.mock("@multica/core/workspace/queries", () => ({
  memberListOptions: () => ({
    queryKey: ["test-members"],
    queryFn: async () => mocks.members,
  }),
  agentListOptions: () => ({
    queryKey: ["test-agents"],
    queryFn: async () => mocks.agents,
  }),
  squadListOptions: () => ({
    queryKey: ["test-squads"],
    queryFn: async () => [],
  }),
}));

vi.mock("@multica/ui/components/common/tooltip-hint", () => ({
  TooltipHint: ({ children }: { children: ReactNode }) => <>{children}</>,
}));

vi.mock("../../editor", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../editor")>();
  const React = await import("react");
  const MockContentEditor = React.forwardRef(function MockContentEditor(
    props: {
      defaultValue?: string;
      ariaLabel?: string;
      onUpdate?: (markdown: string, baseMarkdown: string) => void;
      onReady?: () => void;
    },
    ref,
  ) {
    const [value, setValue] = React.useState(props.defaultValue ?? "");
    React.useImperativeHandle(ref, () => ({
      getMarkdown: () => value,
      focus: () => {},
      focusAtCoords: () => {},
      focusAtAnchor: () => {},
    }) as never);
    React.useEffect(() => {
      props.onReady?.();
      // eslint-disable-next-line react-hooks/exhaustive-deps -- fire once on mount like the real editor
    }, []);
    return React.createElement("textarea", {
      "aria-label": props.ariaLabel,
      value,
      onChange: (event: React.ChangeEvent<HTMLTextAreaElement>) => {
        const next = event.target.value;
        setValue(next);
        props.onUpdate?.(next, props.defaultValue ?? "");
      },
    });
  });
  return {
    ...actual,
    ContentEditor: MockContentEditor,
    useEditorUpload: () => ({ uploadWithToast: vi.fn() }),
  };
});

function makeNavigation(): NavigationAdapter {
  return {
    pathname: "/tickets/tasks/TVCV-3",
    searchParams: new URLSearchParams(),
    hash: "",
    push: vi.fn(),
    replace: vi.fn(),
    back: vi.fn(),
    getShareableUrl: (path: string) => `http://localhost${path}`,
  };
}

function renderDetail() {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  });
  return renderWithI18n(
    <QueryClientProvider client={queryClient}>
      <WorkspaceSlugProvider slug="tvc-v2">
        <NavigationProvider value={makeNavigation()}>
          <TicketTaskDetail
            taskId="TVCV-3"
            ticket={mocks.ticket as never}
            mode="page"
          />
        </NavigationProvider>
      </WorkspaceSlugProvider>
    </QueryClientProvider>,
  );
}

describe("TicketTaskDetail", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("renders its own ticket task detail layout from the issue data source", async () => {
    const { container } = renderDetail();

    expect(screen.getByTestId("ticket-task-detail")).toHaveAttribute(
      "data-task-detail",
      "independent",
    );
    expect(container.querySelector('[data-mc="issue-detail"]')).toBeNull();

    expect(await screen.findByText("Please retest checkout.")).toBeInTheDocument();
    expect(
      await screen.findByText(/changed status from Todo to In progress/),
    ).toBeInTheDocument();
    expect(screen.getAllByText("需求澄清专家").length).toBeGreaterThan(0);
    expect(screen.getByText("Completed")).toBeInTheDocument();
    expect(screen.getByText("Execution log")).toBeInTheDocument();
    expect(screen.getAllByText("Auto Marketing").length).toBeGreaterThan(0);
    expect(screen.getByRole("link", { name: /TVCV-2/ })).toHaveAttribute(
      "href",
      "/tickets/tasks/TVCV-2",
    );
    const header = container.querySelector(
      '[data-mc="task-detail-header"]',
    ) as HTMLElement;
    expect(within(header).getByRole("link", { name: "TKT-269" })).toHaveAttribute(
      "href",
      "/tickets/TKT-269",
    );
    expect(screen.queryByText(/Ticket · TKT-269/)).toBeNull();
  });

  it("edits the description inline through the issue update mutation", async () => {
    renderDetail();
    const description = await screen.findByRole("button", {
      name: "Description",
    });
    fireEvent.click(description);
    const editor = await screen.findByRole("textbox", { name: "Description" });
    fireEvent.change(editor, { target: { value: "Updated checkout notes" } });
    expect(mocks.updateIssue).not.toHaveBeenCalled();
    fireEvent.click(await screen.findByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(mocks.updateIssue).toHaveBeenCalledWith({
        id: "issue-1",
        description: "Updated checkout notes",
        description_base: "Fix **checkout** flow",
      });
    });
  });
});
