import type {
  CycleFill,
  IncompleteCycle,
  ReconstructionResult,
  RoundTrip,
  Trade,
} from "../domain/types";

const EPSILON = 1e-9;

interface ActiveCycle {
  id: string;
  instrumentId: string;
  direction: "long" | "short";
  startTime: string;
  position: number;
  cashFlow: number;
  openingNotional: number;
  fees: number;
  maxAbsPosition: number;
  fills: CycleFill[];
}

function sign(value: number) {
  return value > EPSILON ? 1 : value < -EPSILON ? -1 : 0;
}

function direction(position: number): "long" | "short" {
  return position >= 0 ? "long" : "short";
}

function remainingCycle(active: ActiveCycle | null): IncompleteCycle | undefined {
  if (!active) return undefined;
  const { id, instrumentId, direction, startTime, position, fills } = active;
  return { id, instrumentId, direction, startTime, position, fills, complete: false };
}

export function reconstructRoundTrips(trades: Trade[]): ReconstructionResult {
  const grouped = new Map<string, Trade[]>();
  trades.forEach((trade) => {
    const list = grouped.get(trade.instrumentId) ?? [];
    list.push(trade);
    grouped.set(trade.instrumentId, list);
  });

  const cycles: RoundTrip[] = [];
  const incomplete: IncompleteCycle[] = [];
  const annotatedTrades: CycleFill[] = [];
  let cycleCounter = 0;

  grouped.forEach((instrumentTrades, instrumentId) => {
    instrumentTrades.sort((a, b) => a.timestamp - b.timestamp || a.rowNumber - b.rowNumber);
    let active: ActiveCycle | null = null;

    const applyPiece = (trade: Trade, signedQuantity: number, allocatedFee: number) => {
      const oldPosition = active?.position ?? 0;
      if (!active) {
        cycleCounter += 1;
        active = {
          id: `cycle-${cycleCounter}`,
          instrumentId,
          direction: direction(signedQuantity),
          startTime: trade.datetime,
          position: 0,
          cashFlow: 0,
          openingNotional: 0,
          fees: 0,
          maxAbsPosition: 0,
          fills: [],
        };
      }

      const newPosition = oldPosition + signedQuantity;
      const pieceQuantity = Math.abs(signedQuantity);
      const pieceNotional = pieceQuantity * trade.price;
      if (Math.abs(newPosition) > Math.abs(oldPosition) + EPSILON) {
        active.openingNotional += pieceNotional;
      }
      active.cashFlow += signedQuantity > 0 ? -pieceNotional : pieceNotional;
      active.fees += allocatedFee;
      active.position = Math.abs(newPosition) < EPSILON ? 0 : newPosition;
      active.maxAbsPosition = Math.max(active.maxAbsPosition, Math.abs(active.position));

      const fill: CycleFill = {
        ...trade,
        id: `${trade.id}-${active.id}-${active.fills.length + 1}`,
        quantity: pieceQuantity,
        notional: pieceNotional,
        allocatedFee,
        fee: allocatedFee,
        positionAfter: active.position,
      };
      active.fills.push(fill);
      annotatedTrades.push(fill);

      if (active.position === 0) {
        const grossPnl = active.cashFlow;
        const netPnl = grossPnl - active.fees;
        const endTime = trade.datetime;
        cycles.push({
          id: active.id,
          instrumentId,
          direction: active.direction,
          startTime: active.startTime,
          endTime,
          closeDate: endTime.slice(0, 10),
          durationMs:
            new Date(endTime.replace(" ", "T")).getTime() -
            new Date(active.startTime.replace(" ", "T")).getTime(),
          openingNotional: active.openingNotional,
          grossPnl,
          fees: active.fees,
          netPnl,
          returnPct:
            active.openingNotional > 0 ? (netPnl / active.openingNotional) * 100 : 0,
          maxAbsPosition: active.maxAbsPosition,
          fills: active.fills,
          complete: true,
        });
        active = null;
      }
    };

    instrumentTrades.forEach((trade) => {
      let remaining = (trade.side === "buy" ? 1 : -1) * trade.quantity;
      const totalQuantity = trade.quantity;

      while (Math.abs(remaining) > EPSILON) {
        const position = active?.position ?? 0;
        const crossesZero =
          sign(position) !== 0 &&
          sign(remaining) !== sign(position) &&
          Math.abs(remaining) > Math.abs(position) + EPSILON;
        const piece = crossesZero ? -position : remaining;
        const pieceFee = trade.fee * (Math.abs(piece) / totalQuantity);
        applyPiece(trade, piece, pieceFee);
        remaining -= piece;
      }
    });

    const remaining = remainingCycle(active);
    if (remaining) incomplete.push(remaining);
  });

  cycles.sort(
    (a, b) =>
      new Date(a.endTime.replace(" ", "T")).getTime() -
      new Date(b.endTime.replace(" ", "T")).getTime(),
  );
  annotatedTrades.sort((a, b) => a.timestamp - b.timestamp || a.rowNumber - b.rowNumber);
  return { cycles, incomplete, annotatedTrades };
}
