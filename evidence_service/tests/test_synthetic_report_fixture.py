from __future__ import annotations

import importlib.util
import json
import threading
from http.server import ThreadingHTTPServer
from pathlib import Path
from urllib.request import urlopen

import pytest

from evidence_service.market_data import NautilusMin01Catalog
from evidence_service.server import ReportSession, make_handler


GENERATOR_PATH = (
    Path(__file__).resolve().parents[2]
    / "examples"
    / "synthetic-report"
    / "generate_min01_fixture.py"
)


def _load_generator():
    spec = importlib.util.spec_from_file_location("synthetic_report_generator", GENERATOR_PATH)
    if spec is None or spec.loader is None:
        raise RuntimeError(f"cannot load synthetic report generator: {GENERATOR_PATH}")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def _get_json(base_url: str, path: str) -> dict:
    with urlopen(f"{base_url}{path}", timeout=5) as response:
        assert response.status == 200
        return json.loads(response.read().decode("utf-8"))


def test_generator_preserves_existing_report(tmp_path: Path):
    report = tmp_path / "report"
    report.mkdir()
    existing = report / "account_trade.csv"
    existing.write_text("original", encoding="utf-8")
    with pytest.raises(FileExistsError):
        _load_generator().build_fixture(tmp_path)
    assert existing.read_text(encoding="utf-8") == "original"


def test_generator_builds_full_report_and_real_min01_episode(tmp_path: Path):
    generator = _load_generator()
    result = generator.build_fixture(tmp_path / "generated")
    report_dir = result["report"]

    assert (report_dir / "account_trade.csv").is_file()
    assert (report_dir / "back_diag" / "parquet_v2" / "evidence_catalog.json").is_file()
    assert result["catalog"].joinpath(
        "data", "bar", "999991.SZ.VA-1-MINUTE-LAST-EXTERNAL", "bars.parquet"
    ).is_file()

    catalog = NautilusMin01Catalog(result["catalog"])
    bars = catalog.get_window("999991.SZ", "2026-10-21")
    assert [bar.hhmm for bar in bars] == ["1301", "1303", "1310", "1455"]
    assert catalog.get_bar("999991.SZ", "2026-10-21", "13:10").close == pytest.approx(97.0)
    assert catalog.get_bar("999991.SZ", "2026-10-21", "14:55").close == pytest.approx(99.0)

    session = ReportSession(report_dir)
    try:
        overview = session.overview("2026-10-21", "2026-10-21")
        assert overview["nodeEvents"] == 18
        assert overview["persistedReduceActions"] == 1
        assert overview["reducePersistence"]["mode"] == "cut_only"
        analysis = session.single_t3("2026-10-21", "2026-10-21")
    finally:
        session.close()

    assert analysis["coverage"]["strictEpisodes"] == 1
    assert analysis["coverage"]["marketMatched"] == 1
    assert analysis["coverage"]["marketStatus"] == "available"
    assert analysis["policyTermination"]["denominatorAvailable"] is False
    sample = analysis["samples"][0]
    assert sample["nextNode"] == "13:10"
    assert sample["nextReturn"] == pytest.approx(97 / 98 - 1)
    assert sample["eodReturn"] == pytest.approx(99 / 98 - 1)
    assert sample["quadrant"] == "next_down_eod_up"


def test_real_loopback_server_queries_generated_market_evidence(tmp_path: Path):
    generator = _load_generator()
    report_dir = generator.build_fixture(tmp_path / "generated")["report"]
    session = ReportSession(report_dir)
    httpd = ThreadingHTTPServer(("127.0.0.1", 0), make_handler(session))
    thread = threading.Thread(target=httpd.serve_forever, daemon=True)
    thread.start()
    base_url = f"http://127.0.0.1:{httpd.server_port}"
    try:
        health = _get_json(base_url, "/health")
        assert health["diagnosticsAvailable"] is True
        assert health["marketAvailable"] is True

        market = _get_json(base_url, "/api/v1/market-manifest")
        assert market["available"] is True
        assert market["instrument_count"] == 1
        assert market["time_convention"] == "naive_market_clock"

        analysis = _get_json(
            base_url,
            "/api/v1/path-analysis/single-t3?start=2026-10-21&end=2026-10-21",
        )
        assert analysis["status"] == "ready"
        assert analysis["coverage"]["marketMatched"] == 1
        assert analysis["samples"][0]["nextNode"] == "13:10"
    finally:
        httpd.shutdown()
        thread.join(timeout=5)
        httpd.server_close()
        session.close()
