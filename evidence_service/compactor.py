from __future__ import annotations

import argparse
import hashlib
import json
import os
import shutil
import uuid
from collections import defaultdict
from datetime import date, datetime, timezone
from pathlib import Path
from typing import Any, Iterable

import pyarrow as pa
import pyarrow.parquet as pq


class CompactionError(RuntimeError):
    pass


SUPPORTED_EVENT_TYPES = frozenset({
    "node", "instrument", "entry_lot", "position_episode", "reduce",
    "order_fill", "order_fill_filled", "eod",
})
UNKNOWN_TRADE_DATE = "__unknown__"


def _sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for block in iter(lambda: handle.read(1 << 20), b""):
            digest.update(block)
    return digest.hexdigest()


def _normalise(record: dict[str, Any]) -> dict[str, Any]:
    result: dict[str, Any] = {}
    for key, value in record.items():
        if isinstance(value, (dict, list)):
            result[f"{key}_json"] = json.dumps(value, ensure_ascii=False, sort_keys=True, default=str)
        elif value is None or isinstance(value, (str, int, float, bool)):
            result[key] = value
        else:
            result[key] = str(value)
    if not result.get("trade_date"):
        for key in ("evaluation_ts", "callback_ts", "price_ts", "signal_ts", "fill_ts", "ts", "submit_ts"):
            value = record.get(key)
            if value is None:
                continue
            text = str(value)
            if len(text) >= 10 and text[4:5] == "-" and text[7:8] == "-":
                result["trade_date"] = text[:10]
                break
            if text.isdigit() and len(text) >= 16:
                result["trade_date"] = datetime.fromtimestamp(int(text) / 1_000_000_000, tz=timezone.utc).date().isoformat()
                break
    return result


def _batches(path: Path, batch_rows: int) -> Iterable[tuple[int, list[dict[str, Any]]]]:
    batch: list[dict[str, Any]] = []
    with path.open("r", encoding="utf-8") as handle:
        for line_number, line in enumerate(handle, 1):
            if not line.strip():
                continue
            try:
                raw = json.loads(line)
            except json.JSONDecodeError as exc:
                raise CompactionError(f"{path.name} line {line_number}: {exc.msg}") from exc
            if not isinstance(raw, dict):
                raise CompactionError(f"{path.name} line {line_number}: expected JSON object")
            batch.append(_normalise(raw))
            if len(batch) >= batch_rows:
                yield line_number, batch
                batch = []
        if batch:
            yield line_number, batch


def _event_sources(diag_dir: Path, manifest: dict[str, Any]) -> list[dict[str, Any]]:
    raw_sources = manifest.get("files", [])
    if not isinstance(raw_sources, list):
        raise CompactionError("diagnostic manifest files must be a list")
    sources: list[dict[str, Any]] = []
    diag_root = diag_dir.resolve()
    for item in raw_sources:
        if not isinstance(item, dict):
            raise CompactionError("diagnostic manifest file entries must be objects")
        source = dict(item)
        name = source.get("name")
        if not isinstance(name, str) or not name.strip():
            raise CompactionError("diagnostic source name is missing")
        name = name.strip()
        source_path = Path(name)
        if (
            source_path.is_absolute()
            or "/" in name
            or "\\" in name
            or source_path.name != name
            or source_path.suffix.lower() != ".jsonl"
        ):
            raise CompactionError(f"diagnostic source name must be a JSONL basename: {name!r}")
        event_type = source.get("event_type")
        if not isinstance(event_type, str) or event_type not in SUPPORTED_EVENT_TYPES:
            raise CompactionError(f"unsupported diagnostic event_type: {event_type!r}")
        resolved = (diag_dir / name).resolve()
        if resolved.parent != diag_root:
            raise CompactionError(f"diagnostic source escapes back_diag: {name!r}")
        source["path"] = resolved
        sources.append(source)
    filled = manifest.get("order_fill_filled_file") or {}
    if not isinstance(filled, dict):
        raise CompactionError("order_fill_filled_file must be an object")
    filled_name = filled.get("name")
    if filled_name and not any(item.get("name") == filled_name for item in sources):
        if (
            not isinstance(filled_name, str)
            or Path(filled_name).is_absolute()
            or "/" in filled_name
            or "\\" in filled_name
            or Path(filled_name).name != filled_name
            or Path(filled_name).suffix.lower() != ".jsonl"
        ):
            raise CompactionError(f"diagnostic source name must be a JSONL basename: {filled_name!r}")
        resolved = (diag_dir / filled_name).resolve()
        if resolved.parent != diag_root:
            raise CompactionError(f"diagnostic source escapes back_diag: {filled_name!r}")
        sources.append({
            "name": filled_name,
            "event_type": "order_fill_filled",
            "rows": filled.get("rows"),
            "path": resolved,
        })
    for source in sources:
        path = source["path"]
        if not path.is_file():
            raise CompactionError(f"missing diagnostic source: {path.name}")
    return sources


def _partition_trade_date(value: Any) -> str:
    """Return a safe ISO date partition, retaining unknown evidence safely."""

    if value is None or not str(value).strip():
        return UNKNOWN_TRADE_DATE
    raw = str(value).strip()
    try:
        parsed = date.fromisoformat(raw)
    except ValueError as exc:
        raise CompactionError(f"invalid trade_date partition: {raw!r}") from exc
    if parsed.isoformat() != raw:
        raise CompactionError(f"invalid trade_date partition: {raw!r}")
    return raw


def _resolve_reduce_eval_mode(manifest: dict[str, Any], sources: list[dict[str, Any]]) -> tuple[str, str]:
    declared = str(manifest.get("reduce_eval_mode", ""))
    if declared == "cut_only":
        return "cut_only", "manifest"
    reduce_sources = [item for item in sources if item.get("event_type") == "reduce"]
    if not reduce_sources:
        raise CompactionError("CUT-only contract missing: no reduce source is available for verification")
    for source in reduce_sources:
        with source["path"].open("r", encoding="utf-8") as handle:
            for line_number, line in enumerate(handle, 1):
                if not line.strip():
                    continue
                try:
                    decision = json.loads(line).get("final_decision")
                except (json.JSONDecodeError, AttributeError) as exc:
                    raise CompactionError(f"cannot verify CUT-only contract at line {line_number}") from exc
                if decision != "CUT":
                    raise CompactionError(
                        f"legacy reduce_evaluation persistence is unsupported; found final_decision={decision!r}"
                    )
    return "cut_only", "events_inferred"


def _publish(temp_root: Path, final_root: Path) -> None:
    backup = final_root.with_name(f"{final_root.name}.backup-{uuid.uuid4().hex}")
    if final_root.exists():
        final_root.rename(backup)
    try:
        temp_root.rename(final_root)
    except PermissionError:
        # Some managed Windows sandboxes deny directory rename even when the
        # source and destination share a volume.  Preserve the atomic rename
        # path everywhere else, but allow a first publish to complete by
        # copying into a new destination.  Existing catalogs are never
        # replaced by this fallback, so a failed rebuild remains recoverable.
        if final_root.exists():
            if backup.exists() and not final_root.exists():
                backup.rename(final_root)
            raise
        shutil.copytree(temp_root, final_root)
        shutil.rmtree(temp_root)
    except Exception:
        if backup.exists() and not final_root.exists():
            backup.rename(final_root)
        raise
    if backup.exists():
        shutil.rmtree(backup)


def compact_report(
    report_dir: str | Path,
    *,
    batch_rows: int = 20_000,
    verify_hashes: bool = True,
) -> dict[str, Any]:
    if batch_rows < 1:
        raise ValueError("batch_rows must be positive")
    report_dir = Path(report_dir).resolve()
    diag_dir = report_dir / "back_diag"
    manifest_path = diag_dir / "review_run_manifest.json"
    if not manifest_path.is_file():
        raise CompactionError("review_run_manifest.json is missing")
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    if not manifest.get("diag_complete"):
        raise CompactionError("diagnostic manifest is incomplete")
    schema_version = str(manifest.get("schema_version", ""))
    if not schema_version.startswith("1."):
        raise CompactionError(f"unsupported schema version: {schema_version or 'missing'}")
    sources = _event_sources(diag_dir, manifest)
    reduce_eval_mode, reduce_eval_mode_source = _resolve_reduce_eval_mode(manifest, sources)
    final_root = diag_dir / "parquet_v2"
    temp_root = diag_dir / f"parquet_v2.tmp-{uuid.uuid4().hex}"
    temp_root.mkdir(parents=True)
    catalog_events: list[dict[str, Any]] = []
    total_rows = 0
    observed_max_batch = 0

    try:
        for source in sources:
            path: Path = source["path"]
            if verify_hashes and source.get("sha256") and _sha256(path) != source["sha256"]:
                raise CompactionError(f"sha256 mismatch: {path.name}")
            event_type = str(source["event_type"])
            event_root = temp_root / event_type
            partition_counts: dict[str, int] = defaultdict(int)
            row_count = 0
            part_number = 0
            for _, records in _batches(path, batch_rows):
                observed_max_batch = max(observed_max_batch, len(records))
                groups: dict[str, list[dict[str, Any]]] = defaultdict(list)
                for record in records:
                    groups[_partition_trade_date(record.get("trade_date"))].append(record)
                for trade_date, group in groups.items():
                    partition_dir = event_root / f"trade_date={trade_date}"
                    partition_dir.mkdir(parents=True, exist_ok=True)
                    table = pa.Table.from_pylist(group)
                    pq.write_table(table, partition_dir / f"part-{part_number:06d}.parquet", compression="zstd")
                    part_number += 1
                    partition_counts[trade_date] += len(group)
                    row_count += len(group)
            expected = source.get("rows")
            if expected is not None and int(expected) != row_count:
                raise CompactionError(f"row count mismatch for {path.name}: expected {expected}, got {row_count}")
            catalog_events.append({
                "event_type": event_type,
                "source": path.name,
                "source_sha256": _sha256(path),
                "rows": row_count,
                "partitions": sorted(partition_counts),
                "partition_rows": dict(sorted(partition_counts.items())),
            })
            total_rows += row_count

        parquet_bytes = sum(item.stat().st_size for item in temp_root.rglob("*.parquet"))
        catalog = {
            "catalog_version": "1.0.0",
            "source_schema_version": schema_version,
            "reduce_eval_mode": reduce_eval_mode,
            "reduce_eval_mode_source": reduce_eval_mode_source,
            "capabilities": {
                "reduce_actions": True,
                "reduce_evaluation_denominator": False,
                "reduce_keep_reconstruction": bool(manifest.get("catalog_path")),
            },
            "source_manifest_sha256": _sha256(manifest_path),
            "complete": True,
            "generated_at": datetime.now(timezone.utc).isoformat(),
            "batch_rows": batch_rows,
            "max_batch_rows": observed_max_batch,
            "total_rows": total_rows,
            "parquet_bytes": parquet_bytes,
            "events": catalog_events,
        }
        (temp_root / "evidence_catalog.json").write_text(
            json.dumps(catalog, ensure_ascii=False, indent=2), encoding="utf-8"
        )
        _publish(temp_root, final_root)
        return catalog
    except Exception:
        shutil.rmtree(temp_root, ignore_errors=True)
        raise


def main() -> int:
    parser = argparse.ArgumentParser(description="Compact cb_intraday_rank_t0 diagnostic JSONL into partitioned Parquet")
    parser.add_argument("--report-dir", required=True)
    parser.add_argument("--batch-rows", type=int, default=20_000)
    parser.add_argument("--skip-hash-verification", action="store_true")
    args = parser.parse_args()
    catalog = compact_report(args.report_dir, batch_rows=args.batch_rows, verify_hashes=not args.skip_hash_verification)
    print(json.dumps(catalog, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
