import { ChevronLeft, ChevronRight } from "lucide-react";
import type { ClassifiedTrade, ScheduledNode, StrategyEpisode } from "../types";
import { formatMoney } from "./format";

function minuteOfDay(value: string) {
  const [hour, minute] = value.slice(0, 5).split(":").map(Number);
  return hour * 60 + minute;
}

export function DayFilmstrip({ date, dates, nodes, events, episodes, onDate, onEpisode }: { date: string; dates: string[]; nodes: ScheduledNode[]; events: ClassifiedTrade[]; episodes: StrategyEpisode[]; onDate: (date: string) => void; onEpisode: (episode: StrategyEpisode) => void }) {
  const dayEvents = events
    .filter((event) => event.date === date)
    .sort((a, b) => a.timestamp - b.timestamp || a.rowNumber - b.rowNumber);
  const dayEpisodes = episodes.filter((episode) => episode.date === date);
  const index = dates.indexOf(date);
  const previous = index > 0 ? dates[index - 1] : undefined;
  const next = index >= 0 && index < dates.length - 1 ? dates[index + 1] : undefined;
  const eventEpisodes = new Map(dayEpisodes.flatMap((episode) => episode.fills.map((fill) => [fill.id, episode])));

  return (
    <section className="strategy-panel day-filmstrip">
      <header>
        <button disabled={!previous} onClick={() => previous && onDate(previous)}><ChevronLeft size={16} /></button>
        <div className="strategy-panel-title"><div><span>INTRADAY STRATEGY FILM</span><h2>{date} · {nodes.length}节点成交影片</h2></div></div>
        <button disabled={!next} onClick={() => next && onDate(next)}><ChevronRight size={16} /></button>
      </header>
      <div className="filmstrip-track">
        {nodes.map((node, nodeIndex) => {
          const buys = dayEvents.filter((event) => event.eventKind === "node_buy" && event.scheduledNode === node.time);
          const nodeMinute = minuteOfDay(node.time);
          const nextMinute = nodeIndex < nodes.length - 1 && nodes[nodeIndex + 1].session === node.session ? minuteOfDay(nodes[nodeIndex + 1].time) : nodeMinute + 10;
          const exits = dayEvents.filter((event) => event.eventKind === "offcycle_sell" && minuteOfDay(event.time) > nodeMinute + 1 && minuteOfDay(event.time) <= nextMinute);
          return (
            <article key={node.time} className={`film-node ${buys.length ? "has-buy" : "no-buy"}`}>
              <div className="film-node-head"><b>{node.time}</b><span>{String(node.index + 1).padStart(2, "0")}</span></div>
              <div className="film-pulse"><strong>{buys.length}</strong><small>BUY</small></div>
              <p>{new Set(buys.map((event) => event.instrumentId)).size}券 · {formatMoney(buys.reduce((sum, event) => sum + event.notional, 0), true)}</p>
              <div className="film-exits">{exits.length ? <><i />T3 {exits.length}</> : <span>off-cycle ·</span>}</div>
              <div className="film-event-dots">
                {[...buys, ...exits].slice(0, 12).map((event) => <button key={event.id} className={event.side} title={`${event.time} ${event.instrumentId}`} onClick={() => { const episode = eventEpisodes.get(event.id); if (episode) onEpisode(episode); }} />)}
              </div>
            </article>
          );
        })}
        <article className="film-node film-eod">
          <div className="film-node-head"><b>EOD</b><span>FLAT</span></div>
          <div className="film-pulse"><strong>{dayEvents.filter((event) => event.eventKind === "eod_sell").length}</strong><small>FLAT</small></div>
          <p>eod_sell 实际成交</p><div className="film-exits"><i />日终归零</div>
        </article>
      </div>
      <div className="day-episode-list">
        {dayEpisodes.map((episode) => <button key={episode.id} onClick={() => onEpisode(episode)}><span>{episode.instrumentId}</span><em>{episode.firstNode ?? "—"} → {episode.exitKind.toUpperCase()}</em><b className={episode.netPnl >= 0 ? "positive" : "negative"}>{formatMoney(episode.netPnl)}</b></button>)}
      </div>
    </section>
  );
}
