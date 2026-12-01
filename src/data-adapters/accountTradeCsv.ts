import Papa from "papaparse";
import type { ParsedTrades, Trade, TradeIssue, TradeSide } from "../domain/types";

export const REQUIRED_COLUMNS = [
  "datetime",
  "instrument_id",
  "side",
  "quantity",
  "match_price",
  "fee",
] as const;

function parseSide(value: unknown): TradeSide | null {
  const side = String(value ?? "").trim().toLowerCase();
  if (side === "buy" || side === "b" || side === "买入") return "buy";
  if (side === "sell" || side === "s" || side === "卖出") return "sell";
  return null;
}

function normalizeRow(
  raw: Record<string, unknown>,
  index: number,
): { trade?: Trade; issue?: TradeIssue } {
  const rowNumber = index + 2;
  const datetime = String(raw.datetime ?? "").trim();
  const instrumentId = String(raw.instrument_id ?? "").trim();
  const side = parseSide(raw.side);
  const quantity = Number(raw.quantity);
  const price = Number(raw.match_price);
  const fee = Number(raw.fee);
  const timestamp = new Date(datetime.replace(" ", "T")).getTime();

  const reasons: string[] = [];
  if (!datetime || !Number.isFinite(timestamp)) reasons.push("成交时间无效");
  if (!instrumentId) reasons.push("转债代码为空");
  if (!side) reasons.push("方向必须为 buy 或 sell");
  if (!Number.isFinite(quantity) || quantity <= 0) reasons.push("数量必须大于 0");
  if (!Number.isFinite(price) || price <= 0) reasons.push("成交价必须大于 0");
  if (!Number.isFinite(fee) || fee < 0) reasons.push("手续费必须大于等于 0");

  if (reasons.length) {
    return {
      issue: { rowNumber, message: reasons.join("；"), raw },
    };
  }

  const date = datetime.slice(0, 10);
  const time = datetime.length >= 19 ? datetime.slice(11, 19) : datetime.slice(11);
  return {
    trade: {
      id: `row-${rowNumber}`,
      rowNumber,
      datetime,
      timestamp,
      date,
      time,
      instrumentId,
      side: side!,
      quantity,
      price,
      fee,
      notional: quantity * price,
    },
  };
}

export function parseAccountTradeCsv(csvText: string): ParsedTrades {
  const parsed = Papa.parse<Record<string, unknown>>(csvText, {
    header: true,
    skipEmptyLines: "greedy",
    transformHeader: (header) => header.trim().toLowerCase(),
  });

  const fields = parsed.meta.fields ?? [];
  const missing = REQUIRED_COLUMNS.filter((column) => !fields.includes(column));
  if (missing.length) {
    throw new Error(`缺少必需字段：${missing.join(", ")}`);
  }

  const trades: Trade[] = [];
  const issues: TradeIssue[] = parsed.errors.map((error) => ({
    rowNumber: error.row === undefined ? 1 : error.row + 2,
    message: error.message,
  }));

  parsed.data.forEach((row, index) => {
    const result = normalizeRow(row, index);
    if (result.trade) trades.push(result.trade);
    if (result.issue) issues.push(result.issue);
  });

  trades.sort(
    (a, b) =>
      a.instrumentId.localeCompare(b.instrumentId) ||
      a.timestamp - b.timestamp ||
      a.rowNumber - b.rowNumber,
  );
  return { trades, issues };
}
