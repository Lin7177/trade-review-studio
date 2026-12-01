from __future__ import annotations

import hashlib
import json
from pathlib import Path

import pyarrow.dataset as ds
import pytest

from evidence_service.compactor import CompactionError, compact_report


def _write_report(tmp_path: Path, rows: list[dict], *, complete: bool = True) -> Path:
    report = tmp_path / "report"
    diag = report / "back_diag"
    diag.mkdir(parents=True)
    source = diag / "node_decision_events.jsonl"
    raw = "".join(json.dumps(row) + "\n" for row in rows).encode()
    source.write_bytes(raw)
    manifest = {
        "schema_version": "1.0.0",
        "reduce_eval_mode": "cut_only",
        "diag_complete": complete,
        "files": [{
            "name": source.name,
            "event_type": "node",
            "rows": len(rows),
            "size_bytes": len(raw),
            "sha256": hashlib.sha256(raw).hexdigest(),
        }],
    }
    (diag / "review_run_manifest.json").write_text(json.dumps(manifest), encoding="utf-8")
    return report


def test_compacts_in_bounded_batches_and_partitions_by_trade_date(tmp_path: Path):
    report = _write_report(tmp_path, [
        {"trade_date": "2024-01-02", "node_index": 0, "status": "OK", "reason_codes": []},
        {"trade_date": "2024-01-02", "node_index": 1, "status": "EARLY_RETURN", "reason_codes": ["FEATURE_EMPTY"]},
        {"trade_date": "2024-01-03", "node_index": 0, "status": "OK", "reason_codes": []},
    ])

    catalog = compact_report(report, batch_rows=2)

    assert catalog["complete"] is True
    assert catalog["total_rows"] == 3
    assert catalog["max_batch_rows"] == 2
    assert catalog["reduce_eval_mode"] == "cut_only"
    assert catalog["capabilities"]["reduce_evaluation_denominator"] is False
    assert catalog["events"][0]["partitions"] == ["2024-01-02", "2024-01-03"]
    table = ds.dataset(report / "back_diag" / "parquet_v2" / "node", format="parquet", partitioning="hive").to_table()
    assert table.num_rows == 3
    assert table.column("reason_codes_json").to_pylist()[1] == '["FEATURE_EMPTY"]'


def test_rejects_incomplete_manifest(tmp_path: Path):
    report = _write_report(tmp_path, [{"trade_date": "2024-01-02"}], complete=False)
    with pytest.raises(CompactionError, match="incomplete"):
        compact_report(report)


def test_rejects_legacy_full_evaluation_contract(tmp_path: Path):
    report = _write_report(tmp_path, [{"trade_date": "2024-01-02"}])
    manifest = report / "back_diag" / "review_run_manifest.json"
    payload = json.loads(manifest.read_text(encoding="utf-8"))
    payload.pop("reduce_eval_mode")
    manifest.write_text(json.dumps(payload), encoding="utf-8")
    with pytest.raises(CompactionError, match="CUT-only"):
        compact_report(report)


def test_derives_trade_date_from_event_timestamp(tmp_path: Path):
    report = _write_report(tmp_path, [{"signal_ts": "2024-01-04 10:00:00+00:00", "node_index": 2}])
    catalog = compact_report(report)
    assert catalog["events"][0]["partitions"] == ["2024-01-04"]


def test_rejects_corrupt_json_without_replacing_existing_catalog(tmp_path: Path):
    report = _write_report(tmp_path, [{"trade_date": "2024-01-02"}])
    compact_report(report)
    catalog_path = report / "back_diag" / "parquet_v2" / "evidence_catalog.json"
    prior = catalog_path.read_bytes()
    source = report / "back_diag" / "node_decision_events.jsonl"
    source.write_text("{bad json}\n", encoding="utf-8")

    with pytest.raises(CompactionError, match="line 1"):
        compact_report(report, verify_hashes=False)

    assert catalog_path.read_bytes() == prior
