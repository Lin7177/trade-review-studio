from __future__ import annotations

import json
from io import BytesIO
from pathlib import Path

import pytest

from evidence_service.server import ReportSession, make_handler
from evidence_service.store import EvidenceStoreError


class StubStore:
    def manifest(self): return {"schemaVersion": "1.0.0"}
    def overview(self, start, end): return {"startDate": start, "endDate": end}
    def node_summary(self, start, end): return [{"count": 1}]
    def reduce_summary(self, start, end): return [{"count": 2}]


class StubSession(StubStore):
    def status(self): return {"status": "ok", "mode": "local-readonly", "reportPath": "D:\\case"}
    def open_report(self, path): return {"schemaVersion": "1.0.0", "reportPath": path, "reviewMode": "complete"}
    def account_trade_path(self): return self.trade_path


def _request(path: str, *, method: str = "GET", payload: dict | None = None, store=None):
    handler = make_handler(store or StubStore())
    instance = handler.__new__(handler)
    instance.path = path
    raw_request = json.dumps(payload).encode() if payload is not None else b""
    instance.headers = {"Content-Length": str(len(raw_request))}
    instance.rfile = BytesIO(raw_request)
    instance.wfile = BytesIO()
    result = {}
    instance.send_response = lambda status: result.update(status=status)
    instance.send_header = lambda *_args: None
    instance.end_headers = lambda: None
    instance.do_POST() if method == "POST" else instance.do_GET()
    raw_response = instance.wfile.getvalue()
    result["body"] = json.loads(raw_response) if result.get("content_type") != "csv" else raw_response.decode()
    return result


def test_health_and_date_validation():
    assert _request("/health")["body"]["mode"] == "local-readonly"
    assert _request("/api/v1/overview?start=bad")["status"] == 400
    assert _request("/api/v1/overview?start=2024-01-02&end=2024-01-03")["body"] == {"startDate": "2024-01-02", "endDate": "2024-01-03"}


def test_opens_report_path_and_serves_bound_csv(tmp_path: Path):
    store = StubSession()
    store.trade_path = tmp_path / "account_trade.csv"
    store.trade_path.write_bytes(b"datetime,instrument_id\n")
    opened = _request("/api/v1/open-report", method="POST", payload={"reportPath": "D:\\reports\\case"}, store=store)
    assert opened["status"] == 200
    assert opened["body"]["reportPath"] == "D:\\reports\\case"

    handler = make_handler(store)
    instance = handler.__new__(handler)
    instance.path = "/api/v1/account-trade"
    instance.headers = {}
    instance.wfile = BytesIO()
    result = {}
    instance.send_response = lambda status: result.update(status=status)
    instance.send_header = lambda *_args: None
    instance.end_headers = lambda: None
    instance.do_GET()
    assert result["status"] == 200
    assert instance.wfile.getvalue().startswith(b"datetime")


def test_report_session_accepts_csv_only_folder(tmp_path: Path):
    report = tmp_path / "case"
    report.mkdir()
    (report / "account_trade.csv").write_text("datetime,instrument_id\n", encoding="utf-8")
    session = ReportSession()
    opened = session.open_report(str(report))
    assert opened["reviewMode"] == "csv_only"
    assert session.account_trade_path().read_bytes().startswith(b"datetime")
    with pytest.raises(EvidenceStoreError, match="no structured diagnostics"):
        session.manifest()
    session.close()
