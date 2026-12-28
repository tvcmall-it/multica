"use client";

import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { useT } from "../i18n";

type SurveyContext = {
  followup_id: string;
  ticket_id: string;
  ticket_number?: string;
  ticket_title?: string;
  tbp_name?: string;
  template_version: string;
  expires_at: string;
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

export function SurveyPage({ token }: { token: string }) {
  const { t } = useT("tickets");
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
        if (active) setContext(value);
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
    } catch {
      setError(label("survey.submit_failed", "提交失败，请检查网络后重试。"));
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return <SurveyShell><div className="py-20 text-center text-sm text-muted-foreground">{label("survey.loading", "正在加载问卷…")}</div></SurveyShell>;
  }

  if (!context) {
    return (
      <SurveyShell>
        <div className="rounded-xl border border-destructive/30 bg-destructive/5 p-6 text-sm text-destructive">
          {error || label("survey.load_failed", "问卷链接已失效或暂时不可用，请稍后重试。")}
        </div>
      </SurveyShell>
    );
  }

  if (submitted) {
    return (
      <SurveyShell>
        <div className="rounded-2xl border border-emerald-500/30 bg-emerald-500/10 px-6 py-12 text-center">
          <div className="mb-3 text-3xl">{label("survey.success_mark", "✓")}</div>
          <h2 className="text-xl font-semibold text-foreground">{label("survey.success_title", "提交成功")}</h2>
          <p className="mt-2 text-sm text-muted-foreground">{label("survey.success_body", "感谢你的反馈，我们会持续改进服务体验。")}</p>
        </div>
      </SurveyShell>
    );
  }

  return (
    <SurveyShell>
      <header className="mb-8 border-b border-border/70 pb-6">
        <p className="mb-2 text-xs font-semibold uppercase tracking-[0.18em] text-primary">{label("survey.brand", "ITBP · PRODUCT")}</p>
        <h1 className="text-2xl font-semibold tracking-tight text-foreground sm:text-3xl">{label("survey.title", "需求满意度填写表单")}</h1>
        <p className="mt-2 text-sm text-muted-foreground">{label("survey.subtitle", "请根据本次需求交付体验填写反馈。带红色 * 的题目为必填。")}</p>
      </header>

      <div className="space-y-5">
        <ReadOnlyField number="01" label={label("survey.ticket", "需求工单")} value={context.ticket_number || context.ticket_id} />
        <ReadOnlyField number="02" label={label("survey.ticket_title", "需求工单标题")} value={context.ticket_title || label("survey.unknown", "未提供")} />
        <ReadOnlyField number="03" label={label("survey.tbp", "负责 TBP")} value={context.tbp_name || label("survey.unknown", "未提供")} />

        <Question number="04" title={label("survey.q04_title", "问题1 是否解决业务问题")} hint={label("survey.q04_hint", "这个需求是否解决了你当初提出的业务问题？")} required>
          <Pills ariaLabel={label("survey.q04_title", "问题1 是否解决业务问题")} value={answers.q04_resolution} options={[["resolved", "完全解决"], ["partial", "部分解决"], ["unresolved", "未解决"]]} onChange={(value) => update("q04_resolution", value)} />
        </Question>

        <Question number="05" title={label("survey.q05_title", "问题2 业务价值")} hint={label("survey.q05_hint", "这个需求为你带来了多少业务价值？")} required>
          <Pills ariaLabel={label("survey.q05_title", "问题2 业务价值")} value={answers.q05_value} options={[["above", "超预期"], ["expected", "符合预期"], ["below", "低于预期"]]} onChange={(value) => update("q05_value", value)} />
        </Question>

        <Question number="06" title={label("survey.q06_title", "问题2补充 具体价值说明")} hint={label("survey.q06_hint", "如果方便，请补充本次需求带来的具体价值（选填）。")}>
          <textarea aria-label={label("survey.q06_title", "具体价值说明")} value={answers.q06_value_detail} onChange={(event) => update("q06_value_detail", event.target.value)} placeholder={label("survey.q06_placeholder", "请输入你的补充说明")} className="min-h-24 w-full resize-y rounded-xl border border-input bg-background px-3 py-2.5 text-sm outline-none transition focus:border-primary focus:ring-2 focus:ring-primary/20" />
        </Question>

        <Question number="07" title={label("survey.q07_title", "问题3 沟通与体验")} hint={label("survey.q07_hint", "对本次ITBP/产品部的沟通、响应和质量体验评价如何？")} required>
          <Stars
            value={answers.q07_experience}
            onChange={(value) => update("q07_experience", value)}
            label={label}
          />
        </Question>

        <Question number="08" title={label("survey.q08_title", "问题4 是否有优化空间")} hint={label("survey.q08_hint", "本次交付是否还有可以优化的地方？")} required>
          <Pills ariaLabel={label("survey.q08_title", "问题4 是否有优化空间")} value={answers.q08_optimization} options={[["yes", "有"], ["no", "没有"]]} onChange={(value) => update("q08_optimization", value)} />
        </Question>

        <Question number="09" title={label("survey.q09_title", "优化建议")} hint={label("survey.q09_hint", "欢迎留下具体建议，帮助我们做得更好（选填）。")}>
          <textarea aria-label={label("survey.q09_title", "优化建议")} value={answers.q09_suggestion} onChange={(event) => update("q09_suggestion", event.target.value)} placeholder={label("survey.q09_placeholder", "请输入你的建议")} className="min-h-24 w-full resize-y rounded-xl border border-input bg-background px-3 py-2.5 text-sm outline-none transition focus:border-primary focus:ring-2 focus:ring-primary/20" />
        </Question>
      </div>

      {error && <p role="alert" className="mt-5 rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive">{error}</p>}

      <button type="button" onClick={() => void submit()} disabled={submitting} className="mt-7 w-full rounded-xl bg-primary px-4 py-3 text-sm font-semibold text-primary-foreground transition hover:bg-primary/90 disabled:cursor-wait disabled:opacity-60">
        {submitting ? label("survey.submitting", "提交中…") : label("survey.submit", "提交问卷")}
      </button>
    </SurveyShell>
  );
}

function SurveyShell({ children }: { children: ReactNode }) {
  return <main className="min-h-screen bg-muted/30 px-4 py-8 sm:px-6 sm:py-14"><div className="mx-auto w-full max-w-3xl rounded-3xl border border-border/70 bg-card p-5 shadow-sm sm:p-9">{children}</div></main>;
}

function ReadOnlyField({ number, label, value }: { number: string; label: string; value: string }) {
  return <section className="rounded-2xl border border-border/70 bg-muted/20 px-4 py-4"><div className="mb-2 flex items-center gap-3"><span className="text-xs font-semibold text-primary">{number}</span><span className="text-sm font-medium text-foreground">{label}</span></div><output className="block rounded-xl border border-border bg-background px-3 py-2.5 text-sm text-foreground">{value}</output></section>;
}

function Question({ number, title, hint, required, children }: { number: string; title: string; hint: string; required?: boolean; children: ReactNode }) {
  return <section className="rounded-2xl border border-border/70 bg-background px-4 py-4 sm:px-5"><div className="mb-3"><div className="flex items-baseline gap-3"><span className="text-xs font-semibold text-primary">{number}</span><h2 className="text-sm font-semibold text-foreground">{title}{required && <span className="ml-1 text-destructive" aria-label="必填">*</span>}</h2></div><p className="mt-1 pl-6 text-xs leading-5 text-muted-foreground">{hint}</p></div>{children}</section>;
}

function Pills({ ariaLabel, value, options, onChange }: { ariaLabel: string; value: string; options: [string, string][]; onChange: (value: string) => void }) {
  // eslint-disable-next-line no-restricted-syntax -- these pill controls are radio buttons
  return <div role="radiogroup" aria-label={ariaLabel} className="flex flex-wrap gap-2">{options.map(([optionValue, optionLabel]) => <button key={optionValue} type="button" role="radio" aria-checked={value === optionValue} onClick={() => onChange(optionValue)} className={"rounded-full border px-4 py-2 text-sm transition " + (value === optionValue ? "border-primary bg-primary/10 font-semibold text-primary" : "border-border bg-background text-muted-foreground hover:border-primary/50 hover:text-foreground")}>{optionLabel}</button>)}</div>;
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
  const groupLabel = label("survey.q07_title", "问题3 沟通与体验");
  const starLabel = (score: number) => label("survey.star_label", `${score} 星`);
  const starSymbol = label("survey.star_symbol", "★");
  const emptyLabel = label("survey.star_empty", "请选择");
  // eslint-disable-next-line no-restricted-syntax -- these star controls are radio buttons
  return <div role="radiogroup" aria-label={groupLabel} className="flex items-center gap-1">{[1, 2, 3, 4, 5].map((score) => <button key={score} type="button" role="radio" aria-label={starLabel(score)} aria-checked={value === score} onClick={() => onChange(score)} className={"rounded-full px-1.5 py-1 text-2xl leading-none transition " + (value >= score ? "text-amber-400" : "text-muted-foreground/30 hover:text-amber-300")}>{starSymbol}</button>)}<span className="ml-2 text-xs text-muted-foreground">{value ? String(value) + "/5" : emptyLabel}</span></div>;
}
