export type TradeSide = "buy" | "sell";
export type PositionDirection = "long" | "short";

export interface Trade {
  id: string;
  rowNumber: number;
  datetime: string;
  timestamp: number;
  date: string;
  time: string;
  instrumentId: string;
  side: TradeSide;
  quantity: number;
  price: number;
  fee: number;
  notional: number;
}

export interface TradeIssue {
  rowNumber: number;
  message: string;
  raw?: Record<string, unknown>;
}

export interface ParsedTrades {
  trades: Trade[];
  issues: TradeIssue[];
}

export interface CycleFill extends Trade {
  allocatedFee: number;
  positionAfter: number;
}

export interface RoundTrip {
  id: string;
  instrumentId: string;
  direction: PositionDirection;
  startTime: string;
  endTime: string;
  closeDate: string;
  durationMs: number;
  openingNotional: number;
  grossPnl: number;
  fees: number;
  netPnl: number;
  returnPct: number;
  maxAbsPosition: number;
  fills: CycleFill[];
  complete: true;
}

export interface IncompleteCycle {
  id: string;
  instrumentId: string;
  direction: PositionDirection;
  startTime: string;
  position: number;
  fills: CycleFill[];
  complete: false;
}

export interface ReconstructionResult {
  cycles: RoundTrip[];
  incomplete: IncompleteCycle[];
  annotatedTrades: CycleFill[];
}

export interface DailySummary {
  date: string;
  netPnl: number;
  cumulativePnl: number;
  turnover: number;
  tradeCount: number;
  activeInstruments: number;
  closedCycles: number;
  wins: number;
  losses: number;
}

export interface DatasetSummary {
  firstDate: string;
  lastDate: string;
  tradeCount: number;
  instrumentCount: number;
  cycleCount: number;
  incompleteCount: number;
  totalPnl: number;
  grossProfit: number;
  grossLoss: number;
  winRate: number;
  profitFactor: number;
  fees: number;
  maxDrawdown: number;
}
