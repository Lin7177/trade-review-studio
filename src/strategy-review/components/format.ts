export const formatMoney = (value: number, compact = false) => {
  if (!Number.isFinite(value)) return "—";
  if (compact && Math.abs(value) >= 1e8) return `${(value / 1e8).toFixed(2)}亿`;
  if (compact && Math.abs(value) >= 1e4) return `${(value / 1e4).toFixed(1)}万`;
  return new Intl.NumberFormat("zh-CN", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value);
};

export const formatCount = (value: number) => new Intl.NumberFormat("zh-CN").format(value);

export const pathLabels: Record<string, string> = {
  "single-eod": "单次建仓 → EOD",
  "pyramid-eod": "金字塔 → EOD",
  "single-t3": "单次建仓 → T3",
  "pyramid-t3": "金字塔 → T3",
  "t3-reentry": "T3后同日复买",
  incomplete: "未闭环路径",
};
