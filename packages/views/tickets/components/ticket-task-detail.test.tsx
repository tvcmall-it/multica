// @vitest-environment jsdom
import type { ReactNode } from "react";
import { fireEvent, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { WorkspaceSlugProvider } from "@multica/core/paths";
import { NavigationProvider, type NavigationAdapter } from "../../navigation";
import { renderWithI18n } from "../../test/i18n";
import { TicketTaskDetail } from "./ticket-task-detail";

const mocks = vi.hoisted(() => ({
  issue: {
    id: "issue-1",
    identifier: "TVCV-3",
    title: "Checkout regression",
  },
  retry: vi.fn(),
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
      retry: mocks.retry,
    }),
  };
});

vi.mock("../../issues/components", () => ({
  IssueDetail: ({
    issueId,
    leadingAction,
    onDelete,
  }: {
    issueId: string;
    leadingAction?: ReactNode;
    onDelete?: () => void;
  }) => (
    <div data-testid="original-issue-detail" data-issue-id={issueId}>
      {leadingAction}
      <button type="button" onClick={onDelete}>
        Delete issue
      </button>
    </div>
  ),
}));

vi.mock("../../modals/registry", async () => {
  const { useWorkspaceSlug } = await import("@multica/core/paths");
  return {
    ModalRegistry: () => {
      const slug = useWorkspaceSlug();
      return (
        <div data-testid="modal-registry" data-workspace-slug={slug ?? ""} />
      );
    },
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

function renderDetail(props: {
  mode?: "page" | "preview";
  onClose?: () => void;
} = {}) {
  return renderWithI18n(
    <WorkspaceSlugProvider slug="tvc-v2">
      <NavigationProvider value={makeNavigation()}>
        <TicketTaskDetail taskId="TVCV-3" {...props} />
      </NavigationProvider>
    </WorkspaceSlugProvider>,
  );
}

describe("TicketTaskDetail", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("embeds the original IssueDetail for the canonical issue", () => {
    renderDetail();

    expect(screen.getByTestId("ticket-task-detail")).toHaveAttribute(
      "data-task-detail",
      "embedded-issue",
    );
    expect(screen.getByTestId("original-issue-detail")).toHaveAttribute(
      "data-issue-id",
      "issue-1",
    );
    expect(screen.getByTestId("modal-registry")).toHaveAttribute(
      "data-workspace-slug",
      "tvc-v2",
    );
    expect(screen.getByRole("button", { name: "All tasks" })).toHaveAttribute(
      "href",
      "/tickets/tasks",
    );
  });

  it("uses close and open-full-page actions in preview mode", () => {
    const onClose = vi.fn();
    renderDetail({ mode: "preview", onClose });

    fireEvent.click(screen.getByRole("button", { name: "Close preview" }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(
      screen.getByRole("link", { name: "Open full page" }),
    ).toHaveAttribute("href", "/tickets/tasks/TVCV-3");
  });
});
