import { DatabaseZap, RefreshCw, ShieldAlert } from "lucide-react";
import type { DiagnosticConnection } from "../evidence/types";

export function DiagnosticEvidencePanel({ connection, onRetry }: { connection: DiagnosticConnection; onRetry: () => void }) {
  if (connection.status === "connecting") {
    return <section className="strategy-panel diagnostic-evidence is-loading"><DatabaseZap size={20} /><div><span>STRUCTURED EVIDENCE</span><h2>正在连接本地诊断证据服务</h2></div></section>;
  }
  if (connection.status === "unavailable") {
    return <section className="strategy-panel diagnostic-evidence is-unavailable"><ShieldAlert size={20} /><div><span>CSV-ONLY FALLBACK</span><h2>当前仍使用成交记录复盘</h2><p>{connection.message}。启动本地服务后可看到节点失败阶段和减仓条件证据。</p></div><button onClick={onRetry}><RefreshCw size={13} />重试</button></section>;
  }

  const failures = connection.overview.nodes.filter((row) => row.failureStage !== "NONE").sort((a, b) => b.count - a.count).slice(0, 8);
  return <section className="strategy-panel diagnostic-evidence is-connected">
    <header><div><span>STRUCTURED EVIDENCE · OBSERVED</span><h2>策略诊断日志已接入</h2></div><b>LOCAL</b></header>
    <div className="diagnostic-evidence-metrics"><article><span>节点 heartbeat</span><strong>{connection.overview.nodeEvents}</strong></article><article><span>真实 CUT 动作</span><strong>{connection.overview.persistedReduceActions}</strong></article></div>
    {connection.overview.contractWarnings?.map((warning) => <p className="diagnostic-contract-warning" key={warning}><ShieldAlert size={13} />{warning}</p>)}
    <div className="diagnostic-evidence-columns">
      <div><h3>节点失败阶段</h3>{failures.length ? failures.map((row) => <p key={`${row.nodeIndex}-${row.status}-${row.failureStage}`}><span>{row.scheduledHm} · {row.failureStage}</span><b>{row.count}</b></p>) : <p><span>所选区间无失败节点</span><b>0</b></p>}</div>
      <div><h3>ReducePolicy 决策</h3>{connection.overview.reduceDecisions.slice(0, 8).map((row) => <p key={row.decision}><span>{row.decision}</span><b>{row.count}</b></p>)}</div>
    </div>
  </section>;
}
