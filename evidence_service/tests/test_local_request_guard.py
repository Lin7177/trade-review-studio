from __future__ import annotations

import json
from io import BytesIO

from evidence_service.server import make_handler


class _StubSession:
    def __init__(self):
        self.opened: list[str] = []

    def status(self):
        return {"status": "ok", "mode": "local-readonly"}

    def open_report(self, path: str):
        self.opened.append(path)
        return {"reportPath": path, "reviewMode": "csv_only"}


def _post(headers: dict[str, str], store: _StubSession):
    handler = make_handler(store)
    instance = handler.__new__(handler)
    raw = json.dumps({"reportPath": "C:\\synthetic-report"}).encode("utf-8")
    instance.path = "/api/v1/open-report"
    instance.headers = {"Content-Length": str(len(raw)), **headers}
    instance.rfile = BytesIO(raw)
    instance.wfile = BytesIO()
    result: dict[str, object] = {}
    instance.send_response = lambda status: result.update(status=status)
    instance.send_header = lambda *_args: None
    instance.end_headers = lambda: None
    instance.do_POST()
    result["body"] = json.loads(instance.wfile.getvalue().decode("utf-8"))
    return result


def test_open_report_rejects_non_loopback_host_before_switching_report():
    store = _StubSession()
    result = _post({"Host": "example.invalid:43121"}, store)

    assert result["status"] == 403
    assert result["body"]["error"] == "NON_LOOPBACK_HOST"
    assert store.opened == []


def test_open_report_rejects_untrusted_origin_before_switching_report():
    store = _StubSession()
    result = _post(
        {"Host": "127.0.0.1:43121", "Origin": "https://evil.invalid"},
        store,
    )

    assert result["status"] == 403
    assert result["body"]["error"] == "UNTRUSTED_ORIGIN"
    assert store.opened == []


def test_cli_style_request_without_origin_is_allowed_on_loopback_host():
    store = _StubSession()
    result = _post({"Host": "localhost:43121"}, store)

    assert result["status"] == 200
    assert result["body"]["reportPath"] == "C:\\synthetic-report"
    assert store.opened == ["C:\\synthetic-report"]


def test_configured_local_ui_origin_is_allowed():
    store = _StubSession()
    result = _post(
        {"Host": "localhost:43121", "Origin": "http://localhost:3000"},
        store,
    )

    assert result["status"] == 200
    assert store.opened == ["C:\\synthetic-report"]
