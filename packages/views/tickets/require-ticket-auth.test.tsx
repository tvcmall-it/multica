import { render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const auth = vi.hoisted(() => ({
  user: { id: "user-1", name: "林可", email: "linke@example.com" } as const,
}));
const hydrate = vi.hoisted(() => vi.fn());
const nav = vi.hoisted(() => ({
  pathname: "/tickets",
  searchParams: new URLSearchParams(),
}));

vi.mock("@multica/core/auth", () => ({
  useAuthStore: (
    selector: (state: { user: typeof auth.user; isLoading: boolean }) => unknown,
  ) => selector({ user: auth.user, isLoading: false }),
}));
vi.mock("../navigation", () => ({
  useNavigation: () => ({
    pathname: nav.pathname,
    searchParams: nav.searchParams,
    replace: vi.fn(),
  }),
}));
vi.mock("./api-sync", () => ({
  hydrateTicketDataFromApi: hydrate,
  watchTicketEvents: () => () => {},
}));

import { RequireTicketAuth } from "./require-ticket-auth";

describe("RequireTicketAuth ticket scope hydration", () => {
  beforeEach(() => {
    hydrate.mockReset();
    hydrate.mockResolvedValue(true);
    nav.pathname = "/tickets";
    nav.searchParams = new URLSearchParams();
  });

  it("passes the URL scope to the backend hydration query", async () => {
    nav.searchParams = new URLSearchParams("scope=mine");
    render(
      <RequireTicketAuth>
        <div>ticket content</div>
      </RequireTicketAuth>,
    );
    await waitFor(() => {
      expect(hydrate).toHaveBeenCalledWith(true, false, "mine");
    });
    expect(await screen.findByText("ticket content")).toBeInTheDocument();
  });

  it("uses the submitted scope and falls back to all outside scoped ticket lists", async () => {
    nav.searchParams = new URLSearchParams("scope=submitted");
    const view = render(
      <RequireTicketAuth>
        <div>submitted content</div>
      </RequireTicketAuth>,
    );
    await waitFor(() => {
      expect(hydrate).toHaveBeenCalledWith(true, false, "submitted");
    });
    view.unmount();

    hydrate.mockClear();
    nav.pathname = "/tickets/TKT-1";
    nav.searchParams = new URLSearchParams("scope=mine");
    render(
      <RequireTicketAuth>
        <div>detail content</div>
      </RequireTicketAuth>,
    );
    await waitFor(() => {
      expect(hydrate).toHaveBeenCalledWith(true, false, undefined);
    });
  });
});
