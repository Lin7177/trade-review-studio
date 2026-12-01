"use client";

import { useMemo, useState } from "react";
import type { DeveloperDashboard } from "../evidence/types";

const n = (value: number) => new Intl.NumberFormat("zh-CN").format(value ?? 0);
const pct = (value: number) => `${(value * 100).toFixed(1)}%`;

export function DeveloperDiagnostics({ data }: { data: DeveloperDashboard }) {
  const nodeMatrix = useMemo(() => data.nodeMatrix ?? [], [data.nodeMatrix]);
  const cutDetails = data.cutDetails ?? [];
  const dates = useMemo(() => [...new Set(nodeMatrix.map((row) => row.tradeDate))].sort(), [nodeMatrix]);
  const [selectedDate, setSelectedDate] = useState(dates.at(-1) ?? "");
  const [selectedCut, setSelectedCut] = useState<DeveloperDashboard["cutDetails"][number] | null>(null);
  const dayNodes = nodeMatrix.filter((row) => row.tradeDate === selectedDate);
  const funnel = [
    ["候选池累计", data.nodeFunnel.universe],
    ["特征可用", data.nodeFunnel.candidates],
    ["获得预测", data.nodeFunnel.predictions],
    ["买单意图", data.nodeFunnel.orderIntents],
  ] as const;
  const cut = data.cutAnalytics;
  const conditions = selectedCut ? JSON.parse(selectedCut.conditionsJson || "[]") as Array<{ condition_name: string; observed_value: number; operator: string; threshold: number; passed: boolean; evidence_source: string }> : [];

  return <section className="developer-diagnostics">
    <header className="developer-head"><div><span>DEVELOPER REVIEW LAB</span><h2>策略执行全链路诊断</h2><p>从节点运行、候选淘汰、订单落地到减仓与持仓生命周期；全部随顶部日期范围联动。</p></div><b>OBSERVED</b></header>

    <section className="strategy-panel developer-funnel"><header><div><span>ENTRY FUNNEL</span><h3>入场执行漏斗</h3></div><small>{n(data.nodeFunnel.heartbeats)} 个节点 heartbeat</small></header><div>
      {funnel.map(([label, value], index) => <article key={label}><span>{label}</span><strong>{n(value)}</strong><em>{index === 0 ? "累计样本" : `上一步留存 ${pct(value / Math.max(1, funnel[index - 1][1]))}`}</em></article>)}
    </div></section>

    <div className="developer-two-col">
      <Breakdown title="节点淘汰原因" rows={(data.nodeDropReasons ?? []).map((row) => ({ label: row.reason, value: row.count }))} />
      <Breakdown title="CUT 命中条件" rows={(data.cutTriggerConditions ?? []).map((row) => ({ label: row.condition, value: row.count }))} />
    </div>

    <section className="strategy-panel developer-node-day"><header><div><span>DAY × NODE</span><h3>单日18节点执行剖面</h3></div><select value={selectedDate} onChange={(event) => setSelectedDate(event.target.value)}>{dates.map((date) => <option value={date} key={date}>{date}</option>)}</select></header><div className="developer-node-grid">
      {dayNodes.map((row) => <article key={row.nodeIndex} className={row.failureStage === "NONE" ? "node-ran" : "node-blocked"} title={row.stageDropsJson}><b>{row.scheduledHm}</b><span>{row.failureStage === "NONE" ? `${row.orderIntentCount} 买单意图` : row.failureStage}</span><small>{row.universeCount} → {row.candidateCount} → {row.predictionCount} → {row.orderIntentCount}</small></article>)}
    </div></section>

    <div className="developer-two-col">
      <OrderAudit rows={data.orders ?? []} />
      <Lifecycle episodes={data.episodeEvents ?? []} lots={data.lotKinds ?? []} />
    </div>

    <section className="strategy-panel developer-funnel cut-overview"><header><div><span>CUT-ONLY ACTION LOG</span><h3>减仓动作画像</h3></div><small>只统计真实卖出，不虚构 KEEP 分母</small></header><div>
      <article><span>CUT 动作</span><strong>{n(cut.total)}</strong><em>{n(cut.days)} 个交易日</em></article>
      <article><span>涉及转债</span><strong>{n(cut.instruments)}</strong><em>去重标的</em></article>
      <article><span>减仓数量</span><strong>{n(cut.quantity)}</strong><em>日志记录数量</em></article>
      <article><span>平均信号收益</span><strong>{cut.avgReturn == null ? "—" : pct(cut.avgReturn)}</strong><em>触发时点口径</em></article>
    </div><p className="cut-only-note">KEEP / SKIP 已不落盘，因此“减仓率”“未通过条件次数”和阈值附近样本分布没有直接观测分母。当前页面只呈现不可逆的 CUT 决策证据。</p></section>

    <div className="developer-two-col cut-breakdowns">
      <Breakdown title="CUT 发生时点" rows={(cut.timeBuckets ?? []).map((row) => ({ label: row.bucket, value: row.count }))} />
      <Breakdown title="持有节点数" rows={(cut.heldNodeBuckets ?? []).map((row) => ({ label: `${row.bucket} 节点`, value: row.count }))} />
      <Breakdown title="触发亏损深度" rows={(cut.lossBuckets ?? []).map((row) => ({ label: row.bucket, value: row.count }))} />
      <Breakdown title="触发时 RG 环境" rows={(cut.rgBuckets ?? []).map((row) => ({ label: row.bucket, value: row.count }))} />
    </div>

    <div className="developer-two-col">
      <Breakdown title="CUT 原因码" rows={(cut.reasonCodes ?? []).map((row) => ({ label: row.reason, value: row.count }))} />
      <section className="strategy-panel developer-ledger"><header><h3>决策证据完整度</h3></header><article><div><b>完整证据</b><span>价格 / 成本 / 条件 / 策略指纹</span></div><strong>{n(cut.evidence.complete)}</strong><small>{cut.evidence.incomplete ? `${n(cut.evidence.incomplete)} 条需审计` : "无缺失"}</small></article><article><div><b>{cut.policy?.name ?? "未知策略"}</b><span>REDUCE POLICY</span></div><strong>{cut.policy?.version ?? "—"}</strong><small>{cut.policy?.paramsHash ? `参数指纹 ${cut.policy.paramsHash}` : "参数指纹缺失"}</small></article></section>
    </div>

    <section className="strategy-panel cut-lab"><header><div><span>REDUCEPOLICY / CUT</span><h3>真实 CUT 个案</h3></div><small>按信号亏损绝对值排序 · 点击查看“为什么卖”</small></header><div className="cut-table-wrap"><table><thead><tr><th>日期 / 转债</th><th>时刻</th><th>信号收益</th><th>持有节点</th><th>RG广度</th><th>减仓数量</th></tr></thead><tbody>{cutDetails.map((row) => <tr key={`${row.evaluationTs}-${row.instrumentId}`} onClick={() => setSelectedCut(row)} className={selectedCut === row ? "selected" : ""}><td><b>{row.tradeDate}</b><span>{row.instrumentId}</span></td><td>{row.evaluationTs.slice(11, 19)}</td><td className="negative">{pct(row.realizedReturn)}</td><td>{row.heldNodes}</td><td>{row.rgBreadth.toFixed(3)}</td><td>{n(row.reduceQuantity)}</td></tr>)}</tbody></table></div>
      {selectedCut && <div className="cut-condition-detail"><header><div><b>{selectedCut.instrumentId}</b><span>{selectedCut.evaluationTs}</span></div><button onClick={() => setSelectedCut(null)}>关闭</button></header>{conditions.map((condition) => <article key={condition.condition_name} className={condition.passed ? "passed" : "failed"}><span>{condition.condition_name}</span><b>{String(condition.observed_value)} {condition.operator} {String(condition.threshold)}</b><em>{condition.passed ? "PASS" : "FAIL"} · {condition.evidence_source}</em></article>)}</div>}
    </section>
  </section>;
}

function Breakdown({ title, rows }: { title: string; rows: Array<{ label: string; value: number }> }) {
  const max = Math.max(1, ...rows.map((row) => row.value));
  return <section className="strategy-panel developer-breakdown"><header><h3>{title}</h3><small>{n(rows.reduce((sum, row) => sum + row.value, 0))} 次</small></header>{rows.map((row) => <article key={row.label}><div><span>{row.label}</span><b>{n(row.value)}</b></div><i><em style={{ width: `${row.value / max * 100}%` }} /></i></article>)}</section>;
}

function OrderAudit({ rows }: { rows: DeveloperDashboard["orders"] }) {
  return <section className="strategy-panel developer-ledger"><header><h3>订单落地与跳单对账</h3></header>{rows.map((row) => <article key={`${row.state}-${row.sourceType}-${row.side}`}><div><b>{row.state}</b><span>{row.sourceType} · {row.side}</span></div><strong>{n(row.count)}</strong><small>成交数量 {n(row.filledQuantity)}</small></article>)}</section>;
}

function Lifecycle({ episodes, lots }: { episodes: DeveloperDashboard["episodeEvents"]; lots: DeveloperDashboard["lotKinds"] }) {
  return <section className="strategy-panel developer-ledger"><header><h3>持仓 Episode / Lot 生命周期</h3></header>{episodes.map((row) => <article key={`${row.eventType}-${row.closeKind}`}><div><b>{row.eventType}</b><span>{row.closeKind}</span></div><strong>{n(row.count)}</strong><small>Episode事件</small></article>)}{lots.map((row) => <article key={row.lotKind}><div><b>{row.lotKind}</b><span>ENTRY LOT</span></div><strong>{n(row.count)}</strong><small>数量 {n(row.quantity)}</small></article>)}</section>;
}
