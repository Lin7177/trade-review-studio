from __future__ import annotations

import json
from pathlib import Path

import pytest

from evidence_service.compactor import CompactionError, compact_report


def _report(
    tmp_path: Path,
    *,
    name: str = "node_decision_events.jsonl",
    event_type: str = "node",
    trade_date: str = "2026-10-21",
) -> Path:
    report = tmp_path / "report"
    diag = report / "back_diag"
    diag.mkdir(parents=True)
    source = diag / name if "/" not in name and "\\" not in name else tmp_path / "outside.jsonl"
    source.parent.mkdir(parents=True, exist_ok=True)
    source.write_text(json.dumps({"trade_date": trade_date}) + "\n", encoding="utf-8")
    (diag / "review_run_manifest.json").write_text(
        json.dumps({
            "schema_version": "1.0.0",
            "diag_complete": True,
            "reduce_eval_mode": "cut_only",
            "files": [{"name": name, "event_type": event_type, "rows": 1}],
        }),
        encoding="utf-8",
    )
    return report


@pytest.mark.parametrize("name", ["../outside.jsonl", "nested/node.jsonl", "C:\\outside.jsonl"])
def test_rejects_manifest_source_path_escape(tmp_path: Path, name: str):
    with pytest.raises(CompactionError, match="JSONL basename|escapes"):
        compact_report(_report(tmp_path, name=name))


def test_rejects_unsupported_event_type_before_writing(tmp_path: Path):
    with pytest.raises(CompactionError, match="unsupported diagnostic event_type"):
        compact_report(_report(tmp_path, event_type="../escape"))


def test_rejects_trade_date_partition_escape(tmp_path: Path):
    report = _report(tmp_path, trade_date="2026-10-21/../../escape")

    with pytest.raises(CompactionError, match="invalid trade_date partition"):
        compact_report(report)

    assert not (report / "back_diag" / "parquet_v2").exists()
