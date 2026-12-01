import type { CSSProperties } from "react";
import type { NodeDayCell, ScheduledNode } from "../types";
import { formatMoney } from "./format";

export function NodeHeartbeat({ cells, nodes, onPickDate, structuredEvidence = false }: { cells: NodeDayCell[]; nodes: ScheduledNode[]; onPickDate: (date: string) => void; structuredEvidence?: boolean }) {
  const dates = [...new Set(cells.map((cell) => cell.date))];
  const maxBuy = Math.max(1, ...cells.map((cell) => cell.buyCount));
  const totals = nodes.map((node) => {
    const nodeCells = cells.filter((cell) => cell.nodeTime === node.time);
    return { node, buys: nodeCells.reduce((sum, cell) => sum + cell.buyCount, 0), activeDays: nodeCells.filter((cell) => cell.buyCount > 0).length, notional: nodeCells.reduce((sum, cell) => sum + cell.buyNotional, 0) };
  });
  const lookup = new Map(cells.map((cell) => [`${cell.date}|${cell.nodeTime}`, cell]));

  return (
    <section className="strategy-panel heartbeat-panel">
      <header>
        <div className="strategy-panel-title"><div><span>{nodes.length}-NODE EXECUTION ECG</span><h2>{nodes.length}个计划节点的成交心电图</h2></div></div>
        <small>{structuredEvidence ? "fill热图 · heartbeat由诊断日志直证" : "空格只代表无fill · heartbeat未知"}</small>
      </header>
      <div className="node-summary-strip">
        {totals.map(({ node, buys, activeDays, notional }) => (
          <div key={node.time} className={buys ? "has-pulse" : "no-pulse"}>
            <b>{node.time}</b><strong>{buys}</strong><span>{activeDays}/{dates.length}日</span><em>{formatMoney(notional, true)}</em>
          </div>
        ))}
      </div>
      <div className="heartbeat-scroll">
        <div className="heartbeat-grid" style={{ gridTemplateColumns: `82px repeat(${nodes.length}, minmax(22px, 1fr))` }}>
          <div className="heartbeat-corner">DATE / NODE</div>
          {nodes.map((node) => <div className="heartbeat-head" key={node.time}>{node.time}</div>)}
          {dates.map((date) => (
            <div className="heartbeat-row" key={date} style={{ display: "contents" }}>
              <button className="heartbeat-date" onClick={() => onPickDate(date)}>{date.slice(5)}</button>
              {nodes.map((node) => {
                const cell = lookup.get(`${date}|${node.time}`)!;
                const alpha = cell.buyCount ? 0.2 + (cell.buyCount / maxBuy) * 0.8 : 0;
                return <button key={node.time} className={`heartbeat-cell ${cell.buyCount ? "active" : "empty"}`} style={cell.buyCount ? { "--pulse": alpha } as CSSProperties : undefined} onClick={() => onPickDate(date)} title={`${date} ${node.time} · BUY ${cell.buyCount}笔 · ${cell.instrumentCount}券 · ${formatMoney(cell.buyNotional)}`}><span>{cell.buyCount || "·"}</span></button>;
              })}
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
