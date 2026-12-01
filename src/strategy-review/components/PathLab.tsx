import { ArrowLeft, ArrowRight, ArrowUpRight, RotateCcw } from "lucide-react";
import { useMemo, useState } from "react";
import type { EpisodePathKind, PathCohort, StrategyEpisode } from "../types";
import { selectPathExamples } from "../pathExamples";
import { pathEpisodePage } from "../pathDrilldown";
import { EvidenceBadge } from "./EvidenceBadge";
import { formatMoney, pathLabels } from "./format";
import { SingleT3Analysis } from "./SingleT3Analysis";

export function PathLab({ cohorts, episodes, onSelectEpisode, start, end, diagnosticsAvailable }: { cohorts: PathCohort[]; episodes: StrategyEpisode[]; onSelectEpisode: (episode: StrategyEpisode) => void; start: string; end: string; diagnosticsAvailable: boolean }) {
  const [selectedPath, setSelectedPath] = useState<EpisodePathKind | null>(null);
  const [page, setPage] = useState(1);
  const visible = cohorts.filter((cohort) => cohort.sampleSize > 0);
  const notable = selectPathExamples(visible, episodes);
  const selectedCohort = visible.find((cohort) => cohort.pathKind === selectedPath);
  const drilldown = useMemo(() => selectedPath ? pathEpisodePage(episodes, selectedPath, page) : null, [episodes, page, selectedPath]);
  const rows = drilldown?.items ?? notable;
  const selectPath = (pathKind: EpisodePathKind) => {
    setSelectedPath((current) => current === pathKind ? null : pathKind);
    setPage(1);
  };
  return (
    <section className="strategy-panel path-lab">
      <header><div className="strategy-panel-title"><div><span>POSITION PATHOLOGY</span><h2>真实持仓路径实验室</h2></div></div><small>cohort相关性 · 非策略因果</small></header>
      <div className="path-cohort-grid">
        {visible.map((cohort) => (
          <button type="button" key={cohort.pathKind} className={selectedPath === cohort.pathKind ? "active" : ""} aria-pressed={selectedPath === cohort.pathKind} aria-label={`查看${pathLabels[cohort.pathKind]}的 ${cohort.sampleSize} 个样本`} onClick={() => selectPath(cohort.pathKind)}>
            <div><span>{pathLabels[cohort.pathKind]}</span><EvidenceBadge level={cohort.evidence} /></div>
            <strong>{cohort.sampleSize}<small> EPISODES</small></strong>
            <p>净额 <b className={cohort.netPnl >= 0 ? "positive" : "negative"}>{formatMoney(cohort.netPnl, true)}</b><em>胜率 {(cohort.winRate * 100).toFixed(1)}%</em></p>
          </button>
        ))}
      </div>
      {selectedPath === "single-t3" && diagnosticsAvailable && <SingleT3Analysis start={start} end={end} />}
      {selectedPath === "single-t3" && !diagnosticsAvailable && <div className="path-drilldown-note">单次建仓 → T3 的严格成交链与真实行情分析需要同 report 目录中的结构化诊断日志。当前仍可查看 CSV 路径样本。</div>}
      {selectedPath && selectedPath !== "single-t3" && <div className="path-drilldown-note">已切换到 {pathLabels[selectedPath]} 专属样本。该路径会复用共同统计骨架，但不会套用只属于 T3 的分析维度。</div>}
      <div className="path-sample-toolbar">
        <div><span>{selectedPath ? "FILTERED COHORT" : "COVERAGE SAMPLE"}</span><h3>{selectedPath ? `${pathLabels[selectedPath]} · 全部样本` : "全路径代表样本"}</h3></div>
        <div className="path-sample-status">
          {selectedPath && <button type="button" onClick={() => { setSelectedPath(null); setPage(1); }}><RotateCcw size={12} />全部路径</button>}
          <b>{drilldown ? `${drilldown.start}–${drilldown.end} / ${drilldown.total}` : `${notable.length} 个代表样本`}</b>
        </div>
      </div>
      <div className="path-table-wrap">
        <table className="strategy-table">
          <thead><tr><th>日期 / 转债</th><th>路径</th><th>买入次数</th><th>首入节点</th><th>墙钟持有</th><th>净现金盈亏</th><th /></tr></thead>
          <tbody>{rows.map((episode) => (
            <tr key={episode.id} onClick={() => onSelectEpisode(episode)}>
              <td><b>{episode.date}</b><span>{episode.instrumentId}</span></td>
              <td>{pathLabels[episode.pathKind]}</td><td>{episode.buyCount}</td><td>{episode.firstNode ?? "—"}</td><td>{Math.round(episode.durationMinutes)}m</td>
              <td className={episode.netPnl >= 0 ? "positive" : "negative"}>{formatMoney(episode.netPnl)}</td><td><ArrowUpRight size={13} /></td>
            </tr>
          ))}</tbody>
        </table>
      </div>
      {drilldown && drilldown.pageCount > 1 && <footer className="path-pagination">
        <button type="button" disabled={drilldown.page === 1} onClick={() => setPage((current) => Math.max(1, current - 1))}><ArrowLeft size={13} />上一页</button>
        <span>PAGE <b>{drilldown.page}</b> / {drilldown.pageCount}</span>
        <button type="button" disabled={drilldown.page === drilldown.pageCount} onClick={() => setPage((current) => Math.min(drilldown.pageCount, current + 1))}>下一页<ArrowRight size={13} /></button>
      </footer>}
      {selectedPath && selectedCohort && <p className="path-drilldown-note">当前展示 {pathLabels[selectedPath]} cohort 的真实 Episode。点击任一行，打开成交与持仓阶梯。</p>}
    </section>
  );
}
