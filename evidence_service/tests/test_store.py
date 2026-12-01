from __future__ import annotations

import hashlib
import json
from pathlib import Path

import pytest

from evidence_service.compactor import compact_report
from evidence_service.store import EvidenceStore, EvidenceStoreError


def _source(diag: Path, name: str, event_type: str, rows: list[dict]) -> dict:
    raw = "".join(json.dumps(row) + "\n" for row in rows).encode()
    (diag / name).write_bytes(raw)
    return {"name": name, "event_type": event_type, "rows": len(rows), "size_bytes": len(raw), "sha256": hashlib.sha256(raw).hexdigest()}


def _report(tmp_path: Path) -> Path:
    report = tmp_path / "report"
    diag = report / "back_diag"
    diag.mkdir(parents=True)
    files = [
        _source(diag, "node_decision_events.jsonl", "node", [
            {"trade_date": "2024-01-02", "node_index": 0, "scheduled_hm": "10:00", "status": "OK", "failure_stage": None, "universe_count": 10, "candidate_count": 8, "prediction_count": 7, "order_intent_count": 2, "stage_drop_counts": {}},
            {"trade_date": "2024-01-03", "node_index": 0, "scheduled_hm": "10:00", "status": "EARLY_RETURN", "failure_stage": "FEATURE_EMPTY", "universe_count": 10, "candidate_count": 0, "prediction_count": 0, "order_intent_count": 0, "stage_drop_counts": {"no_pred": 10}},
        ]),
        _source(diag, "reduce_evaluation_events.jsonl", "reduce", [
            {"trade_date": "2024-01-03", "instrument_id": "B", "evaluation_ts": "2024-01-03 10:01:00", "final_decision": "CUT", "reduce_quantity": 100, "realized_return_signal": -0.02, "held_nodes": 2, "rg_breadth": -0.1, "mark_price": 98, "signal_cost": 100, "policy_name": "absolute_stop", "policy_version": "1", "policy_params_hash": "abc", "conditions": [{"condition_name": "loss", "passed": True}], "reason_codes": ["ABS_LOSS_HIT"]},
        ]),
    ]
    manifest = {"schema_version": "1.0.0", "strategy_id": "cb_intraday_rank_t0", "case_id": "smoke", "diag_complete": True, "reduce_eval_mode": "cut_only", "catalog_path": "catalog", "active_reduce_policy": "absolute_stop", "files": files}
    (diag / "review_run_manifest.json").write_text(json.dumps(manifest), encoding="utf-8")
    compact_report(report, batch_rows=1)
    return report


def test_queries_overview_and_applies_date_partition_filter(tmp_path: Path):
    store = EvidenceStore(_report(tmp_path))
    overview = store.overview("2024-01-03", "2024-01-03")
    assert overview["nodeEvents"] == 1
    assert overview["reduceEvaluations"] is None
    assert overview["persistedReduceActions"] == 1
    assert overview["nodes"][0]["failureStage"] == "FEATURE_EMPTY"
    assert overview["reduceDecisions"] == [{"decision": "CUT", "count": 1, "reduceQuantity": 100.0}]
    assert overview["developer"]["cutAnalytics"]["evidence"] == {"complete": 1, "incomplete": 0}
    assert overview["contractWarnings"] == []
    store.close()


def test_rejects_stale_catalog(tmp_path: Path):
    report = _report(tmp_path)
    manifest = report / "back_diag" / "review_run_manifest.json"
    manifest.write_text(manifest.read_text(encoding="utf-8") + " ", encoding="utf-8")
    with pytest.raises(EvidenceStoreError, match="stale"):
        EvidenceStore(report)
