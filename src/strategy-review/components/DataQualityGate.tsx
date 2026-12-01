import { AlertOctagon, CheckCircle2, ClockAlert, DatabaseZap } from "lucide-react";
import type { QualityReport } from "../types";
import { EvidenceBadge } from "./EvidenceBadge";

export function DataQualityGate({ report }: { report: QualityReport }) {
  const blocked = report.blockingCount > 0;
  return (
    <section className={`strategy-panel quality-gate ${blocked ? "is-blocked" : "is-clear"}`}>
      <header>
        <div className="strategy-panel-title">
          {blocked ? <AlertOctagon size={19} /> : <CheckCircle2 size={19} />}
          <div><span>DATA TRUST GATE</span><h2>{blocked ? "分析口径被阻断" : "成交数据通过核心对账"}</h2></div>
        </div>
        <strong>{blocked ? `${report.blockingCount} BLOCKER` : "READY"}</strong>
      </header>
      <div className="quality-ledger">
        <div><DatabaseZap size={15} /><span>精确重复行</span><b>{report.exactDuplicateRows}</b></div>
        <div><ClockAlert size={15} /><span>时间倒退</span><b>{report.timeRegressions}</b></div>
        <div><span>负库存事件</span><b>{report.negativeInventoryEvents}</b></div>
        <div><span>日终未平组合</span><b>{report.nonFlatInstrumentDays}</b></div>
        <div><span>隐含费率分段</span><b>{report.feeRates.length || 1}</b></div>
      </div>
      {report.issues.length > 0 && (
        <div className="quality-issue-list">
          {report.issues.map((issue) => (
            <article key={issue.id} className={`quality-issue severity-${issue.severity}`}>
              <div><b>{issue.title}</b><p>{issue.detail}</p></div>
              <span>{issue.count}</span><EvidenceBadge level={issue.evidence} />
            </article>
          ))}
        </div>
      )}
    </section>
  );
}
