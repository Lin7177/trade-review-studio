from __future__ import annotations

import hashlib
import json
from pathlib import Path
from typing import Any

import duckdb


class EvidenceStoreError(RuntimeError):
    pass


def _sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for block in iter(lambda: handle.read(1 << 20), b""):
            digest.update(block)
    return digest.hexdigest()


class EvidenceStore:
    ALLOWED_EVENTS = {"node", "instrument", "entry_lot", "position_episode", "reduce", "order_fill", "order_fill_filled", "eod"}
    # Node 9 is intentionally logged/called back at 13:01 while the product
    # displays it as the scheduled 13:00 node. This is a strategy contract,
    # not a clock-drift warning.
    EXPECTED_NODE_TIMES = ["10:00", "10:10", "10:20", "10:30", "10:40", "10:50", "11:00", "11:10", "11:20", "13:01", "13:10", "13:20", "13:30", "13:40", "13:50", "14:00", "14:10", "14:20"]

    def __init__(self, report_dir: str | Path):
        self.report_dir = Path(report_dir).resolve()
        self.diag_dir = self.report_dir / "back_diag"
        self.parquet_root = self.diag_dir / "parquet_v2"
        catalog_path = self.parquet_root / "evidence_catalog.json"
        manifest_path = self.diag_dir / "review_run_manifest.json"
        if not catalog_path.is_file() or not manifest_path.is_file():
            raise EvidenceStoreError("evidence catalog or source manifest is missing")
        self.catalog = json.loads(catalog_path.read_text(encoding="utf-8"))
        if not self.catalog.get("complete"):
            raise EvidenceStoreError("evidence catalog is incomplete")
        if self.catalog.get("source_manifest_sha256") != _sha256(manifest_path):
            raise EvidenceStoreError("evidence catalog is stale; re-run compaction")
        self.source_manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
        if self.catalog.get("reduce_eval_mode") != "cut_only":
            raise EvidenceStoreError("legacy reduce_evaluation persistence is unsupported; rebuild with CUT-only diagnostics")
        self._events = {item["event_type"] for item in self.catalog.get("events", [])}
        self.db = duckdb.connect(":memory:")

    def close(self) -> None:
        self.db.close()

    def manifest(self) -> dict[str, Any]:
        return {
            "schemaVersion": "1.0.0",
            "strategyId": self.source_manifest.get("strategy_id", "cb_intraday_rank_t0"),
            "caseId": self.source_manifest.get("case_id"),
            "sourceSchemaVersion": self.catalog.get("source_schema_version"),
            "diagComplete": bool(self.source_manifest.get("diag_complete")),
            "totalRows": int(self.catalog.get("total_rows", 0)),
            "parquetBytes": int(self.catalog.get("parquet_bytes", 0)),
            "events": self.catalog.get("events", []),
            "reduceEvalMode": "cut_only",
            "capabilities": self.catalog.get("capabilities", {}),
        }

    def _glob(self, event_type: str) -> str:
        if event_type not in self.ALLOWED_EVENTS or event_type not in self._events:
            raise EvidenceStoreError(f"event type unavailable: {event_type}")
        return (self.parquet_root / event_type / "**" / "*.parquet").as_posix()

    @staticmethod
    def _date_clause(start: str | None, end: str | None) -> tuple[str, list[Any]]:
        clauses: list[str] = []
        params: list[Any] = []
        if start:
            clauses.append("trade_date >= ?")
            params.append(start)
        if end:
            clauses.append("trade_date <= ?")
            params.append(end)
        return (" WHERE " + " AND ".join(clauses) if clauses else ""), params

    def overview(self, start: str | None = None, end: str | None = None) -> dict[str, Any]:
        node_rows = self.node_summary(start, end)
        reduce_rows = self.reduce_summary(start, end) if "reduce" in self._events else []
        observed_times = {(int(row["nodeIndex"]), str(row["scheduledHm"])) for row in node_rows}
        warnings = [
            f"节点 {index} 诊断日志时点为 {actual}，复盘契约预期 {self.EXPECTED_NODE_TIMES[index]}"
            for index, actual in sorted(observed_times)
            if 0 <= index < len(self.EXPECTED_NODE_TIMES) and actual != self.EXPECTED_NODE_TIMES[index]
        ]
        return {
            "schemaVersion": "1.0.0",
            "evidence": "Observed",
            "startDate": start,
            "endDate": end,
            "nodeEvents": sum(int(row["count"]) for row in node_rows),
            "reduceEvaluations": None,
            "persistedReduceActions": sum(int(row["count"]) for row in reduce_rows),
            "reducePersistence": {
                "mode": "cut_only",
                "modeSource": self.catalog.get("reduce_eval_mode_source"),
                "denominatorAvailable": False,
                "keepReconstructionAvailable": bool(self.source_manifest.get("catalog_path")),
                "catalogPath": self.source_manifest.get("catalog_path"),
            },
            "nodes": node_rows,
            "reduceDecisions": reduce_rows,
            "contractWarnings": warnings,
            "developer": self.developer_dashboard(start, end),
        }

    def _grouped(self, sql: str, event_type: str, start: str | None, end: str | None, keys: list[str]) -> list[dict[str, Any]]:
        where, params = self._date_clause(start, end)
        predicate = " AND " if where else " WHERE "
        rows = self.db.execute(sql.format(where=where, predicate=predicate), [self._glob(event_type), *params]).fetchall()
        return [dict(zip(keys, row)) for row in rows]

    def developer_dashboard(self, start: str | None = None, end: str | None = None) -> dict[str, Any]:
        where, params = self._date_clause(start, end)
        funnel = self.db.execute(f"""
            SELECT COUNT(*)::BIGINT, SUM(universe_count)::BIGINT, SUM(candidate_count)::BIGINT,
                   SUM(prediction_count)::BIGINT, SUM(order_intent_count)::BIGINT
            FROM read_parquet(?, union_by_name=true, hive_partitioning=true) {where}
        """, [self._glob("node"), *params]).fetchone()

        actions = self._grouped("""
            SELECT final_action, COUNT(*)::BIGINT AS count
            FROM read_parquet(?, union_by_name=true, hive_partitioning=true) {where}
            GROUP BY final_action ORDER BY count DESC
        """, "instrument", start, end, ["action", "count"]) if "instrument" in self._events else []
        gate_failures = self._grouped("""
            SELECT json_extract_string(j.value, '$.name') AS gate, COUNT(*)::BIGINT AS count
            FROM read_parquet(?, union_by_name=true, hive_partitioning=true) t, json_each(t.gates_json) j
            {where}{predicate}CAST(json_extract(j.value, '$.passed') AS BOOLEAN) = false
            GROUP BY gate ORDER BY count DESC
        """, "instrument", start, end, ["gate", "count"]) if "instrument" in self._events else []
        node_drops = self._grouped("""
            SELECT j.key AS reason, SUM(TRY_CAST(j.value AS BIGINT))::BIGINT AS count
            FROM read_parquet(?, union_by_name=true, hive_partitioning=true) t, json_each(t.stage_drop_counts_json) j
            {where}{predicate}TRY_CAST(j.value AS BIGINT) IS NOT NULL
            GROUP BY reason HAVING count > 0 ORDER BY count DESC
        """, "node", start, end, ["reason", "count"])
        cut_conditions = self._grouped("""
            SELECT json_extract_string(j.value, '$.condition_name') AS condition, COUNT(*)::BIGINT AS count
            FROM read_parquet(?, union_by_name=true, hive_partitioning=true) t, json_each(t.conditions_json) j
            {where}{predicate}CAST(json_extract(j.value, '$.passed') AS BOOLEAN) = true
            GROUP BY condition ORDER BY count DESC
        """, "reduce", start, end, ["condition", "count"]) if "reduce" in self._events else []
        orders = self._grouped("""
            SELECT state, source_type, side, COUNT(*)::BIGINT AS count,
                   SUM(COALESCE(filled_qty, 0))::DOUBLE AS filled_quantity,
                   SUM(COALESCE(fee, 0))::DOUBLE AS fees
            FROM read_parquet(?, union_by_name=true, hive_partitioning=true) {where}
            GROUP BY state, source_type, side ORDER BY count DESC
        """, "order_fill_filled", start, end, ["state", "sourceType", "side", "count", "filledQuantity", "fees"]) if "order_fill_filled" in self._events else []
        episodes = self._grouped("""
            SELECT event_type, COALESCE(close_kind, 'NONE') AS close_kind, COUNT(*)::BIGINT AS count
            FROM read_parquet(?, union_by_name=true, hive_partitioning=true) {where}
            GROUP BY event_type, close_kind ORDER BY count DESC
        """, "position_episode", start, end, ["eventType", "closeKind", "count"]) if "position_episode" in self._events else []
        lots = self._grouped("""
            SELECT lot_kind, COUNT(*)::BIGINT AS count, SUM(COALESCE(filled_qty, 0))::DOUBLE AS quantity
            FROM read_parquet(?, union_by_name=true, hive_partitioning=true) {where}
            GROUP BY lot_kind ORDER BY count DESC
        """, "entry_lot", start, end, ["lotKind", "count", "quantity"]) if "entry_lot" in self._events else []
        cuts = self.db.execute(f"""
            SELECT trade_date, instrument_id, evaluation_ts, realized_return_signal,
                   held_nodes, rg_breadth, reduce_quantity, conditions_json
            FROM read_parquet(?, union_by_name=true, hive_partitioning=true)
            {where}{' AND' if where else ' WHERE'} final_decision = 'CUT'
            ORDER BY ABS(realized_return_signal) DESC LIMIT 100
        """, [self._glob("reduce"), *params]).fetchall() if "reduce" in self._events else []
        cut_details = [dict(zip(["tradeDate", "instrumentId", "evaluationTs", "realizedReturn", "heldNodes", "rgBreadth", "reduceQuantity", "conditionsJson"], row)) for row in cuts]
        daily_nodes = self.db.execute(f"""
            SELECT trade_date, node_index, scheduled_hm, status,
                   CASE WHEN failure_stage IS NULL OR lower(failure_stage)='none' THEN 'NONE' ELSE failure_stage END,
                   universe_count, candidate_count, prediction_count, order_intent_count, stage_drop_counts_json
            FROM read_parquet(?, union_by_name=true, hive_partitioning=true) {where}
            ORDER BY trade_date, node_index
        """, [self._glob("node"), *params]).fetchall()
        node_matrix = [dict(zip(["tradeDate", "nodeIndex", "scheduledHm", "status", "failureStage", "universeCount", "candidateCount", "predictionCount", "orderIntentCount", "stageDropsJson"], row)) for row in daily_nodes]
        cut_analytics = self._cut_analytics(start, end) if "reduce" in self._events else self._empty_cut_analytics()
        return {
            "nodeFunnel": dict(zip(["heartbeats", "universe", "candidates", "predictions", "orderIntents"], funnel)),
            "instrumentActions": actions,
            "gateFailures": gate_failures,
            "nodeDropReasons": node_drops,
            "cutTriggerConditions": cut_conditions,
            "cutAnalytics": cut_analytics,
            "orders": orders,
            "episodeEvents": episodes,
            "lotKinds": lots,
            "cutDetails": cut_details,
            "nodeMatrix": node_matrix,
        }

    @staticmethod
    def _empty_cut_analytics() -> dict[str, Any]:
        return {"total": 0, "days": 0, "instruments": 0, "quantity": 0, "avgReturn": None,
                "timeBuckets": [], "heldNodeBuckets": [], "lossBuckets": [], "rgBuckets": [],
                "reasonCodes": [], "daily": [], "evidence": {"complete": 0, "incomplete": 0}}

    def _cut_analytics(self, start: str | None, end: str | None) -> dict[str, Any]:
        where, params = self._date_clause(start, end)
        source = self._glob("reduce")
        base = self.db.execute(f"""
            SELECT COUNT(*)::BIGINT, COUNT(DISTINCT trade_date)::BIGINT,
                   COUNT(DISTINCT instrument_id)::BIGINT,
                   SUM(COALESCE(reduce_quantity, 0))::DOUBLE,
                   AVG(realized_return_signal)::DOUBLE
            FROM read_parquet(?, union_by_name=true, hive_partitioning=true) {where}
        """, [source, *params]).fetchone()

        def grouped(expression: str, alias: str) -> list[dict[str, Any]]:
            rows = self.db.execute(f"""
                SELECT {expression} AS bucket, COUNT(*)::BIGINT AS count
                FROM read_parquet(?, union_by_name=true, hive_partitioning=true) {where}
                GROUP BY bucket ORDER BY bucket
            """, [source, *params]).fetchall()
            return [{alias: row[0], "count": row[1]} for row in rows]

        held_buckets = grouped("CAST(COALESCE(held_nodes, -1) AS VARCHAR)", "bucket")
        loss_buckets = grouped("""CASE
            WHEN realized_return_signal <= -0.03 THEN '≤ -3%'
            WHEN realized_return_signal <= -0.02 THEN '-3% ~ -2%'
            WHEN realized_return_signal <= -0.015 THEN '-2% ~ -1.5%'
            WHEN realized_return_signal <= -0.01 THEN '-1.5% ~ -1%'
            ELSE '> -1% / 异常' END""", "bucket")
        rg_buckets = grouped("""CASE
            WHEN rg_breadth IS NULL THEN '缺失'
            WHEN rg_breadth <= 0.25 THEN '≤ 0.25'
            WHEN rg_breadth <= 0.50 THEN '0.25 ~ 0.50'
            WHEN rg_breadth <= 0.75 THEN '0.50 ~ 0.75'
            ELSE '> 0.75' END""", "bucket")
        reasons = self._grouped("""
            SELECT trim(BOTH '"' FROM CAST(j.value AS VARCHAR)) AS reason, COUNT(*)::BIGINT AS count
            FROM read_parquet(?, union_by_name=true, hive_partitioning=true) t, json_each(t.reason_codes_json) j
            {where} GROUP BY reason ORDER BY count DESC
        """, "reduce", start, end, ["reason", "count"])
        # DuckDB 1.3 on Windows can hit an internal NumericValueUnion assertion when a
        # hive partition key is grouped with COUNT(DISTINCT). CUT-only keeps this result
        # bounded (~2k/2y), so aggregate the already-filtered action rows in Python.
        daily_rows = self.db.execute(f"""
            SELECT CAST(trade_date AS VARCHAR), instrument_id, COALESCE(reduce_quantity, 0)::DOUBLE,
                   CAST(evaluation_ts AS VARCHAR)
            FROM read_parquet(?, union_by_name=true, hive_partitioning=true) {where}
        """, [source, *params]).fetchall()
        daily_map: dict[str, dict[str, Any]] = {}
        time_map: dict[str, int] = {}
        for trade_date, instrument_id, quantity, evaluation_ts in daily_rows:
            item = daily_map.setdefault(trade_date, {"tradeDate": trade_date, "count": 0, "_codes": set(), "quantity": 0.0})
            item["count"] += 1
            item["_codes"].add(instrument_id)
            item["quantity"] += float(quantity or 0)
            # Off-cycle CUT 按所属 10 分钟节点区间聚合，避免一分钟一个类别。
            hm = evaluation_ts[11:16] if len(evaluation_ts) >= 16 else "未知"
            try:
                hour, minute = (int(part) for part in hm.split(":"))
                bucket = f"{hour:02d}:{minute // 10 * 10:02d}–{hour:02d}:{minute // 10 * 10 + 9:02d}"
            except (TypeError, ValueError):
                bucket = "未知"
            time_map[bucket] = time_map.get(bucket, 0) + 1
        time_buckets = [{"bucket": key, "count": value} for key, value in sorted(time_map.items())]
        daily = []
        for item in sorted(daily_map.values(), key=lambda row: (-row["count"], row["tradeDate"]))[:20]:
            daily.append({"tradeDate": item["tradeDate"], "count": item["count"],
                          "instruments": len(item["_codes"]), "quantity": item["quantity"]})
        quality = self.db.execute(f"""
            SELECT SUM(CASE WHEN policy_version IS NOT NULL AND policy_params_hash IS NOT NULL
                                  AND conditions_json IS NOT NULL AND conditions_json <> '[]'
                                  AND signal_cost IS NOT NULL AND mark_price IS NOT NULL THEN 1 ELSE 0 END)::BIGINT,
                   SUM(CASE WHEN policy_version IS NULL OR policy_params_hash IS NULL
                                  OR conditions_json IS NULL OR conditions_json = '[]'
                                  OR signal_cost IS NULL OR mark_price IS NULL THEN 1 ELSE 0 END)::BIGINT
            FROM read_parquet(?, union_by_name=true, hive_partitioning=true) {where}
        """, [source, *params]).fetchone()
        policy = self.db.execute(f"""
            SELECT mode(policy_name), mode(policy_version), mode(policy_params_hash)
            FROM read_parquet(?, union_by_name=true, hive_partitioning=true) {where}
        """, [source, *params]).fetchone()
        return {
            "total": int(base[0] or 0), "days": int(base[1] or 0), "instruments": int(base[2] or 0),
            "quantity": float(base[3] or 0), "avgReturn": base[4], "timeBuckets": time_buckets,
            "heldNodeBuckets": held_buckets, "lossBuckets": loss_buckets, "rgBuckets": rg_buckets,
            "reasonCodes": reasons, "daily": daily,
            "evidence": {"complete": int(quality[0] or 0), "incomplete": int(quality[1] or 0)},
            "policy": {"name": policy[0] or self.source_manifest.get("active_reduce_policy"),
                       "version": policy[1] or self.source_manifest.get("policy_version"),
                       "paramsHash": policy[2], "params": self.source_manifest.get("policy_params")},
        }

    def node_summary(self, start: str | None = None, end: str | None = None) -> list[dict[str, Any]]:
        where, params = self._date_clause(start, end)
        sql = f"""
            SELECT node_index, scheduled_hm, status,
                   CASE WHEN failure_stage IS NULL OR lower(failure_stage) = 'none'
                        THEN 'NONE' ELSE failure_stage END AS normalized_failure_stage,
                   COUNT(*)::BIGINT AS count
            FROM read_parquet(?, union_by_name=true, hive_partitioning=true)
            {where}
            GROUP BY ALL
            ORDER BY node_index, status, normalized_failure_stage
        """
        rows = self.db.execute(sql, [self._glob("node"), *params]).fetchall()
        return [dict(zip(["nodeIndex", "scheduledHm", "status", "failureStage", "count"], row)) for row in rows]

    def reduce_summary(self, start: str | None = None, end: str | None = None) -> list[dict[str, Any]]:
        where, params = self._date_clause(start, end)
        sql = f"""
            SELECT final_decision, COUNT(*)::BIGINT AS count,
                   SUM(COALESCE(reduce_quantity, 0))::DOUBLE AS reduce_quantity
            FROM read_parquet(?, union_by_name=true, hive_partitioning=true)
            {where}
            GROUP BY final_decision
            ORDER BY count DESC, final_decision
        """
        rows = self.db.execute(sql, [self._glob("reduce"), *params]).fetchall()
        return [dict(zip(["decision", "count", "reduceQuantity"], row)) for row in rows]
