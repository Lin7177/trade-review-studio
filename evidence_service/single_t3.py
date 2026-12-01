from __future__ import annotations

import json
import math
from collections import Counter
from dataclasses import dataclass
from statistics import mean, median
from typing import Any, Protocol


ANALYSIS_VERSION = "1.0.0"
DISPLAY_NODES = (
    "10:00", "10:10", "10:20", "10:30", "10:40", "10:50", "11:00", "11:10", "11:20",
    "13:00", "13:10", "13:20", "13:30", "13:40", "13:50", "14:00", "14:10", "14:20",
)


class MarketReader(Protocol):
    def get_bar(self, instrument_id: str, trade_date: str, hhmm: str) -> Any | None: ...


@dataclass(frozen=True)
class StrictEpisode:
    episode_id: str
    trade_date: str
    instrument_id: str
    entry_node: int
    entry_fill_time: str
    entry_fill_price: float
    exit_fill_time: str
    exit_fill_price: float
    quantity: float
    entry_fee: float
    exit_fee: float
    evaluation_time: str
    policy_name: str
    policy_version: str
    policy_params_hash: str
    reason_codes: tuple[str, ...]

    @property
    def entry_notional(self) -> float:
        return self.quantity * self.entry_fill_price

    @property
    def gross_pnl(self) -> float:
        return self.quantity * (self.exit_fill_price - self.entry_fill_price)

    @property
    def net_pnl(self) -> float:
        return self.gross_pnl - self.entry_fee - self.exit_fee

    @property
    def gross_return(self) -> float:
        return self.gross_pnl / self.entry_notional

    @property
    def net_return(self) -> float:
        return self.net_pnl / self.entry_notional


def _percentile(values: list[float], q: float) -> float | None:
    if not values:
        return None
    ordered = sorted(values)
    position = (len(ordered) - 1) * q
    lo, hi = math.floor(position), math.ceil(position)
    if lo == hi:
        return ordered[lo]
    return ordered[lo] * (hi - position) + ordered[hi] * (position - lo)


def _bar_price(bar: Any | None, field: str = "close") -> float | None:
    if bar is None:
        return None
    value = bar.get(field) if isinstance(bar, dict) else getattr(bar, field, None)
    try:
        result = float(value)
    except (TypeError, ValueError):
        return None
    return result if result > 0 and math.isfinite(result) else None


def next_node_after(hhmm: str) -> str | None:
    return next((node for node in DISPLAY_NODES if node > hhmm), None)


def classify_market_path(next_return: float | None, eod_return: float | None, neutral_band: float) -> str:
    if next_return is None or eod_return is None:
        return "missing"
    if abs(next_return) <= neutral_band or abs(eod_return) <= neutral_band:
        return "neutral"
    if next_return > 0 and eod_return > 0:
        return "next_up_eod_up"
    if next_return > 0 and eod_return < 0:
        return "next_up_eod_down"
    if next_return < 0 and eod_return > 0:
        return "next_down_eod_up"
    return "next_down_eod_down"


def _strict_rows(store: Any, start: str | None, end: str | None) -> tuple[list[StrictEpisode], int]:
    where, date_params = store._date_clause(start, end)
    date_predicate = where.replace("trade_date", "r.trade_date")
    sql = f"""
        WITH lots AS (
          SELECT * FROM read_parquet(?, union_by_name=true, hive_partitioning=true)
        ), cuts AS (
          SELECT * FROM read_parquet(?, union_by_name=true, hive_partitioning=true) r
          {date_predicate}
        ), fills AS (
          SELECT * FROM read_parquet(?, union_by_name=true, hive_partitioning=true)
          WHERE state = 'FILLED' AND COALESCE(ambiguous_join, false) = false
        ), closes AS (
          SELECT * FROM read_parquet(?, union_by_name=true, hive_partitioning=true)
          WHERE event_type = 'FULL_CLOSE' AND COALESCE(close_kind, '') <> 'FLAT_CLOSE'
        )
        SELECT CONCAT(pc.position_episode_id, ':', r.reduce_event_id), CAST(r.trade_date AS VARCHAR), r.instrument_id, l.node_index,
               eb.fill_ts, eb.fill_price, xs.fill_ts, xs.fill_price,
               eb.filled_qty, COALESCE(eb.fee, 0), COALESCE(xs.fee, 0), r.evaluation_ts,
               r.policy_name, r.policy_version, r.policy_params_hash, r.reason_codes_json
        FROM cuts r
        JOIN fills xs ON xs.instrument_id = r.instrument_id AND xs.trade_date = r.trade_date
                     AND xs.side = 'SELL' AND xs.source_type = 'reduce'
                     AND TRY_CAST(xs.fill_ts AS TIMESTAMP) = TRY_CAST(r.evaluation_ts AS TIMESTAMP) + INTERVAL 1 MINUTE
                     AND xs.filled_qty = r.reduce_quantity
        JOIN closes pc ON pc.instrument_id = r.instrument_id AND pc.trade_date = r.trade_date
                      AND TRY_CAST(pc.ts AS TIMESTAMP) = TRY_CAST(xs.fill_ts AS TIMESTAMP)
                      AND json_array_length(pc.lots_json) = 1
        JOIN lots l ON l.trade_date = r.trade_date
                   AND l.entry_lot_id = json_extract_string(pc.lots_json, '$[0]')
        JOIN fills eb ON eb.order_id = l.order_id AND eb.side = 'BUY'
        WHERE r.final_decision = 'CUT'
          AND eb.filled_qty = eb.intended_qty AND xs.filled_qty = xs.intended_qty
          AND eb.filled_qty = xs.filled_qty AND xs.filled_qty = r.reduce_quantity
          AND eb.fill_price > 0 AND xs.fill_price > 0
          AND COALESCE(eb.skipped_reason_inferred, false) = false
          AND COALESCE(xs.skipped_reason_inferred, false) = false
          AND NOT EXISTS (
            SELECT 1 FROM fills later
            WHERE later.side = 'BUY' AND later.instrument_id = r.instrument_id AND later.trade_date = r.trade_date
              AND TRY_CAST(later.fill_ts AS TIMESTAMP) > TRY_CAST(xs.fill_ts AS TIMESTAMP)
          )
        ORDER BY r.trade_date, r.instrument_id
    """
    params = [
        store._glob("entry_lot"), store._glob("reduce"),
        *date_params, store._glob("order_fill_filled"), store._glob("position_episode"),
    ]
    rows = store.db.execute(sql, params).fetchall()
    total_cuts = store.db.execute(
        f"SELECT COUNT(*) FROM read_parquet(?, union_by_name=true, hive_partitioning=true) r {date_predicate}",
        [store._glob("reduce"), *date_params],
    ).fetchone()[0]
    episodes: list[StrictEpisode] = []
    for row in rows:
        try:
            reasons = tuple(json.loads(row[15] or "[]"))
        except (json.JSONDecodeError, TypeError):
            reasons = ()
        episodes.append(StrictEpisode(
            episode_id=str(row[0]), trade_date=str(row[1]), instrument_id=str(row[2]), entry_node=int(row[3]),
            entry_fill_time=str(row[4]), entry_fill_price=float(row[5]), exit_fill_time=str(row[6]),
            exit_fill_price=float(row[7]), quantity=float(row[8]), entry_fee=float(row[9]), exit_fee=float(row[10]),
            evaluation_time=str(row[11]), policy_name=str(row[12] or "unknown"), policy_version=str(row[13] or "unknown"),
            policy_params_hash=str(row[14] or "unknown"), reason_codes=reasons,
        ))
    return episodes, int(total_cuts)


def analyze_single_t3(store: Any, start: str | None = None, end: str | None = None, market: MarketReader | None = None) -> dict[str, Any]:
    all_episodes, total_cuts = _strict_rows(store, start, end)
    policy_groups = Counter((episode.policy_name, episode.policy_version, episode.policy_params_hash) for episode in all_episodes)
    selected_policy = policy_groups.most_common(1)[0][0] if policy_groups else None
    episodes = [
        episode for episode in all_episodes
        if selected_policy is None or (episode.policy_name, episode.policy_version, episode.policy_params_hash) == selected_policy
    ]
    policy_mismatch_count = len(all_episodes) - len(episodes)
    net_returns = [episode.net_return for episode in episodes]
    gross_returns = [episode.gross_return for episode in episodes]
    fee_rates = [(episode.entry_fee + episode.exit_fee) / episode.entry_notional for episode in episodes]
    neutral_band = max(0.0005, median(fee_rates) if fee_rates else 0.0)
    samples: list[dict[str, Any]] = []
    quadrant_counts: Counter[str] = Counter()
    market_matched = 0

    for episode in episodes:
        exit_hhmm = episode.exit_fill_time[11:16]
        next_hhmm = next_node_after(exit_hhmm)
        next_price = _bar_price(market.get_bar(episode.instrument_id, episode.trade_date, next_hhmm)) if market and next_hhmm else None
        eod_price = _bar_price(market.get_bar(episode.instrument_id, episode.trade_date, "14:55")) if market else None
        next_return = next_price / episode.exit_fill_price - 1 if next_price else None
        eod_return = eod_price / episode.exit_fill_price - 1 if eod_price else None
        quadrant = classify_market_path(next_return, eod_return, neutral_band)
        quadrant_counts[quadrant] += 1
        if next_return is not None and eod_return is not None:
            market_matched += 1
        samples.append({
            "episodeId": episode.episode_id, "date": episode.trade_date, "instrumentId": episode.instrument_id,
            "entryNode": DISPLAY_NODES[episode.entry_node] if 0 <= episode.entry_node < len(DISPLAY_NODES) else None,
            "entryFillTime": episode.entry_fill_time, "t3FillTime": episode.exit_fill_time,
            "entryFillPrice": episode.entry_fill_price, "t3FillPrice": episode.exit_fill_price,
            "quantity": episode.quantity, "grossPnl": episode.gross_pnl, "netPnl": episode.net_pnl,
            "grossReturn": episode.gross_return, "netReturn": episode.net_return,
            "entryNotional": episode.entry_notional, "fees": episode.entry_fee + episode.exit_fee,
            "nextNode": next_hhmm, "nextReturn": next_return, "eodReturn": eod_return,
            "quadrant": quadrant, "reasonCodes": list(episode.reason_codes), "evidence": "Reconciled",
        })

    labels = {
        "next_down_eod_down": "继续走弱",
        "next_up_eod_up": "持续反弹",
        "next_up_eod_down": "先反弹后转弱",
        "next_down_eod_up": "先走弱后反弹",
        "neutral": "中性区间",
        "missing": "行情缺失",
    }
    quadrant_rows = []
    for key in (*labels.keys(),):
        members = [sample for sample in samples if sample["quadrant"] == key]
        quadrant_rows.append({
            "key": key, "label": labels[key], "count": len(members),
            "share": len(members) / len(samples) if samples else 0,
            "meanNetReturn": mean([sample["netReturn"] for sample in members]) if members else None,
        })

    reason_counts = Counter(reason for episode in episodes for reason in episode.reason_codes)
    worst = sorted(samples, key=lambda item: item["netReturn"])[:5]
    best = sorted(samples, key=lambda item: item["netReturn"], reverse=True)[:5]
    win_rate = sum(value > 0 for value in net_returns) / len(net_returns) if net_returns else 0
    dominant = quadrant_counts.most_common(1)[0][0] if quadrant_counts else None
    loss_triggered = reason_counts.get("ABS_LOSS_HIT", 0)
    if episodes and win_rate == 0 and loss_triggered == len(episodes):
        conclusion = f"0% 胜率首先是 cohort 定义结果：{len(episodes)} 个严格样本全部是 ABS_LOSS_HIT 后的真实 CUT 成交。"
    else:
        conclusion = f"严格样本 {len(episodes)} 个，真实成交净胜率 {win_rate:.1%}。"
    eod_rebound = quadrant_counts["next_up_eod_up"] + quadrant_counts["next_down_eod_up"]
    eod_weakness = quadrant_counts["next_up_eod_down"] + quadrant_counts["next_down_eod_down"]
    market_detail = (
        f"在 next 与 EOD 均可对账的 {market_matched} 个样本中，EOD 反弹 {eod_rebound} 个、EOD 继续偏弱 {eod_weakness} 个；"
        + (f"单一最大象限是“{labels[dominant]}”。" if dominant else "")
    )
    trading_days = len({episode.trade_date for episode in episodes})
    instruments = len({episode.instrument_id for episode in episodes})
    excluded = max(0, total_cuts - len(episodes))
    market_status = "unavailable" if market is None else ("available" if market_matched == len(episodes) else "partial")

    def axis(field: str) -> dict[str, int]:
        values = [sample[field] for sample in samples]
        return {
            "positive": sum(value is not None and value > neutral_band for value in values),
            "negative": sum(value is not None and value < -neutral_band for value in values),
            "neutral": sum(value is not None and abs(value) <= neutral_band for value in values),
            "missing": sum(value is None for value in values),
        }

    warnings = ["CUT-only 日志没有 KEEP / eligible 分母；终止条件只表示卖出事实，不构成因果解释。"]
    if policy_mismatch_count:
        warnings.append(f"已按 policy/version/paramsHash 隔离，另有 {policy_mismatch_count} 个不同政策样本未混入。")
    if market_status != "available":
        warnings.append("真实分钟行情未完全匹配；缺失结果保持 Unavailable。")
    return {
        "schemaVersion": ANALYSIS_VERSION, "pathKind": "single-t3",
        "evidence": "Reconciled" if episodes else "Unavailable",
        "status": "ready" if episodes else "empty", "availability": "available" if episodes else "unavailable",
        "startDate": start, "endDate": end,
        "conclusion": {
            "headline": conclusion,
            "detail": market_detail + " 这用于判断卖出是否可能过早，不把事后相关性写成策略因果。",
            "tone": "negative" if win_rate < 0.5 else "positive",
        },
        "coverage": {
            "totalCutCandidates": total_cuts, "strictEpisodes": len(episodes), "eligibleEpisodes": total_cuts,
            "excludedEpisodes": excluded, "coverageRate": len(episodes) / total_cuts if total_cuts else None,
            "tradingDays": trading_days, "instruments": instruments,
            "marketMatched": market_matched, "marketMissing": len(episodes) - market_matched,
            "marketStatus": market_status, "neutralBand": neutral_band, "neutralBandEvidence": "Assumed",
            "excludedByReason": ([{"reason": "非严格单 lot / 成交链不完整 / join 歧义", "count": excluded - policy_mismatch_count}] if excluded - policy_mismatch_count > 0 else [])
                + ([{"reason": "政策版本或参数指纹不同", "count": policy_mismatch_count}] if policy_mismatch_count else []),
        },
        "commonStats": {
            "strictEpisodes": len(episodes), "excludedEpisodes": excluded, "tradingDays": trading_days,
            "sampleSize": len(episodes), "instruments": instruments,
            "grossReturnMean": mean(gross_returns) if gross_returns else None,
            "netReturnMean": mean(net_returns) if net_returns else None,
            "medianNetReturn": median(net_returns) if net_returns else None,
            "p05NetReturn": _percentile(net_returns, 0.05), "winRate": win_rate,
            "entryNotional": sum(episode.entry_notional for episode in episodes),
            "grossPnl": sum(episode.gross_pnl for episode in episodes),
            "fees": sum(episode.entry_fee + episode.exit_fee for episode in episodes),
            "netPnl": sum(episode.net_pnl for episode in episodes),
            "p25NetReturn": _percentile(net_returns, 0.25), "p75NetReturn": _percentile(net_returns, 0.75),
            "worstNetReturn": min(net_returns) if net_returns else None,
        },
        "marketOutcome": {
            "anchorCount": market_matched, "neutralBand": neutral_band, "marketStatus": market_status,
            "nextNode": axis("nextReturn"), "eod": axis("eodReturn"), "quadrants": quadrant_rows,
        },
        "policyTermination": {
            "name": selected_policy[0] if selected_policy else None,
            "version": selected_policy[1] if selected_policy else None,
            "paramsHash": selected_policy[2] if selected_policy else None,
            "cutCount": len(episodes), "reason": "持久化 CUT 政策终止事实（非因果解释）",
            "causal": False, "denominatorAvailable": False,
            "denominatorNote": "当前仅持久化 CUT；KEEP / eligible 分母不可用，不能计算触发率或原因份额。",
            "reasonCodes": [{"reason": code, "count": count} for code, count in reason_counts.most_common()],
        },
        "counterexamples": {"negative": worst, "positive": best},
        "samples": samples[:2000], "warnings": warnings,
        "unavailableReason": None if episodes else "没有满足严格成交链的单次建仓 → T3 样本",
        "limitations": [
            "CUT-only 日志没有 KEEP/eligible 分母，不能据此声称因果原因或触发率。",
            "中性带当前采用显式费用地板；历史成交偏差不足时证据等级为 Assumed。",
            "next/EOD 是事后市场结果，不是可用于 T3 决策的特征。",
        ],
    }
