import type { EChartsOption } from "echarts";
import { useMemo } from "react";
import { EChart } from "../../components/EChart";
import type { ReviewDailySummary } from "../types";
import { formatMoney } from "./format";

export function CashflowLedger({ daily }: { daily: ReviewDailySummary[] }) {
  const gross = daily.reduce((sum, row) => sum + row.grossPnl, 0);
  const fees = daily.reduce((sum, row) => sum + row.fees, 0);
  const net = daily.reduce((sum, row) => sum + row.netPnl, 0);
  const option = useMemo<EChartsOption>(() => {
    const curve = daily.reduce<number[]>(
      (values, row) => [...values, (values.at(-1) ?? 0) + row.netPnl],
      [],
    );
    return {
      animationDuration: 450,
      grid: { left: 54, right: 18, top: 25, bottom: 28 },
      tooltip: { trigger: "axis", backgroundColor: "#0a111b", borderColor: "#314159", textStyle: { color: "#dce5f2", fontSize: 11 } },
      xAxis: { type: "category", data: daily.map((row) => row.date), axisLine: { lineStyle: { color: "#263449" } }, axisLabel: { color: "#5e6d82", fontSize: 9, hideOverlap: true }, axisTick: { show: false } },
      yAxis: { type: "value", splitLine: { lineStyle: { color: "#172131", type: "dashed" } }, axisLabel: { color: "#5e6d82", fontSize: 9, formatter: (value: number) => formatMoney(value, true) } },
      series: [{ type: "line", data: curve, symbol: "none", smooth: 0.12, lineStyle: { color: net >= 0 ? "#2dd4a8" : "#ff667a", width: 1.5 }, areaStyle: { color: net >= 0 ? "rgba(45,212,168,.08)" : "rgba(255,102,122,.08)" } }],
    };
  }, [daily, net]);

  return (
    <section className="strategy-panel cashflow-panel">
      <header><div className="strategy-panel-title"><div><span>REALIZED CASH LEDGER</span><h2>成交现金流会计分解</h2></div></div><small>不是账户净值 / 无费反事实</small></header>
      <div className="cashflow-waterfall">
        <div><span>成交毛盈亏</span><b className={gross >= 0 ? "positive" : "negative"}>{formatMoney(gross)}</b></div>
        <i>−</i>
        <div><span>显式佣金</span><b className={fees ? "fee-tone" : ""}>{formatMoney(fees)}</b></div>
        <i>=</i>
        <div className="cashflow-net"><span>净成交现金盈亏</span><b className={net >= 0 ? "positive" : "negative"}>{formatMoney(net)}</b></div>
      </div>
      <EChart className="strategy-cashflow-chart" option={option} />
    </section>
  );
}
