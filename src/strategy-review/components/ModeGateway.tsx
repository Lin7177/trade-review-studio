import { Activity, ArrowRight, Layers3, ShieldCheck } from "lucide-react";
import { useSyncExternalStore } from "react";
import { listStrategyReviewPlugins } from "../registry";
import type { StrategyReviewPlugin } from "../types";

export type ReviewMode = "generic" | StrategyReviewPlugin["id"];

const CB_STRATEGY_ID = "cb_intraday_rank_t0";
// The server renders the choices before their client-side handlers exist.
const subscribeToHydration = () => () => {};
const onClient = () => true;
const onServer = () => false;

export function ModeGateway({ onSelect }: { onSelect: (mode: ReviewMode) => void }) {
  const plugins = listStrategyReviewPlugins();
  const interactive = useSyncExternalStore(subscribeToHydration, onClient, onServer);
  return (
    <main className="mode-gateway">
      <div className="mode-grid-glow" />
      <header className="mode-gateway-header">
        <div className="wordmark"><span>TR</span> TRADE REVIEW STUDIO</div>
        <div className="status-chip"><i /> LOCAL EVIDENCE LAB</div>
      </header>
      <section className="mode-intro">
        <span className="mode-index">00 / SELECT REVIEW CONTRACT</span>
        <h1>先选择你想用什么<br />语言审视这笔交易。</h1>
        <p>同一份成交记录，可以被当成通用账本，也可以进入理解策略时序的专属实验室。</p>
      </section>
      <section className="mode-options">
        <button disabled={!interactive} className="mode-option mode-option-generic" onClick={() => onSelect("generic")}>
          <div className="mode-option-icon"><Layers3 size={24} /></div>
          <span>01 / GENERAL LEDGER</span>
          <h2>普通模式</h2>
          <p>跨日总览、单日成交、单券闭环。适合任何标准 account_trade.csv。</p>
          <footer><em>通用成交语义</em><ArrowRight size={17} /></footer>
        </button>
        {plugins.map((plugin, index) => (
          <button disabled={!interactive} key={plugin.id} className="mode-option mode-option-strategy" onClick={() => onSelect(plugin.id)}>
            <div className="mode-option-icon"><Activity size={24} /></div>
            <span>{String(index + 2).padStart(2, "0")} / STRATEGY-SPECIFIC</span>
            <h2>{plugin.name}</h2>
            <p><code>{plugin.id}</code> · {plugin.id === CB_STRATEGY_ID ? `${plugin.scheduledNodes.length}节点心电图、持仓路径病理、T3后复买与证据化实验假设。` : plugin.description}</p>
            <footer><em>专属策略契约</em><ArrowRight size={17} /></footer>
          </button>
        ))}
      </section>
      <div className="mode-privacy"><ShieldCheck size={14} /> CSV只在浏览器本地解析 · 不上传交易记录</div>
    </main>
  );
}
