"use client";

import { Activity, ArrowLeftRight, CalendarRange, Database, FileSpreadsheet, FlaskConical, FolderOpen, HeartPulse, Layers3, ScanSearch, Upload } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Trade } from "../../domain/types";
import { fetchDiagnosticOverview } from "../evidence/client";
import type { DiagnosticConnection } from "../evidence/types";
import type { EpisodePathKind, PathCohort, StrategyEpisode, StrategyReviewPlugin, StrategyReviewResult } from "../types";
import type { ReviewMode } from "./ModeGateway";
import { CashflowLedger } from "./CashflowLedger";
import { DataQualityGate } from "./DataQualityGate";
import { DiagnosticEvidencePanel } from "./DiagnosticEvidencePanel";
import { DeveloperDiagnostics } from "./DeveloperDiagnostics";
import { DayFilmstrip } from "./DayFilmstrip";
import { EpisodeDrawer } from "./EpisodeDrawer";
import { FindingsQueue } from "./FindingsQueue";
import { formatCount, formatMoney } from "./format";
import { NodeHeartbeat } from "./NodeHeartbeat";
import { PathLab } from "./PathLab";

type StrategyView = "diagnose" | "evidence" | "day" | "paths" | "findings";

export function StrategyReviewWorkspace({ plugin, fileName, trades, review, busy, onFile, onReportPath, reportPath, diagnosticsAvailable, reportError, onChangeMode }: { plugin: StrategyReviewPlugin; fileName: string; trades: Trade[]; review: StrategyReviewResult; busy: boolean; onFile: (file: File) => void; onReportPath: (path: string) => void; reportPath: string; diagnosticsAvailable: boolean; reportError: string; onChangeMode: (mode: ReviewMode | null) => void }) {
  const dates = useMemo(() => review.daily.map((row) => row.date), [review.daily]);
  const [view, setView] = useState<StrategyView>("diagnose");
  const [startDate, setStartDate] = useState(dates[0] ?? "");
  const [endDate, setEndDate] = useState(dates.at(-1) ?? "");
  const [selectedDate, setSelectedDate] = useState(dates.at(-1) ?? "");
  const [selectedEpisode, setSelectedEpisode] = useState<StrategyEpisode | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [pathInput, setPathInput] = useState(reportPath);
  const [diagnostic, setDiagnostic] = useState<DiagnosticConnection>(diagnosticsAvailable ? { status: "connecting" } : { status: "unavailable", message: "当前成交数据未绑定同目录诊断日志；输入 report 地址以启用深度诊断。" });

  const loadDiagnostic = useCallback((signal?: AbortSignal) => {
    if (!diagnosticsAvailable) return;
    fetchDiagnosticOverview(startDate, endDate, { signal })
      .then((overview) => setDiagnostic({ status: "connected", overview }))
      .catch((error: unknown) => {
        if (error instanceof DOMException && error.name === "AbortError") return;
        setDiagnostic({ status: "unavailable", message: error instanceof Error ? error.message : "无法连接本地诊断服务" });
      });
  }, [startDate, endDate, diagnosticsAvailable]);

  useEffect(() => {
    if (!diagnosticsAvailable) return;
    const controller = new AbortController();
    loadDiagnostic(controller.signal);
    return () => controller.abort();
  }, [diagnosticsAvailable, loadDiagnostic]);

  const inRange = (date: string) => (!startDate || date >= startDate) && (!endDate || date <= endDate);
  const filtered = useMemo(() => ({
    daily: review.daily.filter((row) => inRange(row.date)),
    cells: review.nodeCells.filter((cell) => inRange(cell.date)),
    episodes: review.episodes.filter((episode) => inRange(episode.date)),
    events: review.events.filter((event) => inRange(event.date)),
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [review, startDate, endDate]);
  const totalGross = filtered.daily.reduce((sum, row) => sum + row.grossPnl, 0);
  const totalFees = filtered.daily.reduce((sum, row) => sum + row.fees, 0);
  const totalNet = filtered.daily.reduce((sum, row) => sum + row.netPnl, 0);
  const rangeDates = filtered.daily.map((row) => row.date);
  const blocked = review.quality.blockingCount > 0;
  const filteredCohorts = useMemo<PathCohort[]>(() => {
    const kinds: EpisodePathKind[] = ["single-eod", "pyramid-eod", "single-t3", "pyramid-t3", "t3-reentry", "incomplete"];
    return kinds.map((pathKind) => {
      const members = filtered.episodes.filter((episode) => episode.pathKind === pathKind);
      const complete = members.filter((episode) => episode.complete);
      const grossPnl = complete.reduce((sum, episode) => sum + episode.grossPnl, 0);
      const fees = complete.reduce((sum, episode) => sum + episode.fees, 0);
      const netPnl = complete.reduce((sum, episode) => sum + episode.netPnl, 0);
      return { pathKind, sampleSize: members.length, grossPnl, fees, netPnl, winRate: complete.length ? complete.filter((episode) => episode.netPnl > 0).length / complete.length : 0, evidence: pathKind === "incomplete" ? "Unavailable" : "Reconciled" };
    });
  }, [filtered.episodes]);

  const openDay = (date: string) => { setSelectedDate(date); setView("day"); };
  const nav = [
    { id: "diagnose" as const, label: "区间诊断", icon: HeartPulse },
    { id: "evidence" as const, label: "深度诊断", icon: ScanSearch },
    { id: "day" as const, label: `${plugin.scheduledNodes.length}节点日片`, icon: Activity },
    { id: "paths" as const, label: "路径实验", icon: Layers3 },
    { id: "findings" as const, label: "实验队列", icon: FlaskConical },
  ];

  return (
    <main className="strategy-shell">
      <aside className="strategy-sidebar">
        <div className="strategy-brand"><span>R0</span><div><b>{plugin.name}</b><small>{plugin.id} · REVIEW CONTRACT</small></div></div>
        <nav>{nav.map(({ id, label, icon: Icon }) => <button key={id} className={view === id ? "active" : ""} onClick={() => setView(id)}><Icon size={16} /><span>{label}</span><em>{String(nav.indexOf(nav.find((item) => item.id === id)!)+1).padStart(2,"0")}</em></button>)}</nav>
        <div className="strategy-evidence-key"><b>EVIDENCE</b><span><i className="key-observed" />成交直证</span><span><i className="key-reconciled" />对账派生</span><span><i className="key-assumed" />契约推测</span><span><i className="key-unavailable" />当前不可知</span></div>
        <button className="mode-switcher" onClick={() => onChangeMode(null)}><ArrowLeftRight size={14} />切换复盘模式</button>
      </aside>

      <section className="strategy-workspace">
        <header className="strategy-topbar">
          <div><span>{plugin.name.toUpperCase()} · {plugin.id.toUpperCase()} / {view.toUpperCase()}</span><h1>{nav.find((item) => item.id === view)?.label}</h1></div>
          <div className="strategy-top-actions">
            <button className="strategy-file"><FileSpreadsheet size={14} /><span>{fileName}</span><b>{formatCount(trades.length)}笔</b></button>
            <input ref={inputRef} type="file" accept=".csv,text/csv" hidden onChange={(event) => event.target.files?.[0] && onFile(event.target.files[0])} />
            <button className="strategy-upload" disabled={busy} onClick={() => inputRef.current?.click()} title="降级为仅成交复盘"><Upload size={14} />{busy ? "解析中" : "仅CSV"}</button>
          </div>
        </header>
        <form className="strategy-report-loader" onSubmit={(event) => { event.preventDefault(); if (pathInput.trim() && !busy) onReportPath(pathInput.trim()); }}>
          <FolderOpen size={16} />
          <label><span>REPORT DIRECTORY</span><input value={pathInput} onChange={(event) => setPathInput(event.target.value)} placeholder="D:\\...\\reports\\back_xxx" spellCheck={false} /></label>
          <b className={diagnosticsAvailable ? "report-mode complete" : "report-mode csv-only"}>{reportPath ? (diagnosticsAvailable ? "成交 + 诊断" : "仅成交") : "示例 / 未绑定"}</b>
          <button type="submit" disabled={busy || !pathInput.trim()}>{busy ? "识别中…" : "识别并打开"}</button>
          {reportError && <p>{reportError}</p>}
        </form>
        <div className="strategy-mobile-nav">
          {nav.map(({ id, label, icon: Icon }) => <button key={id} className={view === id ? "active" : ""} onClick={() => setView(id)}><Icon size={14} />{label}</button>)}
          <button onClick={() => onChangeMode(null)}><ArrowLeftRight size={14} />模式</button>
        </div>

        <div className="strategy-filterbar">
          <div className="strategy-date"><CalendarRange size={15} /><input type="date" value={startDate} min={dates[0]} max={endDate} onChange={(event) => setStartDate(event.target.value)} /><span>→</span><input type="date" value={endDate} min={startDate} max={dates.at(-1)} onChange={(event) => setEndDate(event.target.value)} /></div>
          <span>{rangeDates.length} 个交易日 · {filtered.episodes.length} 条路径</span>
          <b className={review.quality.blockingCount ? "quality-state blocked" : "quality-state ready"}><Database size={13} />{review.quality.blockingCount ? "口径阻断" : "数据可复盘"}</b>
        </div>

        <div className="strategy-metrics">
          <article><span>成交毛盈亏</span><b className={!blocked && totalGross >= 0 ? "positive" : !blocked ? "negative" : ""}>{blocked ? "口径待确认" : formatMoney(totalGross)}</b><small>完整日内Episode</small></article>
          <article><span>显式佣金</span><b>{blocked ? "口径待确认" : formatMoney(totalFees)}</b><small>{totalFees ? "逐笔fee直证" : "当前样本零费"}</small></article>
          <article className="metric-net"><span>净成交现金盈亏</span><b className={!blocked && totalNet >= 0 ? "positive" : !blocked ? "negative" : ""}>{blocked ? "口径待确认" : formatMoney(totalNet)}</b><small>非账户净值</small></article>
          <article><span>T3后同日复买</span><b>{blocked ? "—" : filtered.episodes.filter((episode) => episode.reentryOf).length}</b><small>只描述路径事实</small></article>
        </div>

        {blocked ? <div className="strategy-diagnose-grid"><DataQualityGate report={review.quality} /><section className="blocked-review"><Database size={24} /><h2>正式复盘已锁定</h2><p>先确认重复或库存问题的工作视图。系统保留原始成交，不会静默去重，也不会基于受污染口径输出路径结论。</p></section></div> : <>
          {view === "diagnose" && <div className="strategy-diagnose-grid"><DiagnosticEvidencePanel connection={diagnostic} onRetry={() => { setDiagnostic({ status: "connecting" }); loadDiagnostic(); }} /><DataQualityGate report={review.quality} /><NodeHeartbeat cells={filtered.cells} nodes={plugin.scheduledNodes} onPickDate={openDay} structuredEvidence={diagnostic.status === "connected"} /><CashflowLedger daily={filtered.daily} /><FindingsQueue findings={review.findings.slice(0, 4)} /></div>}
          {view === "evidence" && (diagnostic.status === "connected" && diagnostic.overview.developer ? <DeveloperDiagnostics data={diagnostic.overview.developer} /> : <DiagnosticEvidencePanel connection={diagnostic} onRetry={() => { setDiagnostic({ status: "connecting" }); loadDiagnostic(); }} />)}
          {view === "day" && <DayFilmstrip date={selectedDate && inRange(selectedDate) ? selectedDate : rangeDates.at(-1) ?? ""} dates={rangeDates} nodes={plugin.scheduledNodes} events={filtered.events} episodes={filtered.episodes} onDate={setSelectedDate} onEpisode={setSelectedEpisode} />}
          {view === "paths" && <PathLab cohorts={filteredCohorts} episodes={filtered.episodes} onSelectEpisode={setSelectedEpisode} start={startDate} end={endDate} diagnosticsAvailable={diagnosticsAvailable} />}
          {view === "findings" && <FindingsQueue findings={review.findings} />}
        </>}
      </section>
      {selectedEpisode && <EpisodeDrawer episode={selectedEpisode} onClose={() => setSelectedEpisode(null)} />}
    </main>
  );
}
