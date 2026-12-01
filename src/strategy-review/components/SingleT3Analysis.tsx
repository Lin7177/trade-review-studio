"use client";

import { AlertTriangle, CircleHelp, Database, RefreshCw, ShieldAlert, Target, TrendingDown, TrendingUp } from "lucide-react";
import { useCallback, useEffect, useMemo, useState, type CSSProperties } from "react";
import { fetchSingleT3Analysis, SingleT3AnalysisHttpError } from "../evidence/client";
import type {
  SingleT3Analysis,
  SingleT3Counterexample,
  SingleT3MarketAxisSummary,
  SingleT3QuadrantRow,
  SingleT3Sample,
} from "../evidence/types";
import { EvidenceBadge } from "./EvidenceBadge";

export interface SingleT3AnalysisProps {
  start: string;
  end: string;
  baseUrl?: string;
  /** Optional hook for a parent that also tracks evidence-service retries. */
  onRetry?: () => void;
}

type LoadState =
  | { status: "loading"; requestKey: string }
  | { status: "error"; message: string; unavailable: boolean; requestKey: string }
  | { status: "ready"; analysis: SingleT3Analysis; requestKey: string };

const panelStyle: CSSProperties = {
  margin: "9px 24px 0",
  padding: 0,
  color: "#dce5f2",
};

const eyebrowStyle: CSSProperties = {
  color: "#6d8098",
  font: "600 9px var(--font-geist-mono)",
  letterSpacing: ".16em",
};

const subtextStyle: CSSProperties = { color: "#7b8da4", fontSize: 11, lineHeight: 1.55 };

const cardStyle: CSSProperties = {
  border: "1px solid #1b2a3c",
  background: "rgba(8, 15, 24, .72)",
  minWidth: 0,
};

const sectionTitleStyle: CSSProperties = {
  display: "flex",
  alignItems: "baseline",
  justifyContent: "space-between",
  gap: 12,
  marginBottom: 13,
};

const titleStyle: CSSProperties = { margin: 0, fontSize: 15, fontWeight: 620 };

const n = (value: number | null | undefined) => value == null || !Number.isFinite(value) ? "—" : new Intl.NumberFormat("zh-CN").format(value);

const pct = (value: number | null | undefined, digits = 1) => value == null || !Number.isFinite(value) ? "—" : `${(value * 100).toFixed(digits)}%`;

const price = (value: number | null | undefined) => value == null || !Number.isFinite(value) ? "—" : value.toFixed(3);

const shortTime = (value: string | null | undefined) => {
  if (!value) return "—";
  const match = value.match(/(?:T|\s)(\d{2}:\d{2}(?::\d{2})?)/);
  return match?.[1] ?? value;
};

const quadrantLabels: Record<string, string> = {
  next_up_eod_up: "next ↑ / EOD ↑",
  next_up_eod_down: "next ↑ / EOD ↓",
  next_down_eod_up: "next ↓ / EOD ↑",
  next_down_eod_down: "next ↓ / EOD ↓",
  neutral: "中性（独立）",
  missing: "缺失（独立）",
};

const axisLabels: Array<{ key: keyof SingleT3MarketAxisSummary; label: string; color: string }> = [
  { key: "positive", label: "正向", color: "#2dd4a8" },
  { key: "negative", label: "负向", color: "#ff667a" },
  { key: "neutral", label: "中性", color: "#f6b94b" },
  { key: "missing", label: "缺失", color: "#748297" },
];

function RetryButton({ onRetry }: { onRetry: () => void }) {
  return <button type="button" onClick={onRetry} style={{ display: "inline-flex", alignItems: "center", gap: 6, border: "1px solid #29415d", background: "#0d1724", color: "#a9bdd4", padding: "8px 11px", cursor: "pointer", fontSize: 10 }}><RefreshCw size={13} />重试</button>;
}

function LoadingState() {
  return <section className="strategy-panel single-t3-analysis single-t3-loading" aria-busy="true" style={{ ...panelStyle, minHeight: 180, display: "grid", placeItems: "center" }}>
    <div style={{ display: "flex", alignItems: "center", gap: 12, color: "#8295ad" }}>
      <Database size={20} className="single-t3-spin" />
      <div><span style={eyebrowStyle}>SINGLE T3 / EVIDENCE</span><h2 style={{ margin: "6px 0 0", fontSize: 17 }}>正在读取真实成交与市场切片…</h2><p style={{ ...subtextStyle, margin: "5px 0 0" }}>不会用 signal price 填补缺失的 fill。</p></div>
    </div>
  </section>;
}

function UnavailableState({ message, onRetry }: { message: string; onRetry: () => void }) {
  return <section className="strategy-panel single-t3-analysis single-t3-unavailable" role="status" style={{ ...panelStyle, padding: 24, display: "grid", gridTemplateColumns: "auto 1fr auto", alignItems: "center", gap: 15 }}>
    <ShieldAlert size={21} color="#f6b94b" />
    <div><span style={eyebrowStyle}>STRUCTURED PATH EVIDENCE</span><h2 style={{ margin: "6px 0 0", fontSize: 18 }}>单次建仓 → T3 暂不可用</h2><p style={{ ...subtextStyle, margin: "6px 0 0" }}>{message}。当前不会把不可知样本显示成 0，也不会退回 signal price 收益。</p></div>
    <RetryButton onRetry={onRetry} />
  </section>;
}

function ErrorState({ message, unavailable, onRetry }: { message: string; unavailable: boolean; onRetry: () => void }) {
  return <section className="strategy-panel single-t3-analysis single-t3-error" role="alert" style={{ ...panelStyle, padding: 24, display: "grid", gridTemplateColumns: "auto 1fr auto", alignItems: "center", gap: 15 }}>
    <AlertTriangle size={21} color="#ff667a" />
    <div><span style={eyebrowStyle}>{unavailable ? "EVIDENCE UNAVAILABLE" : "EVIDENCE SERVICE ERROR"}</span><h2 style={{ margin: "6px 0 0", fontSize: 18 }}>{unavailable ? "结构化市场证据暂不可用" : "路径分析读取失败"}</h2><p style={{ ...subtextStyle, margin: "6px 0 0" }}>{message}</p></div>
    <RetryButton onRetry={onRetry} />
  </section>;
}

function Metric({ label, value, detail, tone = "neutral" }: { label: string; value: string; detail?: string; tone?: "positive" | "negative" | "neutral" | "amber" }) {
  const toneColor = tone === "positive" ? "#2dd4a8" : tone === "negative" ? "#ff667a" : tone === "amber" ? "#f6b94b" : "#dce5f2";
  return <article style={{ padding: "14px 15px", border: "1px solid #1b2a3c", background: "rgba(12, 20, 31, .6)", minWidth: 0 }}><span style={{ ...subtextStyle, display: "block", fontSize: 10 }}>{label}</span><strong style={{ display: "block", color: toneColor, font: "650 21px var(--font-geist-mono)", marginTop: 8, overflow: "hidden", textOverflow: "ellipsis" }}>{value}</strong>{detail && <small style={{ display: "block", color: "#5e7189", fontSize: 9, marginTop: 5 }}>{detail}</small>}</article>;
}

function AxisSummary({ title, summary }: { title: string; summary: SingleT3MarketAxisSummary }) {
  return <div style={{ ...cardStyle, padding: 15 }}><div style={sectionTitleStyle}><h4 style={{ ...titleStyle, fontSize: 12 }}>{title}</h4><span style={{ ...subtextStyle, fontSize: 9 }}>以 T3 fill 为锚</span></div><div style={{ display: "grid", gridTemplateColumns: "repeat(4, minmax(0, 1fr))", gap: 1, background: "#172333" }}>{axisLabels.map((item) => <div key={item.key} style={{ padding: "10px 8px", background: "#0b141f" }}><span style={{ color: "#6f8299", fontSize: 9 }}>{item.label}</span><strong style={{ display: "block", marginTop: 5, color: item.color, font: "600 16px var(--font-geist-mono)" }}>{n(summary[item.key])}</strong></div>)}</div></div>;
}

function QuadrantGrid({ rows }: { rows: SingleT3QuadrantRow[] }) {
  return <div style={{ ...cardStyle, padding: 15 }}><div style={sectionTitleStyle}><div><span style={eyebrowStyle}>NEXT NODE × EOD</span><h3 style={{ ...titleStyle, marginTop: 5 }}>T3 后市场结果四象限</h3></div><span style={{ ...subtextStyle, fontSize: 9 }}>neutral / missing 独立，不强塞入象限</span></div>{rows.length === 0 ? <p style={{ ...subtextStyle, margin: 0, color: "#748297" }}>当前没有可匹配的分钟行情结果。</p> : <div style={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: 1, background: "#172333" }}>{rows.map((row) => {
    const key = row.key;
    const isMissing = key === "missing";
    const isNeutral = key === "neutral";
    const color = isMissing ? "#748297" : isNeutral ? "#f6b94b" : key.includes("down") ? "#ff667a" : "#2dd4a8";
    return <article key={`${row.key}-${row.label}`} style={{ padding: "12px 13px", background: "#0b141f", borderLeft: `2px solid ${color}` }}><div style={{ display: "flex", justifyContent: "space-between", gap: 8, alignItems: "baseline" }}><b style={{ color: "#b7c6d7", fontSize: 10 }}>{row.label || quadrantLabels[row.key] || row.key}</b><strong style={{ color, font: "650 18px var(--font-geist-mono)" }}>{n(row.count)}</strong></div><div style={{ display: "flex", justifyContent: "space-between", marginTop: 7, color: "#687c94", fontSize: 9 }}><span>占严格样本 {pct(row.share)}</span><span>平均净收益 {pct(row.meanNetReturn)}</span></div></article>;
  })}</div>}</div>;
}

function PolicyCard({ analysis }: { analysis: SingleT3Analysis }) {
  const policy = analysis.policyTermination;
  return <section style={{ ...cardStyle, padding: 16, borderColor: "rgba(246, 185, 75, .28)", background: "linear-gradient(135deg, rgba(246,185,75,.06), rgba(8,15,24,.8))" }}><div style={sectionTitleStyle}><div><span style={eyebrowStyle}>POLICY TERMINATION / CUT</span><h3 style={{ ...titleStyle, marginTop: 5 }}>终止事实，不是因果解释</h3></div><strong style={{ color: "#f6b94b", font: "650 20px var(--font-geist-mono)" }}>{n(policy.cutCount)} CUT</strong></div><p style={{ ...subtextStyle, margin: 0 }}>{policy.reason ?? "已观察到持久化卖出终止动作"}。当前仅落盘 CUT；KEEP / eligible 分母不可用，因此不计算触发率、原因份额或“为什么必须卖”的因果结论。</p><div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginTop: 12, color: "#8fa2ba", fontSize: 9 }}>{policy.name && <span>策略 {policy.name}</span>}{policy.version && <span>版本 {policy.version}</span>}{policy.paramsHash && <span>参数指纹 {policy.paramsHash}</span>}<span style={{ color: "#f6b94b" }}>causal = false</span><span style={{ color: "#f6b94b" }}>denominator = unavailable</span></div><p style={{ ...subtextStyle, margin: "12px 0 0", fontSize: 10, color: "#b18a49" }}>{policy.denominatorNote}</p>{policy.reasonCodes.length > 0 && <div style={{ display: "flex", flexWrap: "wrap", gap: 5, marginTop: 10 }}>{policy.reasonCodes.map((reason) => <span key={reason.reason} style={{ border: "1px solid #594a2a", color: "#d8b15e", padding: "4px 6px", fontSize: 9 }}>{reason.reason} · {n(reason.count)}</span>)}</div>}</section>;
}

function CounterexampleCard({ item }: { item: SingleT3Counterexample }) {
  return <article style={{ borderTop: "1px solid #1b2a3c", padding: "11px 0", display: "grid", gap: 5 }}><div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}><div><b style={{ color: "#c1cfde", font: "600 10px var(--font-geist-mono)" }}>{item.instrumentId}</b><span style={{ color: "#687c94", fontSize: 9, marginLeft: 8 }}>{item.date}</span></div><span style={{ color: item.netReturn != null && item.netReturn >= 0 ? "#2dd4a8" : "#ff667a", font: "600 11px var(--font-geist-mono)" }}>{pct(item.netReturn)}</span></div><div style={{ color: "#74869c", fontSize: 9 }}>{item.explanation ?? `next ${pct(item.nextReturn)} · EOD ${pct(item.eodReturn)} · ${quadrantLabels[item.quadrant] ?? item.quadrant}`}</div></article>;
}

function Counterexamples({ analysis }: { analysis: SingleT3Analysis }) {
  const { negative, positive } = analysis.counterexamples;
  return <section style={{ ...cardStyle, padding: 16 }}><div style={sectionTitleStyle}><div><span style={eyebrowStyle}>COUNTEREXAMPLES</span><h3 style={{ ...titleStyle, marginTop: 5 }}>反例并列，而非单向挑样本</h3></div><span style={{ ...subtextStyle, fontSize: 9 }}>描述性</span></div><div style={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: 18 }}><div><h4 style={{ margin: "0 0 4px", color: "#ff8694", fontSize: 11, display: "flex", gap: 6, alignItems: "center" }}><TrendingDown size={13} />负向反例</h4>{negative.length ? negative.map((item) => <CounterexampleCard key={item.episodeId} item={item} />) : <p style={{ ...subtextStyle, fontSize: 10 }}>暂无可展示样本。</p>}</div><div><h4 style={{ margin: "0 0 4px", color: "#54ddbf", fontSize: 11, display: "flex", gap: 6, alignItems: "center" }}><TrendingUp size={13} />正向反例</h4>{positive.length ? positive.map((item) => <CounterexampleCard key={item.episodeId} item={item} />) : <p style={{ ...subtextStyle, fontSize: 10 }}>暂无可展示样本。</p>}</div></div></section>;
}

function SampleTable({ samples }: { samples: SingleT3Sample[] }) {
  return <section style={{ ...cardStyle, overflow: "hidden" }}><header style={{ padding: "15px 16px", borderBottom: "1px solid #172333", display: "flex", justifyContent: "space-between", alignItems: "baseline" }}><div><span style={eyebrowStyle}>STRICT SAMPLE</span><h3 style={{ ...titleStyle, marginTop: 5 }}>真实成交样本</h3></div><span style={{ ...subtextStyle, fontSize: 9 }}>{n(samples.length)} 行 · fill-normalized</span></header>{samples.length === 0 ? <p style={{ ...subtextStyle, margin: 16 }}>暂无严格样本。</p> : <div style={{ overflowX: "auto", maxHeight: 440 }}><table className="strategy-table" style={{ minWidth: 940 }}><thead><tr><th>日期 / 转债</th><th>开仓 fill</th><th>T3 fill</th><th>净收益</th><th>next</th><th>EOD</th><th>结果</th><th>证据</th></tr></thead><tbody>{samples.map((sample) => <tr key={sample.episodeId}><td><b>{sample.date}</b><span>{sample.instrumentId}</span></td><td><b>{shortTime(sample.entryFillTime)}</b><span>@ {price(sample.entryFillPrice)}</span></td><td><b>{shortTime(sample.t3FillTime)}</b><span>@ {price(sample.t3FillPrice)}</span></td><td className={sample.netReturn != null && sample.netReturn >= 0 ? "positive" : "negative"}>{pct(sample.netReturn)}</td><td>{pct(sample.nextReturn)}</td><td>{pct(sample.eodReturn)}</td><td><span style={{ color: sample.quadrant === "missing" ? "#748297" : sample.quadrant === "neutral" ? "#f6b94b" : "#9db2ca", fontSize: 9 }}>{quadrantLabels[sample.quadrant] ?? sample.quadrant}</span></td><td><EvidenceBadge level={sample.evidence} /></td></tr>)}</tbody></table></div>}</section>;
}

function ConnectedAnalysis({ analysis }: { analysis: SingleT3Analysis }) {
  const stats = analysis.commonStats;
  const coverage = analysis.coverage;
  const returnTone = stats.netReturnMean == null ? "neutral" : stats.netReturnMean >= 0 ? "positive" : "negative";
  const marketMatched = coverage.marketMatched;
  const marketMissing = coverage.marketMissing;
  const marketStatusLabel = coverage.marketStatus === "available" ? "行情已匹配" : coverage.marketStatus === "partial" ? "行情部分匹配" : "行情不可用";
  const rows = useMemo(() => analysis.marketOutcome.quadrants.map((row) => ({ ...row, label: row.label || quadrantLabels[row.key] || row.key })), [analysis.marketOutcome.quadrants]);
  return <section className="strategy-panel single-t3-analysis single-t3-ready" style={panelStyle}>
    <header style={{ padding: "17px 18px", minHeight: 0, alignItems: "flex-start" }}><div><span style={eyebrowStyle}>SINGLE T3 / CONCLUSION FIRST</span><h2 style={{ margin: "7px 0 0", fontSize: 20 }}>单次建仓 → T3 深度复盘</h2><p style={{ ...subtextStyle, margin: "5px 0 0" }}>{analysis.startDate || "起始日"} — {analysis.endDate || "结束日"} · 13:01 BUY 按时间契约归入 13:00 节点</p></div><EvidenceBadge level={analysis.evidence} /></header>
    <div style={{ display: "grid", gap: 14, padding: 16 }}>
      <section style={{ ...cardStyle, padding: 17, borderColor: analysis.conclusion.tone === "negative" ? "rgba(255,102,122,.32)" : "rgba(45,212,168,.28)", background: analysis.conclusion.tone === "negative" ? "linear-gradient(135deg, rgba(255,102,122,.08), rgba(8,15,24,.8))" : "linear-gradient(135deg, rgba(45,212,168,.07), rgba(8,15,24,.8))" }}><div style={{ display: "flex", alignItems: "center", gap: 7, color: "#778ba2", fontSize: 10 }}><Target size={14} color="#f6b94b" />一句话结论</div><h3 style={{ margin: "9px 0 0", fontSize: 22, lineHeight: 1.25 }}>{analysis.conclusion.headline}</h3><p style={{ ...subtextStyle, margin: "8px 0 0", maxWidth: 920 }}>{analysis.conclusion.detail || "这里仅呈现真实成交与事后市场标签，不把相关性写成因果。"}</p>{analysis.warnings.map((warning) => <p key={warning} style={{ margin: "9px 0 0", color: "#d9ae5b", fontSize: 10 }}>⚠ {warning}</p>)}</section>

      <section style={{ ...cardStyle, padding: 16 }}><div style={sectionTitleStyle}><div><span style={eyebrowStyle}>ACTUAL FILL / COMMON STATS</span><h3 style={{ ...titleStyle, marginTop: 5 }}>严格样本的共同统计</h3></div><span style={{ ...subtextStyle, fontSize: 9 }}>收益分母 = 实际 entry fill notional</span></div><div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(110px, 1fr))", gap: 6 }}><Metric label="严格 Episode" value={n(stats.strictEpisodes)} detail={`排除 ${n(stats.excludedEpisodes)}`} /><Metric label="交易日" value={n(stats.tradingDays)} /><Metric label="平均毛收益" value={pct(stats.grossReturnMean)} /><Metric label="平均净收益" value={pct(stats.netReturnMean)} tone={returnTone} detail="显式 fee 后" /><Metric label="胜率" value={pct(stats.winRate)} /><Metric label="净收益中位" value={pct(stats.medianNetReturn)} /><Metric label="P05 尾部" value={pct(stats.p05NetReturn)} tone="negative" /></div></section>

      <section style={{ ...cardStyle, padding: 16 }}><div style={sectionTitleStyle}><div><span style={eyebrowStyle}>EVIDENCE / COVERAGE</span><h3 style={{ ...titleStyle, marginTop: 5 }}>证据覆盖与缺口</h3></div><CircleHelp size={14} color="#71839a" /></div><div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(140px, 1fr))", gap: 8 }}><Metric label="严格占比" value={pct(coverage.coverageRate)} detail={`${n(coverage.strictEpisodes)} / ${n(coverage.strictEpisodes + coverage.excludedEpisodes)}`} /><Metric label="排除样本" value={n(coverage.excludedEpisodes)} detail={coverage.excludedByReason.length ? coverage.excludedByReason.map((item) => `${item.reason} ${item.count}`).join(" · ") : "无排除原因记录"} tone={coverage.excludedEpisodes ? "amber" : "neutral"} /><Metric label="行情匹配" value={n(marketMatched)} detail={marketStatusLabel} tone={marketMatched > 0 ? "positive" : "neutral"} /><Metric label="行情缺失" value={n(marketMissing)} detail="不回填 signal price" tone={marketMissing > 0 ? "amber" : "neutral"} /></div><p style={{ ...subtextStyle, margin: "12px 0 0", fontSize: 10 }}>严格 cohort 只含唯一 FILLED 开仓、唯一完整 CUT、数量可对账且无加仓/复买的同日 Episode。任何 join 歧义均计入排除。</p></section>

      <div style={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: 14 }}><AxisSummary title="next strict future node" summary={analysis.marketOutcome.nextNode} /><AxisSummary title="EOD 14:55" summary={analysis.marketOutcome.eod} /></div>
      <QuadrantGrid rows={rows} />
      <PolicyCard analysis={analysis} />
      <Counterexamples analysis={analysis} />
      <SampleTable samples={analysis.samples} />
    </div>
  </section>;
}

export function SingleT3Analysis({ start, end, baseUrl, onRetry }: SingleT3AnalysisProps) {
  const [refresh, setRefresh] = useState(0);
  const requestKey = `${baseUrl ?? ""}\u0000${start}\u0000${end}`;
  const [state, setState] = useState<LoadState>({ status: "loading", requestKey: "" });
  const retry = useCallback(() => {
    setState({ status: "loading", requestKey });
    setRefresh((current) => current + 1);
    onRetry?.();
  }, [onRetry, requestKey]);

  useEffect(() => {
    const controller = new AbortController();
    fetchSingleT3Analysis(start, end, { baseUrl, signal: controller.signal }).then(
      (analysis) => {
        if (!controller.signal.aborted) setState({ status: "ready", analysis, requestKey });
      },
      (error: unknown) => {
        if (controller.signal.aborted) return;
        if (error instanceof SingleT3AnalysisHttpError) {
          setState({ status: "error", message: error.message, unavailable: error.unavailable, requestKey });
          return;
        }
        setState({ status: "error", message: error instanceof Error ? error.message : "未知路径分析错误", unavailable: false, requestKey });
      },
    );
    return () => controller.abort();
  }, [baseUrl, end, refresh, requestKey, start]);

  // While a changed date range is in flight, do not leave the previous range
  // on screen.  The effect updates only when the external request resolves.
  if (state.requestKey !== requestKey || state.status === "loading") return <LoadingState />;
  if (state.status === "error") return <ErrorState message={state.message} unavailable={state.unavailable} onRetry={retry} />;
  if (state.analysis.availability === "unavailable") return <UnavailableState message={state.analysis.unavailableReason} onRetry={retry} />;
  return <ConnectedAnalysis analysis={state.analysis} />;
}

export default SingleT3Analysis;
