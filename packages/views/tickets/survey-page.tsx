"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type MouseEvent,
  type ReactNode,
} from "react";
import { Button } from "@multica/ui/components/ui/button";
import { TooltipHint } from "@multica/ui/components/common/tooltip-hint";
import { CheckCircle2, FileText, Star } from "@multica/ui/icons";
import { cn } from "@multica/ui/lib/utils";
import { useT } from "../i18n";
import { useOptionalNavigation } from "../navigation";
import { InitialAvatar } from "./labels";
import { ticketPaths } from "./routes";

type SurveyContext = {
  followup_id: string;
  ticket_id: string;
  ticket_number?: string;
  ticket_title?: string;
  tbp_name?: string;
  tbp_avatar_url?: string;
  launched_at?: string;
  template_version: string;
  expires_at: string;
  status?: "pending" | "completed";
  completed_at?: string | null;
};

type SurveyAnswers = {
  q04_resolution: string;
  q05_value: string;
  q06_value_detail: string;
  q07_experience: number;
  q08_optimization: string;
  q09_suggestion: string;
};

const emptyAnswers: SurveyAnswers = {
  q04_resolution: "",
  q05_value: "",
  q06_value_detail: "",
  q07_experience: 0,
  q08_optimization: "",
  q09_suggestion: "",
};

const fieldClass =
  "min-h-28 w-full resize-y rounded-lg border border-border bg-background px-3.5 py-2.5 text-body leading-relaxed text-foreground outline-none transition-colors duration-150 ease-ui-out placeholder:text-muted-foreground hover:border-foreground/20 focus-visible:border-brand/50 focus-visible:ring-2 focus-visible:ring-brand/15 motion-reduce:transition-none";

export function SurveyPage({ token, inline = false, onSubmitted }: { token: string; inline?: boolean; onSubmitted?: () => void }) {
  const { t } = useT("tickets");
  const navigation = useOptionalNavigation();
  const [context, setContext] = useState<SurveyContext | null>(null);
  const [answers, setAnswers] = useState<SurveyAnswers>(emptyAnswers);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [error, setError] = useState("");

  const label = useCallback(
    (key: string, fallback: string) =>
      (t as unknown as (path: string, options?: unknown) => string)(key, { defaultValue: fallback }),
    [t],
  );

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");
    void fetch("/api/tickets/v1/surveys/" + encodeURIComponent(token), {
      headers: { Accept: "application/json" },
    })
      .then(async (response) => {
        if (!response.ok) throw new Error(await response.text());
        return (await response.json()) as SurveyContext;
      })
      .then((value) => {
        if (active) {
          setContext(value);
          setSubmitted(value.status === "completed");
        }
      })
      .catch(() => {
        if (active) setError(label("survey.load_failed", "问卷链接已失效或暂时不可用，请稍后重试。"));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [label, token]);

  const update = <K extends keyof SurveyAnswers>(key: K, value: SurveyAnswers[K]) =>
    setAnswers((current) => ({ ...current, [key]: value }));

  const validationMessage = useMemo(() => {
    if (!answers.q04_resolution) return label("survey.required_resolution", "请选择问题1的解决情况。");
    if (!answers.q05_value) return label("survey.required_value", "请选择问题2的业务价值。");
    if (!answers.q07_experience) return label("survey.required_experience", "请为沟通与体验打分。");
    if (!answers.q08_optimization) return label("survey.required_optimization", "请选择是否有优化空间。");
    return "";
  }, [answers, label]);

  const submit = async () => {
    if (!context || validationMessage) {
      setError(validationMessage);
      return;
    }
    setSubmitting(true);
    setError("");
    try {
      const response = await fetch("/api/tickets/v1/surveys/" + encodeURIComponent(token) + "/responses", {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({
          q04_resolution: answers.q04_resolution,
          q05_value: answers.q05_value,
          q06_value_detail: answers.q06_value_detail,
          q07_experience: answers.q07_experience,
          q08_optimization: answers.q08_optimization,
          q09_suggestion: answers.q09_suggestion,
        }),
      });
      if (!response.ok) throw new Error(await response.text());
      setSubmitted(true);
      onSubmitted?.();
    } catch {
      setError(label("survey.submit_failed", "提交失败，请检查网络后重试。"));
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return (
      <SurveyShell inline={inline}>
        <div className="flex min-h-[36vh] items-center justify-center">
          <div className="flex flex-col items-center gap-3 text-body text-muted-foreground">
            <span className="size-5 animate-spin rounded-full border-2 border-border border-t-brand motion-reduce:animate-none" />
            {label("survey.loading", "正在加载问卷…")}
          </div>
        </div>
      </SurveyShell>
    );
  }

  if (!context) {
    return (
      <SurveyShell inline={inline}>
        <div className="mx-auto max-w-lg rounded-xl border border-destructive/25 bg-destructive/5 px-5 py-8 text-center">
          <p className="text-body text-destructive">
            {error || label("survey.load_failed", "问卷链接已失效或暂时不可用，请稍后重试。")}
          </p>
        </div>
      </SurveyShell>
    );
  }

  if (submitted) {
    return (
      <SurveyShell inline={inline}>
        <div className="mx-auto max-w-xl rounded-2xl border border-success/25 bg-success/5 px-6 py-10 text-center shadow-surface">
          <div className="mx-auto flex size-12 items-center justify-center rounded-full border border-success/20 bg-background text-success">
            <CheckCircle2 className="size-6" />
          </div>
          <p
            className="mt-4 text-caption font-semibold tracking-[0.12em] text-success uppercase"
            data-survey-status="completed"
          >
            {label("survey.completed_status", "已完成")}
          </p>
          <h2 className="mt-1 text-title font-semibold text-foreground">
            {label("survey.success_title", "提交成功")}
          </h2>
          <p className="mt-2 text-body text-muted-foreground">
            {label("survey.success_body", "感谢你的反馈，我们会持续改进服务体验。")}
          </p>
        </div>
      </SurveyShell>
    );
  }

  return (
    <SurveyShell inline={inline}>
      <header className="border-b border-border pb-6">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-card px-2.5 py-1 text-caption font-medium text-muted-foreground">
            <FileText className="size-3.5" />
            {label("survey.brand", "ITBP · PRODUCT")}
          </span>
          <span className="inline-flex items-center rounded-full border border-brand/20 bg-brand/5 px-2.5 py-1 text-caption font-medium text-brand">
            {label("survey.title_tag", "满意度调查")}
          </span>
        </div>
        <div
          data-mc="survey-title-row"
          className="mt-4 flex flex-col gap-1 sm:flex-row sm:flex-wrap sm:items-baseline sm:gap-x-3"
        >
          <h1 className="text-display-sm leading-snug font-semibold text-foreground">
            {label("survey.title", "需求满意度填写表单")}
          </h1>
          <p className="max-w-2xl text-body leading-relaxed text-muted-foreground">
            {label("survey.subtitle", "请根据本次需求交付体验填写反馈。带红色 * 的题目为必填。")}
          </p>
        </div>
      </header>

      <section className="mt-6 overflow-hidden rounded-xl border border-border bg-card/40">
        <div className="flex items-center gap-2 border-b border-border px-4 py-3 text-caption font-medium text-muted-foreground">
          <FileText className="size-3.5" />
          {label("survey.context_title", "需求信息")}
        </div>
        <dl className="grid grid-cols-1 gap-x-6 gap-y-2 px-4 py-3 sm:grid-cols-[auto_minmax(0,1fr)] sm:items-center">
          <MetaField
            label={label("survey.ticket", "需求编号")}
            value={context.ticket_number || context.ticket_id}
            mono
            href={context.ticket_id ? ticketPaths.ticketDetail(context.ticket_id) : undefined}
            onNavigate={
              context.ticket_id && navigation
                ? (event) => {
                    if (
                      event.metaKey ||
                      event.ctrlKey ||
                      event.shiftKey ||
                      event.altKey
                    ) {
                      return;
                    }
                    event.preventDefault();
                    navigation.push(ticketPaths.ticketDetail(context.ticket_id));
                  }
                : undefined
            }
          />
          <MetaField
            label={label("survey.ticket_title", "需求标题")}
            value={context.ticket_title || label("survey.unknown", "未提供")}
            className="min-w-0"
          />
          <MetaField
            label={label("survey.tbp", "负责 ITBP")}
            value={context.tbp_name || label("survey.unknown", "未提供")}
            leading={
              context.tbp_name ? (
                <InitialAvatar
                  name={context.tbp_name}
                  avatarUrl={context.tbp_avatar_url}
                  size="sm"
                  kind="member"
                />
              ) : undefined
            }
          />
          <MetaField label={label("survey.launched_at", "上线时间")} value={context.launched_at || label("survey.unknown", "未提供")} />
        </dl>
      </section>

      <div className="mt-7 space-y-3">
        <div
          data-mc="survey-question-row"
          className="grid gap-3 sm:grid-cols-2"
        >
          <Question number="04" title={label("survey.q04_title", "是否解决业务问题")} hint={label("survey.q04_hint", "这个需求是否解决了你当初提出的业务问题？")} required>
            <Pills ariaLabel={label("survey.q04_title", "是否解决业务问题")} value={answers.q04_resolution} options={[["resolved", "完全解决"], ["partial", "部分解决"], ["unresolved", "未解决"]]} onChange={(value) => update("q04_resolution", value)} />
          </Question>

          <Question number="05" title={label("survey.q05_title", "业务价值")} hint={label("survey.q05_hint", "这个需求为你带来了多少业务价值？")} required>
            <Pills ariaLabel={label("survey.q05_title", "业务价值")} value={answers.q05_value} options={[["above", "超预期"], ["expected", "符合预期"], ["below", "低于预期"]]} onChange={(value) => update("q05_value", value)} />
          </Question>
        </div>

        <Question number="06" title={label("survey.q06_title", "具体价值说明")} hint={label("survey.q06_hint", "如果方便，请补充本次需求带来的具体价值（选填）。")} inlineHint>
          <textarea aria-label={label("survey.q06_title", "具体价值说明")} value={answers.q06_value_detail} onChange={(event) => update("q06_value_detail", event.target.value)} placeholder={label("survey.q06_placeholder", "请输入你的补充说明")} className={fieldClass} />
        </Question>

        <div
          data-mc="survey-question-row-secondary"
          className="grid gap-3 sm:grid-cols-2"
        >
          <Question number="07" title={label("survey.q07_title", "沟通与体验")} hint={label("survey.q07_hint", "对本次ITBP/产品部的沟通、响应和质量体验评价如何？")} required>
            <Stars value={answers.q07_experience} onChange={(value) => update("q07_experience", value)} label={label} />
          </Question>

          <Question number="08" title={label("survey.q08_title", "是否有优化空间")} hint={label("survey.q08_hint", "本次交付是否还有可以优化的地方？")} required>
            <Pills ariaLabel={label("survey.q08_title", "是否有优化空间")} value={answers.q08_optimization} options={[["yes", "有"], ["no", "没有"]]} onChange={(value) => update("q08_optimization", value)} />
          </Question>
        </div>

        <Question number="09" title={label("survey.q09_title", "优化建议")} hint={label("survey.q09_hint", "欢迎留下具体建议，帮助我们做得更好（选填）。")} inlineHint>
          <textarea aria-label={label("survey.q09_title", "优化建议")} value={answers.q09_suggestion} onChange={(event) => update("q09_suggestion", event.target.value)} placeholder={label("survey.q09_placeholder", "请输入你的建议")} className={fieldClass} />
        </Question>
      </div>

      {error && (
        <p role="alert" className="mt-5 rounded-lg border border-destructive/20 bg-destructive/5 px-3.5 py-2.5 text-caption text-destructive">
          {error}
        </p>
      )}

      <footer className="mt-7 flex flex-col gap-3 border-t border-border pt-5 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-caption text-muted-foreground">
          {label(
            "survey.footer_hint",
            "请确认所有必填项后再提交，提交后将记录本次满意度调查结果。",
          )}
        </p>
        <Button
          type="button"
          size="lg"
          onClick={() => void submit()}
          disabled={submitting}
          className="w-full min-w-36 sm:w-auto"
        >
          {submitting ? label("survey.submitting", "提交中…") : label("survey.submit", "提交问卷")}
        </Button>
      </footer>
    </SurveyShell>
  );
}

function SurveyShell({ children, inline = false }: { children: ReactNode; inline?: boolean }) {
  return (
    <main
      className={
        inline
          ? "h-full overflow-y-auto bg-background"
          : "min-h-screen bg-muted/30 px-4 py-8 sm:px-6 sm:py-14"
      }
    >
      <div
        className={
          inline
            ? "mx-auto w-full max-w-[56rem] px-5 py-7 sm:px-8 sm:py-9"
            : "mx-auto w-full max-w-3xl rounded-2xl border border-border bg-card p-5 shadow-surface sm:p-9"
        }
      >
        {children}
      </div>
    </main>
  );
}

function MetaField({
  label,
  value,
  mono = false,
  href,
  onNavigate,
  leading,
  className,
}: {
  label: string;
  value: string;
  mono?: boolean;
  href?: string;
  onNavigate?: (event: MouseEvent<HTMLAnchorElement>) => void;
  leading?: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("flex min-w-0 shrink-0 items-center gap-1.5", className)}>
      <dt className="shrink-0 text-caption text-muted-foreground">
        <span>{label}</span>
        <span aria-hidden="true" className="ml-0.5">
          :
        </span>
      </dt>
      <dd
        className={cn(
          "min-w-0 truncate text-body font-medium text-foreground",
          mono && "tabular-nums",
        )}
      >
        <span className="flex min-w-0 items-center gap-1.5">
          {leading && <span className="shrink-0">{leading}</span>}
          <TooltipHint label={value} side="top">
            {href ? (
              <a
                href={href}
                onClick={onNavigate}
                title={value}
                className="block max-w-full truncate rounded-sm text-foreground underline-offset-4 transition-colors hover:text-brand hover:underline focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-ring"
              >
                {value}
              </a>
            ) : (
              <span className="block max-w-full truncate" title={value}>
                {value}
              </span>
            )}
          </TooltipHint>
        </span>
      </dd>
    </div>
  );
}

function Question({
  number,
  title,
  hint,
  required,
  inlineHint = false,
  children,
}: {
  number: string;
  title: string;
  hint: string;
  required?: boolean;
  inlineHint?: boolean;
  children: ReactNode;
}) {
  return (
    <section className="rounded-xl border border-border bg-card/40 px-4 py-4 transition-colors duration-150 ease-ui-out focus-within:border-brand/30 sm:px-5 sm:py-5 motion-reduce:transition-none">
      <div className="flex items-start gap-3">
        <span className="mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-md bg-muted text-micro font-semibold tabular-nums text-muted-foreground">
          {number}
        </span>
        <div className="min-w-0 flex-1">
          <div
            className={cn(
              inlineHint &&
                "flex flex-col gap-1 sm:flex-row sm:flex-wrap sm:items-baseline sm:gap-x-2",
            )}
          >
            <div className="flex flex-wrap items-center gap-1">
              <h2 className="text-body font-medium text-foreground">{title}</h2>
              {required && (
                <span className="text-destructive" aria-label="必填">
                  *
                </span>
              )}
            </div>
            <p
              className={cn(
                "text-caption leading-relaxed text-muted-foreground",
                !inlineHint && "mt-1",
              )}
            >
              {hint}
            </p>
          </div>
          <div className="mt-4">{children}</div>
        </div>
      </div>
    </section>
  );
}

function Pills({
  ariaLabel,
  value,
  options,
  onChange,
}: {
  ariaLabel: string;
  value: string;
  options: [string, string][];
  onChange: (value: string) => void;
}) {
  return (
    <div role="radiogroup" aria-label={ariaLabel} className="flex flex-wrap gap-2">
      {options.map(([optionValue, optionLabel]) => {
        const selected = value === optionValue;
        return (
          <button
            key={optionValue}
            type="button"
            role="radio"
            aria-checked={selected}
            onClick={() => onChange(optionValue)}
            className={cn(
              "inline-flex h-9 items-center justify-center rounded-lg border px-3.5 text-label outline-none transition-colors duration-150 ease-ui-out focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-ring motion-reduce:transition-none",
              selected
                ? "border-brand bg-brand/5 font-medium text-brand shadow-surface"
                : "border-border bg-background text-muted-foreground hover:border-brand/30 hover:bg-accent/40 hover:text-foreground",
            )}
          >
            {optionLabel}
          </button>
        );
      })}
    </div>
  );
}

function Stars({
  value,
  onChange,
  label,
}: {
  value: number;
  onChange: (value: number) => void;
  label: (key: string, fallback: string) => string;
}) {
  const groupLabel = label("survey.q07_title", "沟通与体验");
  const starLabel = (score: number) => label("survey.star_label", `${score} 星`);
  const emptyLabel = label("survey.star_empty", "请选择");
  return (
    <div role="radiogroup" aria-label={groupLabel} className="flex flex-wrap items-center gap-2">
      <div className="flex items-center gap-1">
        {[1, 2, 3, 4, 5].map((score) => (
          <button
            key={score}
            type="button"
            role="radio"
            aria-label={starLabel(score)}
            aria-checked={value === score}
            onClick={() => onChange(score)}
            className={cn(
              "flex size-9 items-center justify-center rounded-lg outline-none transition-colors duration-150 ease-ui-out hover:bg-accent/50 focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-ring motion-reduce:transition-none",
              value >= score ? "text-warning" : "text-muted-foreground/30 hover:text-warning/70",
            )}
          >
            <Star className={cn("size-6", value >= score && "fill-current")} />
          </button>
        ))}
      </div>
      <span className="ml-1 text-caption tabular-nums text-muted-foreground">
        {value ? `${value}/5` : emptyLabel}
      </span>
    </div>
  );
}
