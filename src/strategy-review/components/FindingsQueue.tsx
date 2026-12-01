import { Beaker, CircleAlert, FlaskConical } from "lucide-react";
import type { ReviewFinding } from "../types";
import { EvidenceBadge } from "./EvidenceBadge";

export function FindingsQueue({ findings }: { findings: ReviewFinding[] }) {
  return (
    <section className="strategy-panel findings-queue">
      <header><div className="strategy-panel-title"><Beaker size={18} /><div><span>RESEARCH BACKLOG</span><h2>发现与待验证实验</h2></div></div><small>事实先于参数</small></header>
      <div className="finding-list">
        {findings.map((finding, index) => (
          <article key={finding.id} className={`finding-card finding-${finding.tone}`}>
            <div className="finding-number">{String(index + 1).padStart(2, "0")}</div>
            <div className="finding-body">
              <div className="finding-title"><h3>{finding.title}</h3><EvidenceBadge level={finding.evidence} /></div>
              <p>{finding.fact}</p><strong>{finding.impact}</strong>
              <div className="finding-limit"><CircleAlert size={13} />{finding.limitation}</div>
              <div className="finding-experiment"><FlaskConical size={14} /><span>建议实验</span>{finding.experiment}</div>
            </div>
            <b className="finding-sample">N={finding.sampleSize}</b>
          </article>
        ))}
        {!findings.length && <div className="finding-empty">当前范围没有生成可行动的异常假设。</div>}
      </div>
    </section>
  );
}
