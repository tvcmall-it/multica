import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { InitialAvatar } from "./labels";

describe("InitialAvatar", () => {
  it("renders the Multica user avatar image when an avatar URL is provided", () => {
    const { container } = render(
      <InitialAvatar
        name="刘德华"
        avatarUrl="https://static-legacy.dingtalk.com/avatar.png"
      />,
    );
    const img = container.querySelector("img");
    expect(img).not.toBeNull();
    expect(img!.tagName).toBe("IMG");
    expect(img).toHaveAttribute("src", "https://static-legacy.dingtalk.com/avatar.png");
  });

  it("falls back to initials when the avatar image fails to load", () => {
    const { container } = render(
      <InitialAvatar
        name="刘德华"
        avatarUrl="https://example.com/broken.png"
      />,
    );
    fireEvent.error(container.querySelector("img")!);
    expect(screen.getByText("刘")).toBeInTheDocument();
  });
});
