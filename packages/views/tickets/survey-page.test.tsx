import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { SurveyPage } from "./survey-page";

const survey = {
  followup_id: "f-1",
  ticket_id: "t-1",
  ticket_number: "REQ-101",
  ticket_title: "业务报表优化",
  tbp_name: "Alice",
  template_version: "v1",
  expires_at: "2027-01-01T00:00:00Z",
};

function mockFetch() {
  return vi.fn((input: RequestInfo | URL, _init?: RequestInit) => {
    const url = String(input);
    if (url.endsWith("/responses")) {
      return Promise.resolve(new Response(JSON.stringify({ status: "received" }), { status: 201 }));
    }
    return Promise.resolve(new Response(JSON.stringify(survey), { status: 200 }));
  });
}

describe("SurveyPage", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", mockFetch());
  });

  it("renders the token context as read-only output without editable fixed fields", async () => {
    render(<SurveyPage token="survey-token" />);
    expect(await screen.findByText("REQ-101")).toBeInTheDocument();
    expect(screen.getByText("业务报表优化")).toBeInTheDocument();
    expect(screen.getByText("Alice")).toBeInTheDocument();
    expect(screen.queryByDisplayValue("REQ-101")).not.toBeInTheDocument();
    expect(screen.queryByRole("textbox", { name: /需求工单|需求工单标题|负责 TBP/ })).not.toBeInTheDocument();
  });

  it("validates required answers before submitting", async () => {
    render(<SurveyPage token="survey-token" />);
    await screen.findByText("REQ-101");
    fireEvent.click(screen.getByRole("button", { name: "提交问卷" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("请选择问题1");
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("submits radio, star and text answers without fixed fields", async () => {
    const request = vi.fn(mockFetch());
    vi.stubGlobal("fetch", request);
    render(<SurveyPage token="survey-token" />);
    await screen.findByText("REQ-101");

    fireEvent.click(screen.getByRole("radio", { name: "完全解决" }));
    fireEvent.click(screen.getByRole("radio", { name: "超预期" }));
    fireEvent.change(screen.getByRole("textbox", { name: "具体价值说明" }), { target: { value: "减少了人工核对时间" } });
    fireEvent.click(screen.getByRole("radio", { name: "5 星" }));
    fireEvent.click(screen.getByRole("radio", { name: "有" }));
    fireEvent.change(screen.getByRole("textbox", { name: "优化建议" }), { target: { value: "增加上线前通知" } });
    fireEvent.click(screen.getByRole("button", { name: "提交问卷" }));

    await waitFor(() => expect(screen.getByText("提交成功")).toBeInTheDocument());
    const responseCall = request.mock.calls.find(([input]) => String(input).endsWith("/responses"));
    expect(responseCall).toBeDefined();
    const payload = JSON.parse(String((responseCall?.[1] as RequestInit).body));
    expect(payload).toEqual({
      q04_resolution: "resolved",
      q05_value: "above",
      q06_value_detail: "减少了人工核对时间",
      q07_experience: 5,
      q08_optimization: "yes",
      q09_suggestion: "增加上线前通知",
    });
    expect(payload.q01).toBeUndefined();
    expect(payload.ticket_title).toBeUndefined();
  });

  it("shows a retryable error when response submission fails", async () => {
    const request = vi.fn((input: RequestInfo | URL, _init?: RequestInit) => {
      if (String(input).endsWith("/responses")) {
        return Promise.resolve(new Response("upstream failed", { status: 502 }));
      }
      return Promise.resolve(new Response(JSON.stringify(survey), { status: 200 }));
    });
    vi.stubGlobal("fetch", request);
    render(<SurveyPage token="survey-token" />);
    await screen.findByText("REQ-101");
    fireEvent.click(screen.getByRole("radio", { name: "完全解决" }));
    fireEvent.click(screen.getByRole("radio", { name: "超预期" }));
    fireEvent.click(screen.getByRole("radio", { name: "4 星" }));
    fireEvent.click(screen.getByRole("radio", { name: "没有" }));
    fireEvent.click(screen.getByRole("button", { name: "提交问卷" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("提交失败");
    expect(screen.getByRole("button", { name: "提交问卷" })).toBeEnabled();
  });
});