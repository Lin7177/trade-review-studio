"""Build the checked-in synthetic full evidence report and a min01 catalog.

The text report is kept under ``report/`` so a course/recruiter checkout can
inspect the CSV, manifest, and CUT-only JSONL without a binary dependency.
This script copies that text report, fills source hashes, creates a small
Nautilus-compatible fixed-point min01 Parquet catalog, and compacts the
diagnostics into the read-only evidence service's Parquet layout.

Run from the project root:

    python examples/synthetic-report/generate_min01_fixture.py \
        --output examples/synthetic-report/generated

The output is intentionally synthetic and contains no private or live data.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import shutil
import sys
from datetime import datetime
from pathlib import Path
from typing import Any


PROJECT_ROOT = Path(__file__).resolve().parents[2]
if str(PROJECT_ROOT) not in sys.path:
    sys.path.insert(0, str(PROJECT_ROOT))

import pyarrow as pa
import pyarrow.parquet as pq

from evidence_service.compactor import compact_report


SOURCE_REPORT = Path(__file__).resolve().parent / "report"
TRADE_DATE = "2026-10-21"
# Deliberately synthetic six-digit code; it is not a private or live symbol.
INSTRUMENT_ID = "999991.SZ"
CATALOG_INSTRUMENT_ID = f"{INSTRUMENT_ID}.VA"
BAR_TYPE = f"{CATALOG_INSTRUMENT_ID}-1-MINUTE-LAST-EXTERNAL"
I128_SCALE = 10_000_000_000_000_000


def _sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for block in iter(lambda: handle.read(1 << 20), b""):
            digest.update(block)
    return digest.hexdigest()


def _copy_text_report(output_dir: Path) -> Path:
    if not SOURCE_REPORT.is_dir():
        raise FileNotFoundError(f"checked-in synthetic report is missing: {SOURCE_REPORT}")
    report_dir = output_dir / "report"
    # A user may point --output at a folder containing their own report.
    report_dir.mkdir(parents=True, exist_ok=False)
    for source in SOURCE_REPORT.rglob("*"):
        if source.is_dir():
            continue
        relative = source.relative_to(SOURCE_REPORT)
        destination = report_dir / relative
        destination.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(source, destination)

    manifest_path = report_dir / "back_diag" / "review_run_manifest.json"
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    for source in manifest.get("files", []):
        source_path = report_dir / "back_diag" / str(source["name"])
        if not source_path.is_file():
            raise FileNotFoundError(f"manifest source is missing: {source_path}")
        source["size_bytes"] = source_path.stat().st_size
        source["sha256"] = _sha256(source_path)
    manifest_path.write_text(
        json.dumps(manifest, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )
    return report_dir


def _ns(value: str) -> int:
    parsed = datetime.fromisoformat(value)
    if parsed.tzinfo is not None:
        raise ValueError("synthetic min01 timestamps must be timezone-naive")
    return int((parsed - datetime(1970, 1, 1)).total_seconds() * 1_000_000_000)


def _fixed_i128(values: list[float]) -> pa.Array:
    encoded = [
        int(round(value * I128_SCALE)).to_bytes(16, byteorder="little", signed=True)
        for value in values
    ]
    return pa.array(encoded, type=pa.binary(16))


def _write_min01_catalog(report_dir: Path) -> Path:
    catalog_root = report_dir / "market_catalog" / "min01"
    bar_dir = catalog_root / "data" / "bar" / BAR_TYPE
    bar_dir.mkdir(parents=True, exist_ok=True)
    rows = [
        ("13:01", 100.0, 100.2, 99.8, 100.0, 900.0),
        ("13:03", 98.2, 98.3, 97.8, 98.0, 1_000.0),
        ("13:10", 97.3, 97.6, 96.8, 97.0, 1_100.0),
        ("14:55", 98.8, 99.4, 98.5, 99.0, 1_300.0),
    ]
    timestamps = [_ns(f"{TRADE_DATE} {hhmm}:00") for hhmm, *_ in rows]
    table = pa.table(
        {
            "open": _fixed_i128([row[1] for row in rows]),
            "high": _fixed_i128([row[2] for row in rows]),
            "low": _fixed_i128([row[3] for row in rows]),
            "close": _fixed_i128([row[4] for row in rows]),
            "volume": _fixed_i128([row[5] for row in rows]),
            "ts_event": pa.array(timestamps, type=pa.uint64()),
            "ts_init": pa.array(timestamps, type=pa.uint64()),
        }
    ).replace_schema_metadata(
        {
            "instrument_id": CATALOG_INSTRUMENT_ID,
            "bar_type": BAR_TYPE,
            "price_precision": "3",
            "size_precision": "0",
            "ohlcv_binary_width": "16",
            "ohlcv_encoding": "raw_fixed_i128_le",
            "raw_fixed_precision": "16",
            "raw_fixed_width": "16",
            "raw_fixed_encoding": "signed_twos_complement_le",
        }
    )
    pq.write_table(table, bar_dir / "bars.parquet", compression="zstd")
    return catalog_root


def build_fixture(output_dir: str | Path, *, compact: bool = True) -> dict[str, Any]:
    """Create a complete synthetic report and return its important paths."""

    output = Path(output_dir).expanduser().resolve()
    if output.is_relative_to(SOURCE_REPORT.resolve()):
        raise ValueError("output must be outside the checked-in source report")
    if (output / "report").exists():
        raise FileExistsError("report already exists; reuse it or choose a fresh --output directory")
    output.mkdir(parents=True, exist_ok=True)
    report_dir = _copy_text_report(output)
    catalog_root = _write_min01_catalog(report_dir)
    compacted = compact_report(report_dir) if compact else None
    return {
        "output": output,
        "report": report_dir,
        "catalog": catalog_root,
        "compacted": compacted,
    }


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--output",
        type=Path,
        default=Path("examples/synthetic-report/generated"),
        help="directory receiving report/ and its synthetic market catalog",
    )
    parser.add_argument(
        "--skip-compaction",
        action="store_true",
        help="write text and min01 inputs without building back_diag/parquet_v2",
    )
    args = parser.parse_args()
    result = build_fixture(args.output, compact=not args.skip_compaction)
    payload = {
        "output": str(result["output"]),
        "report": str(result["report"]),
        "catalog": str(result["catalog"]),
        "compacted": bool(result["compacted"]),
    }
    print(json.dumps(payload, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
