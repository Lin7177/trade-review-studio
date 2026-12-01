import type { EvidenceLevel } from "../types";

const labels: Record<EvidenceLevel, string> = {
  Observed: "成交直证",
  Reconciled: "对账派生",
  Assumed: "契约推测",
  Unavailable: "当前不可知",
};

export function EvidenceBadge({ level }: { level: EvidenceLevel }) {
  return <span className={`evidence-badge evidence-${level.toLowerCase()}`}>{labels[level]}</span>;
}
