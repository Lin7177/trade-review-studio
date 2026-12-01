from __future__ import annotations

import json
from datetime import datetime, timezone
from pathlib import Path

import pyarrow as pa
import pyarrow.parquet as pq
import pytest

from evidence_service.market_data import (
    CatalogValidationError,
    NautilusMin01Catalog,
    resolve_catalog,
)


def _ns(value: str) -> int:
    # This mirrors the reader's intentionally timezone-neutral clock encoding.
    return int((datetime.fromisoformat(value) - datetime(1970, 1, 1)).total_seconds() * 1e9)


def _fixed(values: list[int]) -> pa.Array:
    return pa.array([int(value).to_bytes(8, "little", signed=False) for value in values], type=pa.binary(8))


def _fixed_i128(values: list[int]) -> pa.Array:
    return pa.array([int(value).to_bytes(16, "little", signed=True) for value in values], type=pa.binary(16))


def _write_catalog(tmp_path: Path, *, metadata: dict[str, str] | None = None) -> Path:
    root = tmp_path / "nautilus_data" / "catalog" / "min01"
    bar_dir = root / "data" / "bar" / "128122.SZ.VA-1-MINUTE-LAST-EXTERNAL"
    bar_dir.mkdir(parents=True)
    times = [_ns("2024-01-02 09:30:00"), _ns("2024-01-02 13:00:00"), _ns("2024-01-02 13:01:00")]
    table = pa.table(
        {
            "open": _fixed([100_000_000_000, 101_000_000_000, 102_000_000_000]),
            "high": _fixed([101_000_000_000, 102_000_000_000, 103_000_000_000]),
            "low": _fixed([99_000_000_000, 100_000_000_000, 101_000_000_000]),
            "close": _fixed([100_500_000_000, 101_500_000_000, 102_500_000_000]),
            "volume": _fixed([10, 20, 30]),
            "ts_event": pa.array(times, type=pa.uint64()),
            "ts_init": pa.array(times, type=pa.uint64()),
        }
    )
    file_metadata = {
        "instrument_id": "128122.SZ.VA",
        "bar_type": "128122.SZ.VA-1-MINUTE-LAST-EXTERNAL",
        "price_precision": "3",
        "size_precision": "0",
    }
    if metadata:
        file_metadata.update(metadata)
    pq.write_table(table.replace_schema_metadata(file_metadata), bar_dir / "bars.parquet")
    return root


def test_get_bar_decodes_fixed_binary_and_keeps_naive_market_clock(tmp_path: Path):
    reader = NautilusMin01Catalog(_write_catalog(tmp_path))

    bar = reader.get_bar("128122.SZ", "2024-01-02", "09:30")

    assert bar is not None
    assert (bar.open, bar.high, bar.low, bar.close, bar.volume) == (100.0, 101.0, 99.0, 100.5, 1e-8)
    assert bar.hhmm == "0930"
    assert bar.timestamp == datetime(2024, 1, 2, 9, 30)
    assert bar.timestamp.tzinfo is None
    assert reader.get_bar("128122.SZ.VA", "2024-01-02", "1301").hhmm == "1301"
    assert reader.get_bar("128122.SZ", "2024-01-02", "14:00") is None


def test_get_window_and_date_instrument_cache(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    root = _write_catalog(tmp_path)
    reader = NautilusMin01Catalog(root)
    calls = 0
    original = pq.read_table

    def counted(*args, **kwargs):
        nonlocal calls
        calls += 1
        return original(*args, **kwargs)

    monkeypatch.setattr(pq, "read_table", counted)
    assert [bar.hhmm for bar in reader.get_window("128122.SZ", "2024-01-02", "13:00", "13:01")] == ["1300", "1301"]
    assert reader.get_bar("128122.SZ", "2024-01-02", "13:00").close == 101.5
    assert calls == 1
    assert ("128122.SZ", "2024-01-02") in reader.date_cache
    assert "128122.SZ" in reader.instrument_cache


def test_manifest_info_and_manifest_first_resolution(tmp_path: Path):
    root = _write_catalog(tmp_path)
    report_dir = tmp_path / "reports" / "run"
    report_dir.mkdir(parents=True)
    manifest_path = report_dir / "source.json"
    manifest_path.write_text(json.dumps({"catalog_path": str(root)}), encoding="utf-8")

    assert resolve_catalog(report_dir, manifest_path) == root.resolve()
    info = NautilusMin01Catalog(root).manifest_info()
    assert info["time_convention"] == "naive_market_clock"
    assert info["timezone_conversion"] is False
    assert info["price_encoding"]["supported_profiles"][0] == {
        "type": "fixed_size_binary[8]", "signed": False,
        "endianness": "little", "scale": 1_000_000_000.0,
    }
    assert info["instruments"] == ["128122.SZ"]


def test_resolve_catalog_discovers_nautilus_data_sibling(tmp_path: Path):
    root = _write_catalog(tmp_path)
    report_dir = tmp_path / "reports" / "run"
    report_dir.mkdir(parents=True)
    assert resolve_catalog(report_dir, {}) == root.resolve()


def test_metadata_must_match_unique_nautilus_candidate(tmp_path: Path):
    root = _write_catalog(tmp_path, metadata={"bar_type": "wrong"})
    with pytest.raises(CatalogValidationError, match="bar_type"):
        NautilusMin01Catalog(root).get_bar("128122.SZ", "2024-01-02", "0930")


def test_timezone_aware_inputs_are_rejected(tmp_path: Path):
    reader = NautilusMin01Catalog(_write_catalog(tmp_path))
    with pytest.raises(ValueError, match="timezone-naive"):
        reader.get_bar("128122.SZ", datetime(2024, 1, 2, tzinfo=timezone.utc), "0930")


def test_current_i128_catalog_profile_is_explicitly_decoded(tmp_path: Path):
    root = tmp_path / "catalog" / "min01"
    bar_dir = root / "data" / "bar" / "128122.SZ.VA-1-MINUTE-LAST-EXTERNAL"
    bar_dir.mkdir(parents=True)
    ts = _ns("2024-01-02 09:30:00")
    table = pa.table({
        "open": _fixed_i128([141_404_000_000_000_000]),
        "high": _fixed_i128([142_000_000_000_000_000]),
        "low": _fixed_i128([141_000_000_000_000_000]),
        "close": _fixed_i128([141_500_000_000_000_000]),
        "volume": _fixed_i128([100_000_000_000_000_000]),
        "ts_event": pa.array([ts], type=pa.uint64()),
        "ts_init": pa.array([ts], type=pa.uint64()),
    }).replace_schema_metadata({
        "instrument_id": "128122.SZ.VA",
        "bar_type": "128122.SZ.VA-1-MINUTE-LAST-EXTERNAL",
        "price_precision": "3", "size_precision": "0",
        "ohlcv_binary_width": "16", "ohlcv_encoding": "raw_fixed_i128_le",
        "raw_fixed_precision": "16", "raw_fixed_width": "16",
        "raw_fixed_encoding": "signed_twos_complement_le",
    })
    pq.write_table(table, bar_dir / "bars.parquet")

    bar = NautilusMin01Catalog(root).get_bar("128122.SZ", "2024-01-02", "09:30")

    assert bar is not None
    assert (bar.open, bar.close, bar.volume) == (14.1404, 14.15, 10.0)


def test_i128_width_without_encoding_metadata_is_rejected(tmp_path: Path):
    root = tmp_path / "catalog" / "min01"
    bar_dir = root / "data" / "bar" / "128122.SZ.VA-1-MINUTE-LAST-EXTERNAL"
    bar_dir.mkdir(parents=True)
    ts = _ns("2024-01-02 09:30:00")
    values = _fixed_i128([1])
    table = pa.table({
        "open": values, "high": values, "low": values, "close": values, "volume": values,
        "ts_event": pa.array([ts], type=pa.uint64()), "ts_init": pa.array([ts], type=pa.uint64()),
    }).replace_schema_metadata({
        "instrument_id": "128122.SZ.VA",
        "bar_type": "128122.SZ.VA-1-MINUTE-LAST-EXTERNAL",
    })
    pq.write_table(table, bar_dir / "bars.parquet")

    with pytest.raises(CatalogValidationError, match="i128 encoding"):
        NautilusMin01Catalog(root).get_bar("128122.SZ", "2024-01-02", "09:30")
