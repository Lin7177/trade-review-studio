import { Link2, X } from "lucide-react";
import type { StrategyEpisode } from "../types";
import { EvidenceBadge } from "./EvidenceBadge";
import { formatMoney, pathLabels } from "./format";

export function EpisodeDrawer({ episode, onClose }: { episode: StrategyEpisode; onClose: () => void }) {
  return (
    <div className="episode-backdrop" onClick={onClose}>
      <aside className="episode-drawer" onClick={(event) => event.stopPropagation()}>
        <header><div><span>EPISODE EVIDENCE / {episode.date}</span><h2>{episode.instrumentId}</h2></div><button onClick={onClose}><X size={18} /></button></header>
        <div className="episode-contract">
          <div><span>路径</span><b>{pathLabels[episode.pathKind]}</b></div><EvidenceBadge level={episode.evidence} />
          {episode.reentryOf && <p><Link2 size={13} />承接同券T3退出：{episode.reentryOf}</p>}
        </div>
        <div className="episode-metrics">
          <div><span>首入节点</span><b>{episode.firstNode ?? "—"}</b></div><div><span>买入次数</span><b>{episode.buyCount}</b></div>
          <div><span>墙钟持有时间</span><b>{Math.round(episode.durationMinutes)}m</b></div><div><span>峰值数量</span><b>{episode.maxPosition}</b></div>
          <div><span>成交毛盈亏</span><b className={episode.grossPnl >= 0 ? "positive" : "negative"}>{formatMoney(episode.grossPnl)}</b></div><div><span>显式费用</span><b>{formatMoney(episode.fees)}</b></div>
          <div className="episode-net"><span>净成交现金盈亏</span><b className={episode.netPnl >= 0 ? "positive" : "negative"}>{formatMoney(episode.netPnl)}</b></div>
        </div>
        <section className="episode-path">
          <h3>真实成交与持仓阶梯</h3>
          {episode.fills.map((fill, index) => (
            <article key={`${fill.id}-${index}`} className={`episode-fill fill-${fill.side}`}>
              <div className="episode-fill-time"><b>{fill.time.slice(0, 5)}</b><span>{fill.scheduledNode ? `节点 ${fill.scheduledNode}` : fill.eventKind === "eod_sell" ? "EOD" : "off-cycle"}</span></div>
              <i />
              <div className="episode-fill-main"><strong>{fill.side === "buy" ? "买入 / 加仓" : "卖出 / 归零"}</strong><p>{fill.quantity} × {fill.price.toFixed(3)} · {formatMoney(fill.notional)}</p><small>成交后持仓 {fill.positionAfter} · 均价 {fill.averageCostAfter ? fill.averageCostAfter.toFixed(3) : "—"}</small></div>
              <em>{fill.fee ? `费 ${formatMoney(fill.fee)}` : "零费"}</em>
            </article>
          ))}
        </section>
        <div className="episode-caveat"><b>证据边界</b>这里只连接真实成交点与库存变化。CSV没有分钟行情、预测值或未卖反事实，因此不计算持仓内最大回撤，也不评价T3是否“救回”损失。</div>
      </aside>
    </div>
  );
}
