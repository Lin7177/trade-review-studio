"use client";

import {
  Activity,
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  BarChart3,
  CalendarRange,
  ChevronDown,
  ChevronRight,
  CircleDollarSign,
  Clock3,
  FileSpreadsheet,
  Gauge,
  LineChart,
  Search,
  ShieldCheck,
  Upload,
  X,
  Zap,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { EChartsOption } from "echarts";
import { EChart } from "../src/components/EChart";
import { ModeGateway, type ReviewMode } from "../src/strategy-review/components/ModeGateway";
import { StrategyReviewWorkspace } from "../src/strategy-review/components/StrategyReviewWorkspace";
import { fetchActiveAccountTradeCsv, openReport, type OpenReportResult } from "../src/strategy-review/evidence/client";
import { getStrategyReviewPlugin } from "../src/strategy-review/registry";
import type { StrategyReviewPlugin } from "../src/strategy-review/types";
import type { StrategyReviewResult } from "../src/strategy-review/types";
import type { StrategyReviewWorkerRequest } from "../src/workers/strategyReviewRequest";
import type {
  CycleFill,
  DailySummary,
  DatasetSummary,
  ReconstructionResult,
  Trade,
  TradeIssue,
} from "../src/domain/types";

type View = "overview" | "day" | "instrument";

interface Dataset {
  fileName: string;
  trades: Trade[];
  issues: TradeIssue[];
  reconstruction: ReconstructionResult;
  daily: DailySummary[];
  summary: DatasetSummary;
  strategyReview: StrategyReviewResult;
}

const COLORS = {
  bg: "#080c13",
  panel: "#0d131e",
  grid: "#1b2636",
  muted: "#7c8aa0",
  text: "#dce5f2",
  cyan: "#34d6c7",
  blue: "#4d8dff",
  green: "#2dd4a8",
  red: "#ff667a",
  amber: "#f6b94b",
};

const formatMoney = (value: number, compact = false) => {
  if (!Number.isFinite(value)) return "—";
  if (compact && Math.abs(value) >= 1e8) return `${(value / 1e8).toFixed(2)}亿`;
  if (compact && Math.abs(value) >= 1e4) return `${(value / 1e4).toFixed(1)}万`;
  return new Intl.NumberFormat("zh-CN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(value);
};

const formatCount = (value: number) => new Intl.NumberFormat("zh-CN").format(value);

const formatDuration = (ms: number) => {
  const minutes = Math.max(0, Math.round(ms / 60000));
  if (minutes < 60) return `${minutes} 分钟`;
  if (minutes < 1440) return `${Math.floor(minutes / 60)}小时 ${minutes % 60}分`;
  return `${Math.floor(minutes / 1440)}天 ${Math.floor((minutes % 1440) / 60)}小时`;
};

const commonAxis = {
  axisLine: { lineStyle: { color: "#273548" } },
  axisTick: { show: false },
  axisLabel: { color: COLORS.muted, fontFamily: "var(--font-geist-mono)", fontSize: 10 },
  splitLine: { lineStyle: { color: "#172131", type: "dashed" as const } },
};

function MetricCard({
  label,
  value,
  detail,
  tone = "neutral",
  icon,
}: {
  label: string;
  value: string;
  detail: string;
  tone?: "positive" | "negative" | "neutral" | "amber";
  icon: React.ReactNode;
}) {
  return (
    <article className={`metric-card metric-${tone}`}>
      <div className="metric-top">
        <span>{label}</span>
        {icon}
      </div>
      <strong>{value}</strong>
      <small>{detail}</small>
    </article>
  );
}

function FileImporter({
  compact = false,
  busy,
  progress,
  progressMessage,
  error,
  onFile,
}: {
  compact?: boolean;
  busy: boolean;
  progress: number;
  progressMessage: string;
  error: string;
  onFile: (file: File) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);

  if (compact) {
    return (
      <>
        <input
          ref={input}
          type="file"
          accept=".csv,text/csv"
          hidden
          onChange={(event) => event.target.files?.[0] && onFile(event.target.files[0])}
        />
        <button className="primary-button" onClick={() => input.current?.click()}>
          <Upload size={15} />
          导入 CSV
        </button>
      </>
    );
  }

  return (
    <div
      className={`dropzone ${dragging ? "is-dragging" : ""}`}
      onDragOver={(event) => {
        event.preventDefault();
        setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={(event) => {
        event.preventDefault();
        setDragging(false);
        const file = event.dataTransfer.files[0];
        if (file) onFile(file);
      }}
    >
      <input
        ref={input}
        type="file"
        accept=".csv,text/csv"
        hidden
        onChange={(event) => event.target.files?.[0] && onFile(event.target.files[0])}
      />
      <div className="drop-icon">
        <FileSpreadsheet size={28} />
      </div>
      <span className="eyebrow">LOCAL-FIRST ANALYTICS</span>
      <h1>把每一笔成交，复原成可解释的策略行为。</h1>
      <p>
        拖入任意标准 <code>account_trade.csv</code>，在浏览器本地重建多空闭环、跨日收益和单券交易轨迹。
      </p>
      {busy ? (
        <div className="load-progress" aria-live="polite">
          <div className="progress-copy">
            <span>{progressMessage}</span>
            <b>{progress}%</b>
          </div>
          <div className="progress-track">
            <i style={{ width: `${progress}%` }} />
          </div>
        </div>
      ) : (
        <button className="hero-button" onClick={() => input.current?.click()}>
          <Upload size={17} />
          选择 CSV 文件
        </button>
      )}
      {error && <div className="import-error"><AlertTriangle size={15} />{error}</div>}
      <div className="privacy-note">
        <ShieldCheck size={14} />
        数据不会上传 · 支持多空与反手 · 未闭环持仓自动排除
      </div>
    </div>
  );
}

function OverviewChart({
  daily,
  onPickDate,
}: {
  daily: DailySummary[];
  onPickDate: (date: string) => void;
}) {
  const option = useMemo<EChartsOption>(
    () => ({
      animationDuration: 500,
      backgroundColor: "transparent",
      grid: [
        { left: 62, right: 24, top: 32, height: "53%" },
        { left: 62, right: 24, top: "72%", height: "15%" },
      ],
      tooltip: {
        trigger: "axis",
        backgroundColor: "#101926",
        borderColor: "#2a3b51",
        textStyle: { color: COLORS.text, fontSize: 12 },
        formatter: (raw: unknown) => {
          const params = raw as Array<{ axisValue: string; seriesName: string; value: number; color: string }>;
          if (!params?.length) return "";
          const row = daily.find((item) => item.date === params[0].axisValue);
          if (!row) return "";
          return `<div class="chart-tip"><b>${row.date}</b><span>当日已实现 <em style="color:${row.netPnl >= 0 ? COLORS.green : COLORS.red}">${formatMoney(row.netPnl)}</em></span><span>累计收益 <em>${formatMoney(row.cumulativePnl)}</em></span><span>成交金额 <em>${formatMoney(row.turnover, true)}</em></span><span>闭环 / 活跃券 <em>${row.closedCycles} / ${row.activeInstruments}</em></span></div>`;
        },
      },
      legend: {
        top: 0,
        right: 20,
        textStyle: { color: COLORS.muted, fontSize: 11 },
        itemWidth: 13,
        itemHeight: 7,
      },
      xAxis: [
        { type: "category", data: daily.map((row) => row.date), ...commonAxis, axisLabel: { ...commonAxis.axisLabel, hideOverlap: true } },
        { type: "category", gridIndex: 1, data: daily.map((row) => row.date), ...commonAxis, axisLabel: { show: false } },
      ],
      yAxis: [
        {
          type: "value",
          ...commonAxis,
          axisLabel: { ...commonAxis.axisLabel, formatter: (value: number) => formatMoney(value, true) },
        },
        {
          type: "value",
          gridIndex: 1,
          ...commonAxis,
          axisLabel: { ...commonAxis.axisLabel, formatter: (value: number) => formatMoney(value, true) },
        },
      ],
      dataZoom: [
        { type: "inside", xAxisIndex: [0, 1], filterMode: "filter" },
        {
          type: "slider",
          xAxisIndex: [0, 1],
          bottom: 4,
          height: 18,
          borderColor: "#1d2a3b",
          backgroundColor: "#0a1019",
          fillerColor: "rgba(77,141,255,.18)",
          handleStyle: { color: COLORS.blue, borderColor: COLORS.blue },
          textStyle: { color: COLORS.muted },
        },
      ],
      series: [
        {
          name: "每日收益",
          type: "bar",
          data: daily.map((row) => ({
            value: row.netPnl,
            itemStyle: { color: row.netPnl >= 0 ? COLORS.green : COLORS.red, opacity: 0.82 },
          })),
          barMaxWidth: 9,
        },
        {
          name: "累计收益",
          type: "line",
          data: daily.map((row) => row.cumulativePnl),
          showSymbol: false,
          smooth: 0.16,
          lineStyle: { color: COLORS.cyan, width: 2 },
          areaStyle: {
            color: {
              type: "linear",
              x: 0,
              y: 0,
              x2: 0,
              y2: 1,
              colorStops: [
                { offset: 0, color: "rgba(52,214,199,.22)" },
                { offset: 1, color: "rgba(52,214,199,0)" },
              ],
            },
          },
        },
        {
          name: "成交金额",
          type: "bar",
          xAxisIndex: 1,
          yAxisIndex: 1,
          data: daily.map((row) => row.turnover),
          itemStyle: { color: "#334b6b" },
          barMaxWidth: 8,
        },
      ],
    }),
    [daily],
  );

  const handleClick = useCallback(
    (params: unknown) => {
      const value = (params as { name?: string }).name;
      if (value) onPickDate(value);
    },
    [onPickDate],
  );

  return <EChart option={option} className="overview-chart" onClick={handleClick} />;
}

function DayTimeline({
  trades,
  date,
  onInstrument,
}: {
  trades: CycleFill[];
  date: string;
  onInstrument: (instrument: string) => void;
}) {
  const instruments = useMemo(() => {
    const turnover = new Map<string, number>();
    trades.forEach((trade) => turnover.set(trade.instrumentId, (turnover.get(trade.instrumentId) ?? 0) + trade.notional));
    return [...turnover.entries()].sort((a, b) => b[1] - a[1]).map(([id]) => id).slice(0, 40);
  }, [trades]);
  const visible = trades.filter((trade) => instruments.includes(trade.instrumentId));
  const option = useMemo<EChartsOption>(
    () => ({
      animation: false,
      grid: { left: 126, right: 24, top: 22, bottom: 50 },
      tooltip: {
        backgroundColor: "#101926",
        borderColor: "#2a3b51",
        textStyle: { color: COLORS.text },
        formatter: (raw: unknown) => {
          const point = raw as { data: { value: [number, string, number]; trade: CycleFill } };
          const trade = point.data.trade;
          return `<div class="chart-tip"><b>${trade.instrumentId}</b><span>${trade.datetime}</span><span>${trade.side === "buy" ? "买入" : "卖出"} <em>${formatCount(trade.quantity)} @ ${trade.price.toFixed(3)}</em></span><span>成交额 <em>${formatMoney(trade.notional, true)}</em></span><span>成交后持仓 <em>${formatCount(trade.positionAfter)}</em></span></div>`;
        },
      },
      xAxis: {
        type: "time",
        min: new Date(`${date}T09:15:00`).getTime(),
        max: new Date(`${date}T15:15:00`).getTime(),
        ...commonAxis,
        axisLabel: {
          ...commonAxis.axisLabel,
          formatter: (value: number) => new Date(value).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" }),
        },
      },
      yAxis: {
        type: "category",
        data: instruments,
        inverse: true,
        ...commonAxis,
        axisLabel: { color: "#a9bad0", fontFamily: "var(--font-geist-mono)", fontSize: 10 },
      },
      dataZoom: [
        { type: "inside", xAxisIndex: 0 },
        {
          type: "slider",
          xAxisIndex: 0,
          height: 18,
          bottom: 8,
          borderColor: "#1d2a3b",
          fillerColor: "rgba(77,141,255,.18)",
          handleStyle: { color: COLORS.blue },
          textStyle: { color: COLORS.muted },
        },
      ],
      series: [
        {
          type: "scatter",
          symbolSize: (value: number[]) => Math.max(7, Math.min(21, 5 + Math.sqrt(value[2]) / 85)),
          data: visible.map((trade) => ({
            value: [trade.timestamp, trade.instrumentId, trade.notional],
            trade,
            symbol: trade.side === "buy" ? "triangle" : "diamond",
            itemStyle: {
              color: trade.side === "buy" ? COLORS.green : COLORS.red,
              borderColor: "#081018",
              borderWidth: 1,
              opacity: 0.88,
            },
          })),
        },
      ],
    }),
    [visible, instruments, date],
  );
  const handleClick = useCallback(
    (params: unknown) => {
      const trade = (params as { data?: { trade?: CycleFill } }).data?.trade;
      if (trade) onInstrument(trade.instrumentId);
    },
    [onInstrument],
  );
  return <EChart option={option} className="timeline-chart" onClick={handleClick} />;
}

function InstrumentChart({ fills }: { fills: CycleFill[] }) {
  const option = useMemo<EChartsOption>(
    () => ({
      animationDuration: 450,
      grid: [
        { left: 62, right: 28, top: 32, height: "51%" },
        { left: 62, right: 28, top: "70%", height: "17%" },
      ],
      tooltip: {
        trigger: "axis",
        backgroundColor: "#101926",
        borderColor: "#2a3b51",
        textStyle: { color: COLORS.text },
      },
      legend: { right: 20, top: 0, textStyle: { color: COLORS.muted }, itemWidth: 13, itemHeight: 7 },
      xAxis: [
        { type: "time", ...commonAxis, axisLabel: { ...commonAxis.axisLabel, hideOverlap: true } },
        { type: "time", gridIndex: 1, ...commonAxis, axisLabel: { show: false } },
      ],
      yAxis: [
        { type: "value", scale: true, name: "成交价", nameTextStyle: { color: COLORS.muted }, ...commonAxis },
        {
          type: "value",
          gridIndex: 1,
          name: "持仓",
          nameTextStyle: { color: COLORS.muted },
          ...commonAxis,
          axisLabel: { ...commonAxis.axisLabel, formatter: (value: number) => formatCount(value) },
        },
      ],
      dataZoom: [
        { type: "inside", xAxisIndex: [0, 1] },
        {
          type: "slider",
          xAxisIndex: [0, 1],
          bottom: 5,
          height: 18,
          borderColor: "#1d2a3b",
          fillerColor: "rgba(77,141,255,.18)",
          handleStyle: { color: COLORS.blue },
          textStyle: { color: COLORS.muted },
        },
      ],
      series: [
        {
          name: "买入",
          type: "scatter",
          symbol: "triangle",
          symbolSize: 10,
          data: fills.filter((fill) => fill.side === "buy").map((fill) => [fill.timestamp, fill.price]),
          itemStyle: { color: COLORS.green },
        },
        {
          name: "卖出",
          type: "scatter",
          symbol: "diamond",
          symbolSize: 10,
          data: fills.filter((fill) => fill.side === "sell").map((fill) => [fill.timestamp, fill.price]),
          itemStyle: { color: COLORS.red },
        },
        {
          name: "持仓",
          type: "line",
          xAxisIndex: 1,
          yAxisIndex: 1,
          step: "end",
          showSymbol: false,
          data: fills.map((fill) => [fill.timestamp, fill.positionAfter]),
          lineStyle: { color: COLORS.blue, width: 1.7 },
          areaStyle: { color: "rgba(77,141,255,.14)" },
        },
      ],
    }),
    [fills],
  );
  return <EChart option={option} className="instrument-chart" />;
}

function AppSidebar({
  view,
  setView,
  dataset,
}: {
  view: View;
  setView: (view: View) => void;
  dataset: Dataset;
}) {
  const items: Array<{ key: View; label: string; icon: React.ReactNode }> = [
    { key: "overview", label: "跨日总览", icon: <BarChart3 size={17} /> },
    { key: "day", label: "单日复盘", icon: <Activity size={17} /> },
    { key: "instrument", label: "单券分析", icon: <LineChart size={17} /> },
  ];
  return (
    <aside className="sidebar">
      <div className="brand-mark"><span>TR</span></div>
      <nav>
        {items.map((item) => (
          <button
            key={item.key}
            className={view === item.key ? "active" : ""}
            onClick={() => setView(item.key)}
            title={item.label}
          >
            {item.icon}
            <span>{item.label}</span>
          </button>
        ))}
      </nav>
      <div className="sidebar-status">
        <i />
        <span>本地计算</span>
        <b>{formatCount(dataset.trades.length)}</b>
      </div>
    </aside>
  );
}

export default function TradeReviewStudio() {
  const [mode, setMode] = useState<ReviewMode | null>(null);
  const [dataset, setDataset] = useState<Dataset | null>(null);
  const [view, setView] = useState<View>("overview");
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(0);
  const [progressMessage, setProgressMessage] = useState("");
  const [error, setError] = useState("");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [selectedDate, setSelectedDate] = useState("");
  const [selectedInstrument, setSelectedInstrument] = useState("");
  const [instrumentSearch, setInstrumentSearch] = useState("");
  const [showQuality, setShowQuality] = useState(false);
  const [reportBinding, setReportBinding] = useState<OpenReportResult | null>(null);
  const workerRef = useRef<Worker | null>(null);
  const sampleLoadedRef = useRef<ReviewMode | null>(null);

  const importText = useCallback((csvText: string, fileName: string, strategyId?: string) => {
    workerRef.current?.terminate();
    setBusy(true);
    setProgress(5);
    setProgressMessage("正在读取文件…");
    setError("");
    const worker = new Worker(new URL("../src/workers/trade.worker.ts", import.meta.url), { type: "module" });
    workerRef.current = worker;
    worker.onmessage = (event) => {
      if (event.data.type === "progress") {
        setProgress(event.data.progress);
        setProgressMessage(event.data.message);
      } else if (event.data.type === "complete") {
        const next = event.data.payload as Dataset;
        setDataset(next);
        setStartDate(next.summary.firstDate);
        setEndDate(next.summary.lastDate);
        setSelectedDate(next.summary.lastDate);
        setSelectedInstrument(
          next.reconstruction.cycles[0]?.instrumentId ?? next.trades[0]?.instrumentId ?? "",
        );
        setProgress(100);
        setBusy(false);
        worker.terminate();
      } else if (event.data.type === "error") {
        setError(event.data.message);
        setBusy(false);
        worker.terminate();
      }
    };
    worker.onerror = () => {
      setError("分析线程启动失败，请刷新后重试");
      setBusy(false);
    };
    const request: StrategyReviewWorkerRequest = { csvText, fileName, strategyId };
    worker.postMessage(request);
  }, []);

  const onFile = useCallback(
    async (file: File) => {
      if (!file.name.toLowerCase().endsWith(".csv")) {
        setError("请选择 .csv 文件");
        return;
      }
      setReportBinding(null);
      importText(await file.text(), file.name, mode && mode !== "generic" ? mode : undefined);
    },
    [importText, mode],
  );

  const onReportPath = useCallback(async (reportPath: string) => {
    setBusy(true);
    setProgress(8);
    setProgressMessage("正在识别 report 目录并压实诊断日志…");
    setError("");
    try {
      const opened = await openReport(reportPath);
      setProgress(32);
      setProgressMessage("正在读取同批次 account_trade.csv…");
      const csvText = await fetchActiveAccountTradeCsv();
      setDataset(null);
      setReportBinding(opened);
      importText(csvText, `${opened.reportName} / ${opened.accountTradeFile}`, mode && mode !== "generic" ? mode : undefined);
    } catch (reason) {
      setBusy(false);
      setError(reason instanceof Error ? reason.message : "无法识别该 report 目录");
    }
  }, [importText, mode]);

  useEffect(() => {
    if (!mode) {
      sampleLoadedRef.current = null;
      return () => workerRef.current?.terminate();
    }
    if (sampleLoadedRef.current === mode) return () => workerRef.current?.terminate();
    sampleLoadedRef.current = mode;
    const samplePath = mode === "cb_intraday_rank_t0" ? "/sample/cb_intraday_rank_t0.csv" : "/sample/account_trade.csv";
    fetch(samplePath)
      .then((response) => response.text())
      .then((text) => importText(text, "课程合成示例 · 非真实交易", mode === "generic" ? undefined : mode))
      .catch(() => setBusy(false));
    return () => workerRef.current?.terminate();
  }, [importText, mode]);

  const filteredDaily = useMemo(
    () => dataset?.daily.filter((row) => (!startDate || row.date >= startDate) && (!endDate || row.date <= endDate)) ?? [],
    [dataset, startDate, endDate],
  );
  const filteredCycles = useMemo(
    () => dataset?.reconstruction.cycles.filter((cycle) => (!startDate || cycle.closeDate >= startDate) && (!endDate || cycle.closeDate <= endDate)) ?? [],
    [dataset, startDate, endDate],
  );
  const periodStats = useMemo(() => {
    const total = filteredCycles.reduce((sum, cycle) => sum + cycle.netPnl, 0);
    const wins = filteredCycles.filter((cycle) => cycle.netPnl > 0);
    const losses = filteredCycles.filter((cycle) => cycle.netPnl < 0);
    return {
      total,
      wins: wins.length,
      losses: losses.length,
      winRate: filteredCycles.length ? (wins.length / filteredCycles.length) * 100 : 0,
      profitFactor: losses.length
        ? wins.reduce((sum, cycle) => sum + cycle.netPnl, 0) /
          Math.abs(losses.reduce((sum, cycle) => sum + cycle.netPnl, 0))
        : Infinity,
      fees: filteredCycles.reduce((sum, cycle) => sum + cycle.fees, 0),
    };
  }, [filteredCycles]);

  const setPreset = (days?: number) => {
    if (!dataset) return;
    if (!days) {
      setStartDate(dataset.summary.firstDate);
      setEndDate(dataset.summary.lastDate);
      return;
    }
    const [year, month, day] = dataset.summary.lastDate.split("-").map(Number);
    const start = new Date(Date.UTC(year, month - 1, day));
    start.setUTCDate(start.getUTCDate() - days + 1);
    const candidate = start.toISOString().slice(0, 10);
    setStartDate(candidate < dataset.summary.firstDate ? dataset.summary.firstDate : candidate);
    setEndDate(dataset.summary.lastDate);
  };

  if (!mode) return <ModeGateway onSelect={setMode} />;

  if (!dataset) {
    return (
      <main className="import-shell">
        <div className="ambient-grid" />
        <header className="landing-header">
          <div className="wordmark"><span>TR</span> TRADE REVIEW STUDIO</div>
          <div className="status-chip"><i /> CLIENT-SIDE ONLY</div>
        </header>
        <FileImporter
          busy={busy}
          progress={progress}
          progressMessage={progressMessage}
          error={error}
          onFile={onFile}
        />
        <div className="format-strip">
          {["datetime", "instrument_id", "side", "quantity", "match_price", "fee"].map((field) => (
            <code key={field}>{field}</code>
          ))}
        </div>
      </main>
    );
  }

  const strategyPlugin: StrategyReviewPlugin | undefined = mode !== "generic" ? getStrategyReviewPlugin(mode) : undefined;
  if (mode !== "generic") {
    if (!strategyPlugin) {
      return <main className="import-shell"><p>未注册的策略复盘插件：{mode}</p></main>;
    }
    return <StrategyReviewWorkspace key={`${dataset.fileName}-${dataset.trades.length}-${strategyPlugin.id}-${reportBinding?.reportPath ?? "sample"}`} plugin={strategyPlugin} fileName={dataset.fileName} trades={dataset.trades} review={dataset.strategyReview} busy={busy} onFile={onFile} onReportPath={onReportPath} reportPath={reportBinding?.reportPath ?? ""} diagnosticsAvailable={strategyPlugin.id === "cb_intraday_rank_t0" && Boolean(reportBinding?.diagnosticsAvailable)} reportError={error} onChangeMode={(next) => { setReportBinding(null); setDataset(null); sampleLoadedRef.current = null; setMode(next); }} />;
  }

  const openDay = (date: string) => {
    setSelectedDate(date);
    setView("day");
  };
  const openInstrument = (instrument: string) => {
    setSelectedInstrument(instrument);
    setView("instrument");
  };
  const dayFills = dataset.reconstruction.annotatedTrades.filter((trade) => trade.date === selectedDate);
  const instruments = [...new Set(dataset.trades.map((trade) => trade.instrumentId))].filter((id) =>
    id.toLowerCase().includes(instrumentSearch.toLowerCase()),
  );
  const instrumentFills = dataset.reconstruction.annotatedTrades.filter(
    (fill) => fill.instrumentId === selectedInstrument,
  );
  const instrumentCycles = dataset.reconstruction.cycles.filter(
    (cycle) => cycle.instrumentId === selectedInstrument,
  );
  const instrumentPnl = instrumentCycles.reduce((sum, cycle) => sum + cycle.netPnl, 0);
  const instrumentWins = instrumentCycles.filter((cycle) => cycle.netPnl > 0).length;

  return (
    <main className="terminal-app">
      <AppSidebar view={view} setView={setView} dataset={dataset} />
      <section className="workspace">
        <header className="topbar">
          <div className="title-cluster">
            <div className="mobile-mark">TR</div>
            <div>
              <span className="eyebrow">TRADE REVIEW STUDIO / {view.toUpperCase()}</span>
              <h1>
                {view === "overview" && "跨日策略总览"}
                {view === "day" && `${selectedDate} · 单日交易解剖`}
                {view === "instrument" && `${selectedInstrument} · 单券闭环分析`}
              </h1>
            </div>
          </div>
          <div className="top-actions">
            <button className="file-pill" title={dataset.fileName}>
              <FileSpreadsheet size={14} />
              <span>{dataset.fileName}</span>
              <b>{formatCount(dataset.trades.length)} 笔</b>
            </button>
            {dataset.issues.length + dataset.summary.incompleteCount > 0 && (
              <button className="warning-button" onClick={() => setShowQuality(true)}>
                <AlertTriangle size={14} />
                {dataset.issues.length + dataset.summary.incompleteCount}
              </button>
            )}
            <FileImporter compact busy={busy} progress={progress} progressMessage={progressMessage} error={error} onFile={onFile} />
          </div>
        </header>

        {view === "overview" && (
          <>
            <div className="filterbar">
              <div className="date-control">
                <CalendarRange size={15} />
                <input type="date" value={startDate} min={dataset.summary.firstDate} max={endDate} onChange={(e) => setStartDate(e.target.value)} />
                <span>至</span>
                <input type="date" value={endDate} min={startDate} max={dataset.summary.lastDate} onChange={(e) => setEndDate(e.target.value)} />
              </div>
              <div className="preset-group">
                <button onClick={() => setPreset(30)}>近1月</button>
                <button onClick={() => setPreset(90)}>近3月</button>
                <button onClick={() => setPreset(365)}>近1年</button>
                <button className="active" onClick={() => setPreset()}>全部</button>
              </div>
              <span className="range-result">{filteredDaily.length} 个交易日</span>
            </div>

            <div className="metric-grid">
              <MetricCard
                label="累计已实现收益"
                value={`${periodStats.total >= 0 ? "+" : ""}${formatMoney(periodStats.total)}`}
                detail={`${startDate} → ${endDate}`}
                tone={periodStats.total >= 0 ? "positive" : "negative"}
                icon={periodStats.total >= 0 ? <ArrowUpRight size={17} /> : <ArrowDownRight size={17} />}
              />
              <MetricCard
                label="闭环胜率"
                value={`${periodStats.winRate.toFixed(1)}%`}
                detail={`${periodStats.wins} 盈利 / ${periodStats.losses} 亏损`}
                tone="neutral"
                icon={<Gauge size={17} />}
              />
              <MetricCard
                label="Profit Factor"
                value={Number.isFinite(periodStats.profitFactor) ? periodStats.profitFactor.toFixed(2) : "∞"}
                detail={`${filteredCycles.length} 个完整闭环`}
                tone="positive"
                icon={<Zap size={17} />}
              />
              <MetricCard
                label="最大已实现回撤"
                value={formatMoney(dataset.summary.maxDrawdown)}
                detail={`完整区间 · 手续费 ${formatMoney(periodStats.fees)}`}
                tone="negative"
                icon={<ArrowDownRight size={17} />}
              />
            </div>

            <div className="overview-layout">
              <article className="panel performance-panel">
                <div className="panel-header">
                  <div>
                    <span className="panel-kicker">REALIZED PERFORMANCE</span>
                    <h2>收益轨迹与交易活动</h2>
                  </div>
                  <div className="legend-note"><i className="green-dot" />盈利日 <i className="red-dot" />亏损日</div>
                </div>
                <OverviewChart daily={filteredDaily} onPickDate={openDay} />
              </article>
              <aside className="panel ranking-panel">
                <div className="panel-header">
                  <div>
                    <span className="panel-kicker">DAY RANKING</span>
                    <h2>关键交易日</h2>
                  </div>
                </div>
                <div className="ranking-section">
                  <span>收益最佳</span>
                  {[...filteredDaily].sort((a, b) => b.netPnl - a.netPnl).slice(0, 4).map((row, index) => (
                    <button key={row.date} onClick={() => openDay(row.date)}>
                      <b>{String(index + 1).padStart(2, "0")}</b>
                      <span>{row.date}<small>{row.tradeCount} 笔 · {row.activeInstruments} 券</small></span>
                      <em className={row.netPnl >= 0 ? "positive" : "negative"}>{row.netPnl >= 0 ? "+" : ""}{formatMoney(row.netPnl, true)}</em>
                      <ChevronRight size={14} />
                    </button>
                  ))}
                </div>
                <div className="ranking-section loss">
                  <span>回撤最大</span>
                  {[...filteredDaily].sort((a, b) => a.netPnl - b.netPnl).slice(0, 3).map((row) => (
                    <button key={row.date} onClick={() => openDay(row.date)}>
                      <b>—</b>
                      <span>{row.date}<small>{row.closedCycles} 闭环</small></span>
                      <em className="negative">{formatMoney(row.netPnl, true)}</em>
                      <ChevronRight size={14} />
                    </button>
                  ))}
                </div>
              </aside>
            </div>
          </>
        )}

        {view === "day" && (
          <>
            <div className="filterbar day-filterbar">
              <div className="date-control">
                <CalendarRange size={15} />
                <input
                  type="date"
                  value={selectedDate}
                  min={dataset.summary.firstDate}
                  max={dataset.summary.lastDate}
                  onChange={(event) => setSelectedDate(event.target.value)}
                />
              </div>
              <div className="day-summary">
                <span><b>{dayFills.length}</b> 成交</span>
                <span><b>{new Set(dayFills.map((fill) => fill.instrumentId)).size}</b> 转债</span>
                <span><b>{dataset.reconstruction.cycles.filter((cycle) => cycle.closeDate === selectedDate).length}</b> 闭环</span>
              </div>
              <button className="ghost-button" onClick={() => setView("overview")}><ChevronDown size={14} /> 返回总览</button>
            </div>
            <article className="panel timeline-panel">
              <div className="panel-header">
                <div>
                  <span className="panel-kicker">INTRADAY EXECUTION MAP</span>
                  <h2>多券成交时间轴</h2>
                </div>
                <div className="legend-note"><i className="green-triangle" />买入 <i className="red-diamond" />卖出 · 标记大小代表成交额</div>
              </div>
              {dayFills.length ? (
                <DayTimeline trades={dayFills} date={selectedDate} onInstrument={openInstrument} />
              ) : (
                <div className="empty-panel"><Clock3 size={28} /><b>这一天没有成交</b><span>选择有交易记录的日期继续复盘</span></div>
              )}
            </article>
            <div className="day-table panel">
              <div className="panel-header">
                <div><span className="panel-kicker">TRADE TAPE</span><h2>成交明细</h2></div>
              </div>
              <div className="table-scroll">
                <table>
                  <thead><tr><th>时间</th><th>转债</th><th>方向</th><th>数量</th><th>成交价</th><th>成交额</th><th>成交后持仓</th></tr></thead>
                  <tbody>
                    {dayFills.slice(0, 200).map((fill) => (
                      <tr key={fill.id} onClick={() => openInstrument(fill.instrumentId)}>
                        <td className="mono">{fill.time}</td><td className="instrument-link">{fill.instrumentId}</td>
                        <td><span className={`side-tag ${fill.side}`}>{fill.side === "buy" ? "买入" : "卖出"}</span></td>
                        <td>{formatCount(fill.quantity)}</td><td>{fill.price.toFixed(3)}</td><td>{formatMoney(fill.notional)}</td>
                        <td className={fill.positionAfter >= 0 ? "positive" : "negative"}>{formatCount(fill.positionAfter)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </>
        )}

        {view === "instrument" && (
          <>
            <div className="instrument-toolbar">
              <div className="instrument-picker">
                <Search size={15} />
                <input value={instrumentSearch} onChange={(e) => setInstrumentSearch(e.target.value)} placeholder="搜索转债代码" />
                <div className="picker-menu">
                  {instruments.slice(0, 8).map((instrument) => (
                    <button key={instrument} className={instrument === selectedInstrument ? "active" : ""} onClick={() => { setSelectedInstrument(instrument); setInstrumentSearch(""); }}>
                      {instrument}<ChevronRight size={13} />
                    </button>
                  ))}
                </div>
              </div>
              <div className="instrument-inline-stats">
                <span>净收益 <b className={instrumentPnl >= 0 ? "positive" : "negative"}>{instrumentPnl >= 0 ? "+" : ""}{formatMoney(instrumentPnl)}</b></span>
                <span>闭环 <b>{instrumentCycles.length}</b></span>
                <span>胜率 <b>{instrumentCycles.length ? ((instrumentWins / instrumentCycles.length) * 100).toFixed(1) : "0.0"}%</b></span>
                <span>成交 <b>{instrumentFills.length}</b></span>
              </div>
            </div>
            <div className="instrument-layout">
              <article className="panel instrument-visual">
                <div className="panel-header">
                  <div><span className="panel-kicker">PRICE × POSITION</span><h2>成交价格与有符号持仓</h2></div>
                  <div className="legend-note">滚轮缩放 · 拖拽横轴 · 支持跨年观察</div>
                </div>
                {instrumentFills.length ? <InstrumentChart fills={instrumentFills} /> : <div className="empty-panel">暂无成交</div>}
              </article>
              <aside className="panel behavior-panel">
                <div className="panel-header"><div><span className="panel-kicker">BEHAVIOR PROFILE</span><h2>交易画像</h2></div></div>
                <div className="behavior-grid">
                  <div><span>平均持有</span><b>{instrumentCycles.length ? formatDuration(instrumentCycles.reduce((sum, cycle) => sum + cycle.durationMs, 0) / instrumentCycles.length) : "—"}</b></div>
                  <div><span>盈亏比</span><b>{(() => { const w=instrumentCycles.filter(c=>c.netPnl>0); const l=instrumentCycles.filter(c=>c.netPnl<0); const aw=w.length?w.reduce((s,c)=>s+c.netPnl,0)/w.length:0; const al=l.length?Math.abs(l.reduce((s,c)=>s+c.netPnl,0)/l.length):0; return al?(aw/al).toFixed(2):"∞"; })()}</b></div>
                  <div><span>最大盈利</span><b className="positive">{formatMoney(Math.max(0, ...instrumentCycles.map((cycle) => cycle.netPnl)))}</b></div>
                  <div><span>最大亏损</span><b className="negative">{formatMoney(Math.min(0, ...instrumentCycles.map((cycle) => cycle.netPnl)))}</b></div>
                </div>
                <div className="direction-split">
                  <span>闭环方向</span>
                  <div><i style={{ width: `${instrumentCycles.length ? (instrumentCycles.filter(c=>c.direction==="long").length/instrumentCycles.length)*100 : 0}%` }} /></div>
                  <small>多头 {instrumentCycles.filter(c=>c.direction==="long").length} · 空头 {instrumentCycles.filter(c=>c.direction==="short").length}</small>
                </div>
              </aside>
            </div>
            <article className="panel cycle-table">
              <div className="panel-header">
                <div><span className="panel-kicker">ROUND TRIP LEDGER</span><h2>完整交易闭环</h2></div>
                <span className="definition-badge"><CircleDollarSign size={13} /> 清仓日归因</span>
              </div>
              <div className="table-scroll">
                <table>
                  <thead><tr><th>#</th><th>方向</th><th>开始</th><th>结束</th><th>持有</th><th>最大仓位</th><th>开仓金额</th><th>手续费</th><th>净收益</th><th>收益率</th><th>成交</th></tr></thead>
                  <tbody>
                    {instrumentCycles.slice().reverse().map((cycle, index) => (
                      <tr key={cycle.id}>
                        <td className="mono">{String(instrumentCycles.length - index).padStart(3, "0")}</td>
                        <td><span className={`direction-tag ${cycle.direction}`}>{cycle.direction === "long" ? "多头" : "空头"}</span></td>
                        <td className="mono">{cycle.startTime}</td><td className="mono">{cycle.endTime}</td><td>{formatDuration(cycle.durationMs)}</td>
                        <td>{formatCount(cycle.maxAbsPosition)}</td><td>{formatMoney(cycle.openingNotional, true)}</td><td>{formatMoney(cycle.fees)}</td>
                        <td className={cycle.netPnl >= 0 ? "positive" : "negative"}>{cycle.netPnl >= 0 ? "+" : ""}{formatMoney(cycle.netPnl)}</td>
                        <td className={cycle.returnPct >= 0 ? "positive" : "negative"}>{cycle.returnPct >= 0 ? "+" : ""}{cycle.returnPct.toFixed(3)}%</td>
                        <td>{cycle.fills.length}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </article>
          </>
        )}
      </section>

      {showQuality && (
        <div className="drawer-backdrop" onClick={() => setShowQuality(false)}>
          <aside className="quality-drawer" onClick={(event) => event.stopPropagation()}>
            <header><div><span className="panel-kicker">DATA QUALITY</span><h2>数据质量报告</h2></div><button onClick={() => setShowQuality(false)}><X size={18} /></button></header>
            <div className="quality-summary">
              <div><b>{dataset.issues.length}</b><span>无效行</span></div>
              <div><b>{dataset.summary.incompleteCount}</b><span>未闭环持仓</span></div>
              <div><b>{dataset.summary.cycleCount}</b><span>有效闭环</span></div>
            </div>
            <p className="quality-copy">无效行和未闭环持仓不会进入收益、胜率或回撤统计，但会保留在此处供核对。</p>
            <section>
              <h3>未闭环持仓</h3>
              {dataset.reconstruction.incomplete.slice(0, 20).map((item) => (
                <div className="issue-row" key={item.id}><AlertTriangle size={14} /><span><b>{item.instrumentId}</b>{item.direction === "long" ? "多头" : "空头"} · 始于 {item.startTime}</span><em>{formatCount(item.position)}</em></div>
              ))}
            </section>
            <section>
              <h3>CSV 异常行</h3>
              {dataset.issues.length === 0 && <div className="quality-ok"><ShieldCheck size={16} />未发现字段或数值异常</div>}
              {dataset.issues.slice(0, 50).map((issue) => (
                <div className="issue-row" key={`${issue.rowNumber}-${issue.message}`}><AlertTriangle size={14} /><span><b>第 {issue.rowNumber} 行</b>{issue.message}</span></div>
              ))}
            </section>
          </aside>
        </div>
      )}
    </main>
  );
}
