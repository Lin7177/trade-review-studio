import type {
  DailySummary,
  DatasetSummary,
  ReconstructionResult,
  Trade,
} from "../domain/types";

export function aggregateDaily(
  trades: Trade[],
  result: ReconstructionResult,
): DailySummary[] {
  const byDate = new Map<
    string,
    Omit<DailySummary, "date" | "cumulativePnl"> & { instruments: Set<string> }
  >();

  const ensure = (date: string) => {
    if (!byDate.has(date)) {
      byDate.set(date, {
        netPnl: 0,
        turnover: 0,
        tradeCount: 0,
        activeInstruments: 0,
        closedCycles: 0,
        wins: 0,
        losses: 0,
        instruments: new Set<string>(),
      });
    }
    return byDate.get(date)!;
  };

  trades.forEach((trade) => {
    const row = ensure(trade.date);
    row.turnover += trade.notional;
    row.tradeCount += 1;
    row.instruments.add(trade.instrumentId);
  });

  result.cycles.forEach((cycle) => {
    const row = ensure(cycle.closeDate);
    row.netPnl += cycle.netPnl;
    row.closedCycles += 1;
    if (cycle.netPnl > 0) row.wins += 1;
    if (cycle.netPnl < 0) row.losses += 1;
  });

  let cumulativePnl = 0;
  return [...byDate.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, row]) => {
      cumulativePnl += row.netPnl;
      return {
        date,
        netPnl: row.netPnl,
        cumulativePnl,
        turnover: row.turnover,
        tradeCount: row.tradeCount,
        activeInstruments: row.instruments.size,
        closedCycles: row.closedCycles,
        wins: row.wins,
        losses: row.losses,
      };
    });
}

export function summarizeDataset(
  trades: Trade[],
  result: ReconstructionResult,
  daily: DailySummary[],
): DatasetSummary {
  const wins = result.cycles.filter((cycle) => cycle.netPnl > 0);
  const losses = result.cycles.filter((cycle) => cycle.netPnl < 0);
  const grossProfit = wins.reduce((sum, cycle) => sum + cycle.netPnl, 0);
  const grossLoss = losses.reduce((sum, cycle) => sum + cycle.netPnl, 0);
  const totalPnl = grossProfit + grossLoss;
  let peak = 0;
  let maxDrawdown = 0;
  daily.forEach((row) => {
    peak = Math.max(peak, row.cumulativePnl);
    maxDrawdown = Math.min(maxDrawdown, row.cumulativePnl - peak);
  });

  return {
    firstDate: daily[0]?.date ?? "—",
    lastDate: daily.at(-1)?.date ?? "—",
    tradeCount: trades.length,
    instrumentCount: new Set(trades.map((trade) => trade.instrumentId)).size,
    cycleCount: result.cycles.length,
    incompleteCount: result.incomplete.length,
    totalPnl,
    grossProfit,
    grossLoss,
    winRate: result.cycles.length ? (wins.length / result.cycles.length) * 100 : 0,
    profitFactor: grossLoss < 0 ? grossProfit / Math.abs(grossLoss) : grossProfit > 0 ? Infinity : 0,
    fees: result.cycles.reduce((sum, cycle) => sum + cycle.fees, 0),
    maxDrawdown,
  };
}
